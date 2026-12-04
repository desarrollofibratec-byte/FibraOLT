// Sincronización del inventario de ONTs desde las OLT (Huawei / V-SOL / ZTE). La usan tanto el botón «Sincronizar»
// como el sondeo en vivo (jobs/ont-live-sync.ts): UNA sola ejecución por OLT a la vez, compartida por quien la pida.
import { supabaseAdmin as db } from './supabase.ts'
import { HttpError, asInt } from './errors.ts'
import { conexion, enablePass, type OltRow } from './olt.ts'
import { huaweiLeer, cmd, parseBoards, parsePuertos, parseOntInfo, parseOptical, parseAutofind, esTarjetaPon, tarjetaOperativa } from '../ssh/huawei-client.ts'
import { vsolLeer, vcmd, parseOnuState, parseOnuInfo, type VsolCreds } from '../ssh/vsol-client.ts'
import { runZteCommands, zcmd, parseOnusRegistradas, parseInfoPuerto, parsePotencia, type ZteCreds } from '../ssh/zte-client.ts'

export interface Detectada { frame: number; slot: number; port: number; serial: string; modelo: string | null; version: string | null; detectada: string | null }
export interface EstadoSync { en_curso: boolean; at: string | null; error: string | null; detectadas: Detectada[] | null; duracion_ms: number | null }

const estados = new Map<string, EstadoSync>()
const enVuelo = new Map<string, Promise<Record<string, number>>>()
const vacio = (): EstadoSync => ({ en_curso: false, at: null, error: null, detectadas: null, duracion_ms: null })
export const estadoSync = (oltId: string): EstadoSync => ({ ...(estados.get(oltId) ?? vacio()), en_curso: enVuelo.has(oltId) })

/** Cuándo cambió el estado: null si es una ONT vista por primera vez (se ignora desde cuándo está así), ahora si cambió, o el valor anterior. */
const desde = (previo: { run_state: string | null; estado_desde: string | null } | undefined, nuevo: string | null, ahora: string) =>
  !previo ? null : previo.run_state !== nuevo ? ahora : previo.estado_desde

// ---------------------------------------------------------------- Huawei
const POTENCIAS_POR_CICLO = 15 // lecturas ópticas por ciclo (una por ONT en línea, las más antiguas primero): acota la carga sobre la OLT

/**
 * Mantiene el registro de puertos PON (olt_puertos_pon). Con estado observado actualiza solo esos campos (la capacidad, VLAN, perfil
 * y notas que editó el operador nunca se pisan); sin estado, solo crea el puerto si no existía. Nunca rompe la sincronización.
 */
interface PuertoObs { frame: number; slot: number; port: number; oper_state?: string | null; modulo?: string | null; tx_power_dbm?: number | null; temperatura_c?: number | null }
async function registrarPuertos(t: string, oltId: string, puertos: PuertoObs[]) {
  try {
    if (!puertos.length) return
    const ahora = new Date().toISOString()
    const base = (x: PuertoObs) => ({ tenant_id: t, olt_id: oltId, frame: x.frame, slot: x.slot, port: x.port })
    const conEstado = puertos.filter((x) => x.oper_state !== undefined)
    const sinEstado = puertos.filter((x) => x.oper_state === undefined)
    if (conEstado.length) await db.from('olt_puertos_pon').upsert(conEstado.map((x) => ({ ...base(x), oper_state: x.oper_state, modulo: x.modulo ?? null, tx_power_dbm: x.tx_power_dbm ?? null, temperatura_c: x.temperatura_c ?? null, observado_at: ahora })), { onConflict: 'olt_id,frame,slot,port' })
    if (sinEstado.length) await db.from('olt_puertos_pon').upsert(sinEstado.map(base), { onConflict: 'olt_id,frame,slot,port', ignoreDuplicates: true })
  } catch (e) { console.error('[ont-sync] registrando puertos PON:', (e as Error).message) }
}

