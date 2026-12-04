// Monitor de disponibilidad de OLT y MikroTik (cada 30 s).
// Comprobación barata: ¿el puerto de gestión acepta TCP? Detecta equipo apagado, cable/enlace caído o servicio detenido
// sin abrir sesiones SSH/API en cada ciclo. Una caída se declara tras 2 fallos seguidos (evita falsas alarmas por un
// paquete perdido); la recuperación se declara al primer éxito. Cada cambio de estado genera un evento en `alertas_red`.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { puertoAbierto } from '../lib/net.ts'

export const MONITOR_INTERVAL_MS = 30_000
const FALLOS_PARA_CAIDA = 2
const RETENCION_DIAS = 30

interface Equipo {
  id: string; tenant_id: string; nombre: string; host: string; puerto: number
  monitor_ok: boolean | null; monitor_fallos: number; monitor_desde: string | null
}
type Tipo = 'olt' | 'mikrotik'

const TABLAS: Record<Tipo, { tabla: string; puerto: string }> = {
  olt: { tabla: 'olt_devices', puerto: 'ssh_port' },
  mikrotik: { tabla: 'mikrotik_devices', puerto: 'port' },
}

async function cargar(tipo: Tipo): Promise<Equipo[]> {
  const { tabla, puerto } = TABLAS[tipo]
  // Solo columnas necesarias: nunca se leen credenciales aquí
  const { data, error } = await db.from(tabla).select(`id, tenant_id, nombre, host, ${puerto}, monitor_ok, monitor_fallos, monitor_desde`)
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as Record<string, unknown>[]).map((r) => ({ ...(r as unknown as Equipo), puerto: Number(r[puerto]) }))
}

async function chequear(tipo: Tipo, e: Equipo) {
  let ok = true, error: string | null = null
  try { await puertoAbierto(e.host, e.puerto, 4000) } catch (x) { ok = false; error = (x as Error).message }

  const fallos = ok ? 0 : e.monitor_fallos + 1
  // Estado nuevo: éxito → online; fallo → offline solo tras N seguidos (mientras tanto conserva el anterior)
  const nuevo: boolean | null = ok ? true : fallos >= FALLOS_PARA_CAIDA ? false : e.monitor_ok
  const ahora = new Date().toISOString()
  const cambio = nuevo !== e.monitor_ok && nuevo !== null

  await db.from(TABLAS[tipo].tabla).update({
    monitor_ok: nuevo, monitor_at: ahora, monitor_fallos: fallos, monitor_error: ok ? null : error,
    ...(cambio || e.monitor_desde === null ? { monitor_desde: ahora } : {}),
  }).eq('id', e.id).eq('tenant_id', e.tenant_id)

  // Evento: caída (online/desconocido → offline) o recuperación (offline → online). El primer "online" no alerta.
  if (cambio && (nuevo === false || e.monitor_ok === false)) {
    await db.from('alertas_red').insert({
      tenant_id: e.tenant_id, tipo, equipo_id: e.id, nombre: e.nombre, host: e.host,
      evento: nuevo === false ? 'caida' : 'recuperado',
      detalle: nuevo === false ? error : 'El equipo volvió a responder',
    })
  }
}

let corriendo = false
let ciclos = 0

export async function monitorearRed() {
  if (corriendo) return // un ciclo lento no se solapa con el siguiente
  corriendo = true
  try {
    const [olts, mks] = await Promise.all([cargar('olt'), cargar('mikrotik')])
    await Promise.allSettled([
      ...olts.map((o) => chequear('olt', o)),
      ...mks.map((m) => chequear('mikrotik', m)),
    ])
    // Limpieza del historial (~ cada hora)
    if (++ciclos % 120 === 0) {
      const limite = new Date(Date.now() - RETENCION_DIAS * 86_400_000).toISOString()
      await db.from('alertas_red').delete().lt('created_at', limite)
    }
  } finally { corriendo = false }
}
