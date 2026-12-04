// Sondeo en vivo: mantiene al día el inventario de ONTs sin que nadie tenga que pulsar «Sincronizar».
// Cada OLT se sincroniza a su propio ritmo (las que usan SSH son pesadas) y nunca dos veces a la vez.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import type { OltRow } from '../lib/olt.ts'
import { estadoSync, refrescarEstadosHuawei, sincronizarOlt } from '../lib/ont-sync.ts'

const seg = (n: number) => n * 1000
const POR_MARCA = { huawei: seg(120), vsol: seg(120), zte: seg(300) } as const
/** ONT_SYNC_INTERVAL_S fuerza un intervalo (mínimo 30 s) para todas las marcas. */
export function intervaloSyncMs(brand: string): number {
  const forzado = Number(process.env.ONT_SYNC_INTERVAL_S)
  if (Number.isFinite(forzado) && forzado >= 30) return seg(forzado)
  return POR_MARCA[brand as keyof typeof POR_MARCA] ?? seg(300)
}

export const TICK_MS = 15_000
const ultimoIntento = new Map<string, number>()
const fallos = new Map<string, number>()

export async function sondearOnts() {
  if (process.env.ONT_LIVE_SYNC === '0') return
  const { data } = await db.from('olt_devices').select('*')
  const ahora = Date.now()
  await Promise.allSettled((data ?? []).map(async (raw) => {
    const olt = raw as OltRow
    if (olt.last_test_ok === false) return // la OLT está caída: no se insiste (el health-check la volverá a marcar)
    // tras fallos seguidos se espera más (hasta 10 min) para no martillar una OLT con problemas
    const espera = intervaloSyncMs(olt.brand) * Math.min(5, 1 + (fallos.get(olt.id) ?? 0))
    if (ahora - (ultimoIntento.get(olt.id) ?? 0) < espera || estadoSync(olt.id).en_curso) return
    ultimoIntento.set(olt.id, ahora)
    try { await sincronizarOlt(olt.tenant_id, olt); fallos.delete(olt.id) }
    catch (e) { fallos.set(olt.id, (fallos.get(olt.id) ?? 0) + 1); console.error('[ont-live]', olt.nombre, (e as Error).message) }
  }))
}

/**
 * Estado casi en tiempo real (Huawei): cada ~20 s se pregunta SOLO el estado de las ONTs conocidas (ONT_STATE_INTERVAL_S, mínimo 10).
 * Así «la desconecté» se refleja en segundos; la sincronización completa (potencias, altas/bajas) sigue a su propio ritmo.
 */
export const ESTADO_TICK_MS = 10_000
const ultimoEstado = new Map<string, number>()
const enCursoEstado = new Set<string>()
export async function sondearEstados() {
  if (process.env.ONT_LIVE_SYNC === '0') return
  const cfg = Number(process.env.ONT_STATE_INTERVAL_S)
  const cada = seg(Number.isFinite(cfg) && cfg >= 10 ? cfg : 20)
  const { data } = await db.from('olt_devices').select('*').eq('brand', 'huawei')
  const ahora = Date.now()
  await Promise.allSettled((data ?? []).map(async (raw) => {
    const olt = raw as OltRow
    if (olt.last_test_ok === false || enCursoEstado.has(olt.id) || estadoSync(olt.id).en_curso) return
    if (ahora - (ultimoEstado.get(olt.id) ?? 0) < cada * Math.min(5, 1 + (fallos.get(`e${olt.id}`) ?? 0))) return
    ultimoEstado.set(olt.id, ahora); enCursoEstado.add(olt.id)
    try { await refrescarEstadosHuawei(olt.tenant_id, olt); fallos.delete(`e${olt.id}`) }
    catch (e) { fallos.set(`e${olt.id}`, (fallos.get(`e${olt.id}`) ?? 0) + 1); console.error('[ont-estado]', olt.nombre, (e as Error).message) }
    finally { enCursoEstado.delete(olt.id) }
  }))
}