export async function sincronizarHuawei(t: string, olt: OltRow) {
  const cx = conexion(olt)
  const [boardsOut] = await huaweiLeer(cx, [cmd.board(0)])
  // Tarjetas PON operativas (p. ej. H903GPHF «Normal»); las «Failed/Offline» no se pueden consultar
  const slots = parseBoards(boardsOut?.salida ?? '').filter((b) => esTarjetaPon(b.tipo) && tarjetaOperativa(b.estado)).map((b) => b.slot)
  if (!slots.length) throw new HttpError(502, 'No se detectaron tarjetas GPON operativas en la OLT')

  // Puertos de cada tarjeta: `display port state all` dentro de `interface gpon 0/<slot>`
  const portsOut = await huaweiLeer(cx, slots.flatMap((s) => [`interface gpon 0/${s}`, cmd.portStateAll, 'quit']))
  const puertos = portsOut.filter((_, i) => i % 3 === 1).flatMap((r) => parsePuertos(r.salida))
  await registrarPuertos(t, olt.id, puertos.map((pt) => { const [f, sl, p] = pt.puerto.split('/').map(Number) as [number, number, number]; return { frame: f, slot: sl, port: p, oper_state: pt.estado ?? null, modulo: pt.modulo ?? null, tx_power_dbm: pt.tx ?? null, temperatura_c: pt.temp ?? null } }))

  const pasos = puertos.flatMap((pt) => {
    const [f, s, p] = pt.puerto.split('/').map(Number) as [number, number, number]
    return [`interface gpon ${f}/${s}`, `display ont info ${p} all`, 'quit']
  })
  const infos = pasos.length ? await huaweiLeer(cx, pasos, 45_000) : []
  const onts = infos.filter((_, i) => i % 3 === 1).flatMap((r) => parseOntInfo(r.salida))

  const ahora = new Date().toISOString()
  const { data: cache } = await db.from('olt_ont_inventory').select('id, frame, slot, port, ont_id, run_state, estado_desde').eq('tenant_id', t).eq('olt_id', olt.id)
  const previos = new Map((cache ?? []).map((r) => [`${r.frame}/${r.slot}/${r.port}/${r.ont_id}`, r]))
  if (onts.length) {
    const { error } = await db.from('olt_ont_inventory').upsert(
      onts.map((o) => ({
        tenant_id: t, olt_id: olt.id, frame: o.frame, slot: o.slot, port: o.port, ont_id: o.ontId, serial: o.serial, run_state: o.runState,
        estado_desde: desde(previos.get(`${o.frame}/${o.slot}/${o.port}/${o.ontId}`), o.runState, ahora),
        ...(o.desc ? { descripcion: o.desc } : {}), actualizado_at: ahora,
      })),
      { onConflict: 'olt_id,frame,slot,port,ont_id' })
    if (error) throw new HttpError(500, error.message)
  }
  // elimina de la caché las ONTs de los puertos escaneados que ya no existen en la OLT
  const vivos = new Set(onts.map((o) => `${o.frame}/${o.slot}/${o.port}/${o.ontId}`))
  const escaneados = new Set(puertos.map((p) => p.puerto))
  const obsoletas = (cache ?? []).filter((r) => escaneados.has(`${r.frame}/${r.slot}/${r.port}`) && !vivos.has(`${r.frame}/${r.slot}/${r.port}/${r.ont_id}`)).map((r) => r.id)
  if (obsoletas.length) await db.from('olt_ont_inventory').delete().in('id', obsoletas)
  return { puertos: puertos.length, onts: onts.length, eliminadas: obsoletas.length }
}

/**
 * Refresco LIGERO de estado (en línea / fuera de línea) de las ONTs ya conocidas: una sesión SSH, un `display ont info` por puerto con ONTs.
 * Solo toca run_state, estado_desde y actualizado_at (nunca borra ni crea ONTs: eso lo hace la sincronización completa).
 * Si una ONT pasa a fuera de línea se limpia su potencia (un valor viejo sería engañoso). Devuelve cuántas cambiaron.
 */
export async function refrescarEstadosHuawei(t: string, olt: OltRow): Promise<number> {
  const { data: cache } = await db.from('olt_ont_inventory').select('id, frame, slot, port, ont_id, run_state, estado_desde').eq('tenant_id', t).eq('olt_id', olt.id)
  if (!cache?.length) return 0
  const puertos = [...new Set(cache.map((r) => `${r.frame}/${r.slot}/${r.port}`))]
  const pasos = puertos.flatMap((k) => { const [f, s, p] = k.split('/').map(Number) as [number, number, number]; return [`interface gpon ${f}/${s}`, `display ont info ${p} all`, 'quit'] })
  const infos = await huaweiLeer(conexion(olt), pasos, 30_000)
  const reales = new Map(infos.filter((_, i) => i % 3 === 1).flatMap((r) => parseOntInfo(r.salida)).map((o) => [`${o.frame}/${o.slot}/${o.port}/${o.ontId}`, o.runState]))
  const ahora = new Date().toISOString(); let cambios = 0
  for (const r of cache) {
    const nuevo = reales.get(`${r.frame}/${r.slot}/${r.port}/${r.ont_id}`)
    if (!nuevo || nuevo === r.run_state) continue // sin dato del puerto (falló la lectura) o sin cambio: no se toca
    const extra = nuevo === 'online' ? {} : { rx_power_dbm: null, tx_power_dbm: null, olt_rx_power_dbm: null }
    await db.from('olt_ont_inventory').update({ run_state: nuevo, estado_desde: ahora, actualizado_at: ahora, ...extra }).eq('id', r.id)
    cambios++
  }
  return cambios
}

/** Lee la potencia óptica de las ONTs en línea cuya lectura es más vieja (en UNA sesión). Si falla se conservan los últimos valores: nunca se inventa uno. */
export async function leerPotenciasHuawei(t: string, olt: OltRow, limite = POTENCIAS_POR_CICLO): Promise<number> {
  const { data } = await db.from('olt_ont_inventory').select('frame, slot, port, ont_id').eq('tenant_id', t).eq('olt_id', olt.id).eq('run_state', 'online')
    .order('potencia_at', { ascending: true, nullsFirst: true }).limit(limite)
  if (!data?.length) return 0
  const r = await huaweiLeer(conexion(olt), data.flatMap((o) => [`interface gpon ${o.frame}/${o.slot}`, cmd.optical(o.port, o.ont_id), 'quit']), 45_000)
  const ahora = new Date().toISOString()
  let n = 0
  for (const [i, o] of data.entries()) {
    const op = parseOptical(r[i * 3 + 1]?.salida ?? '')
    if (op.rx === null && op.tx === null && op.oltRx === null) continue
    await db.from('olt_ont_inventory').update({ rx_power_dbm: op.rx, tx_power_dbm: op.tx, olt_rx_power_dbm: op.oltRx, potencia_at: ahora })
      .eq('tenant_id', t).eq('olt_id', olt.id).eq('frame', o.frame).eq('slot', o.slot).eq('port', o.port).eq('ont_id', o.ont_id)
    n++
  }
  return n
}

/** ONUs que la OLT ve conectadas pero aún no están registradas (`display ont autofind all`, solo lectura). */
export async function detectarHuawei(olt: OltRow): Promise<Detectada[]> {
  const [r] = await huaweiLeer(conexion(olt), [{ send: cmd.autofind, timeoutMs: 30_000 }], 35_000)
  return parseAutofind(r?.salida ?? '')
}

// ---------------------------------------------------------------- V-SOL
const vcreds = (o: OltRow): VsolCreds => ({ ...conexion(o), enablePass: enablePass(o) })

/** Recorre los puertos GPON (extra_params.pon_ports, 1..N) en UNA sesión: estado + serial por ONU. */
export async function sincronizarVsol(t: string, olt: OltRow) {
  const ports = asInt((olt.extra_params ?? {}).pon_ports ?? 4, 'pon_ports', 1, 64)
  const pasos = Array.from({ length: ports }, (_, i) => [vcmd.interfaz(i + 1), vcmd.estados, vcmd.info, 'exit']).flat()
  const r = await vsolLeer(vcreds(olt), pasos, 40_000)

  const { data: cache } = await db.from('vsol_ont_inventory').select('port, onu_id, run_state, estado_desde').eq('tenant_id', t).eq('olt_id', olt.id)
  const previos = new Map((cache ?? []).map((x) => [`${x.port}/${x.onu_id}`, x]))
  const ahora = new Date().toISOString()
  const filas: Record<string, unknown>[] = []
  for (let p = 1; p <= ports; p++) {
    const base = (p - 1) * 4
    const estadosOnu = parseOnuState(r[base + 1]?.salida ?? '', p)
    const seriales = new Map(parseOnuInfo(r[base + 2]?.salida ?? '').map((x) => [x.onuId, x.serial]))
    for (const e of estadosOnu) {
      const serial = e.serial ?? seriales.get(e.onuId)
      if (serial) filas.push({ tenant_id: t, olt_id: olt.id, port: p, onu_id: e.onuId, serial, run_state: e.estado, estado_desde: desde(previos.get(`${p}/${e.onuId}`), e.estado, ahora), actualizado_at: ahora })
    }
  }
  if (filas.length) {
    const { error } = await db.from('vsol_ont_inventory').upsert(filas, { onConflict: 'olt_id,port,onu_id' })
    if (error) throw new HttpError(500, error.message)
  }
  await registrarPuertos(t, olt.id, Array.from({ length: ports }, (_, i) => ({ frame: 0, slot: 0, port: i + 1 })))
  return { puertos: ports, onus: filas.length }
}

// ---------------------------------------------------------------- ZTE
const zcreds = (o: OltRow): ZteCreds => ({ ...conexion(o), enablePass: enablePass(o) })

/** show run → ONUs registradas → una sesión por puerto físico → estado y (si hay) potencia. */
export async function sincronizarZte(t: string, olt: OltRow) {
  const [run] = await runZteCommands(zcreds(olt), [{ send: zcmd.showRun, timeoutMs: 90_000 }], { configMode: false, timeoutMs: 90_000 })
  const registradas = parseOnusRegistradas(run?.salida ?? '')
  const ahora = new Date().toISOString()
  const { data: cache } = await db.from('zte_ont_inventory').select('frame, slot, port, onu_id, run_state, estado_desde').eq('tenant_id', t).eq('olt_id', olt.id)
  const previos = new Map((cache ?? []).map((x) => [`${x.frame}/${x.slot}/${x.port}/${x.onu_id}`, x]))
  if (registradas.length) {
    const { data: modelos } = await db.from('ont_models').select('id, nombre').eq('tenant_id', t)
    await db.from('zte_ont_inventory').upsert(registradas.map((o) => ({
      tenant_id: t, olt_id: olt.id, frame: o.frame, slot: o.slot, port: o.port, onu_id: o.onuId, serial: o.serial, modelo: o.modelo,
      modelo_id: modelos?.find((m) => m.nombre === o.modelo)?.id ?? null, actualizado_at: ahora,
    })), { onConflict: 'olt_id,frame,slot,port,onu_id', ignoreDuplicates: false })
  }

  // agrupa por puerto físico: UNA sesión SSH por puerto
  const puertos = new Set(registradas.map((o) => `${o.frame}/${o.slot}/${o.port}`))
  await registrarPuertos(t, olt.id, [...puertos].map((k) => { const [f, sl, p] = k.split('/').map(Number) as [number, number, number]; return { frame: f, slot: sl, port: p } }))
  let actualizadas = 0
  for (const k of puertos) {
    const [f, s, p] = k.split('/').map(Number) as [number, number, number]
    try {
      const r = await runZteCommands(zcreds(olt), [zcmd.infoPuerto(f, s, p)], { configMode: false })
      for (const e of parseInfoPuerto(r[0]?.salida ?? '')) {
        const upd: Record<string, unknown> = { run_state: e.estado, estado_desde: desde(previos.get(`${f}/${s}/${p}/${e.onuId}`), e.estado, ahora), actualizado_at: ahora }
        if (e.estado === 'online') {
          // potencia: comando NO confirmado — si falla, queda null, nunca se inventa un valor
          try {
            const pr = await runZteCommands(zcreds(olt), [zcmd.potencia(f, s, p, e.onuId)], { configMode: false, timeoutMs: 15_000 })
            const pw = parsePotencia(pr[0]?.salida ?? '')
            upd.rx_power_dbm = pw.rx; upd.tx_power_dbm = pw.tx; upd.potencia_at = ahora
          } catch { upd.rx_power_dbm = null; upd.tx_power_dbm = null }
        }
        await db.from('zte_ont_inventory').update(upd).eq('olt_id', olt.id).eq('frame', f).eq('slot', s).eq('port', p).eq('onu_id', e.onuId)
        actualizadas++
      }
    } catch { /* un puerto que falla no aborta el resto */ }
  }
  return { onus: registradas.length, estados_actualizados: actualizadas }
}

// ---------------------------------------------------------------- Orquestación
async function ciclo(t: string, olt: OltRow): Promise<Record<string, number>> {
  if (olt.brand === 'huawei') {
    const r = await sincronizarHuawei(t, olt)
    // Extras que no deben tumbar la sincronización base: si fallan, quedan los últimos valores buenos
    const potencias = await leerPotenciasHuawei(t, olt).catch(() => 0)
    const detectadas = await detectarHuawei(olt).catch(() => null)
    estados.set(olt.id, { ...(estados.get(olt.id) ?? vacio()), detectadas })
    return { ...r, potencias, detectadas: detectadas?.length ?? 0 }
  }
  return olt.brand === 'vsol' ? sincronizarVsol(t, olt) : sincronizarZte(t, olt)
}

/** Sincroniza una OLT. Si ya hay una en curso, se reutiliza (el botón y el sondeo nunca abren dos sesiones a la vez). */
export function sincronizarOlt(t: string, olt: OltRow): Promise<Record<string, number>> {
  const previa = enVuelo.get(olt.id)
  if (previa) return previa
  const inicio = Date.now()
  const p = ciclo(t, olt).then((r) => {
    estados.set(olt.id, { ...(estados.get(olt.id) ?? vacio()), at: new Date().toISOString(), error: null, duracion_ms: Date.now() - inicio })
    return r
  }).catch((e) => {
    estados.set(olt.id, { ...(estados.get(olt.id) ?? vacio()), error: (e as Error).message, duracion_ms: Date.now() - inicio })
    throw e
  }).finally(() => { enVuelo.delete(olt.id) })
  enVuelo.set(olt.id, p)
  return p
}
