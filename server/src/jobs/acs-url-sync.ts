// Mantiene la URL del ACS (perfil TR-069 «FibraOLT» de cada OLT Huawei) apuntando a la IP ACTUAL de este servidor.
// Si la PC cambia de red/IP, en ≤1 min el perfil de la OLT se corrige solo (y las ONT lo toman en su siguiente Inform/reinicio).
//  ACS_URL_AUTO=0        desactiva el job · ACS_PUBLIC_URL=http://host:7547 fija una URL (p. ej. IP pública/DNS) en vez de autodetectar
//  ACS_PROFILE_NAME      nombre del perfil gestionado (def. FibraOLT) · ACS_CWMP_PORT (def. 7547)
// El perfil de otro sistema (p. ej. «SmartOLT») nunca se toca: solo el que tiene ese nombre.
import dgram from 'node:dgram'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { conexion, type OltRow } from '../lib/olt.ts'
import { huaweiConfigurar, huaweiLeer, limpiarPaginacion } from '../ssh/huawei-client.ts'

/** IP local que el sistema operativo usaría para llegar a `destino` (UDP connect no envía paquetes). */
export function ipLocalHacia(destino: string): Promise<string | null> {
  return new Promise((ok) => {
    const s = dgram.createSocket('udp4')
    const fin = (v: string | null) => { try { s.close() } catch { /* ya cerrado */ } ok(v) }
    s.once('error', () => fin(null))
    try { s.connect(9, destino, () => { try { fin(s.address().address) } catch { fin(null) } }) } catch { fin(null) }
  })
}

const NOMBRE = () => process.env.ACS_PROFILE_NAME || 'FibraOLT'
export const urlDeseada = (ip: string) => process.env.ACS_PUBLIC_URL?.trim() || `http://${ip}:${process.env.ACS_CWMP_PORT || 7547}`

/** ID del perfil con ese nombre en la tabla `display ont tr069-server-profile all`. */
export function idPerfil(tabla: string, nombre: string): string | null {
  for (const l of tabla.split(/\r?\n/)) { const c = l.trim().split(/\s+/); if (/^\d+$/.test(c[0] ?? '') && c[1] === nombre) return c[0]! }
  return null
}

interface Enlace { tarjeta: string; puerto: string; ont: string }
/** ONT enlazadas a un perfil, leídas del volcado de configuración (`ont tr069-server-config <puerto> <ont> profile-id N` bajo `interface gpon F/S`). */
export function enlacesDePerfil(config: string, id: string): Enlace[] {
  const out: Enlace[] = []; let tarjeta = ''
  for (const l of config.split(/\r?\n/)) {
    const i = l.match(/^\s*interface gpon (\d+\/\d+)/); if (i) tarjeta = i[1]!
    const b = l.match(/ont tr069-server-config (\d+) (\d+) profile-id (\d+)/)
    if (b && b[3] === id && tarjeta) out.push({ tarjeta, puerto: b[1]!, ont: b[2]! })
  }
  return out
}

const enCurso = new Set<string>()
const ultima = new Map<string, string>() // olt → última URL verificada (evita SSH en cada pasada si nada cambió)
const ultimaLectura = new Map<string, number>()

/** Devuelve la URL aplicada si hubo cambio, o null si ya estaba bien / no aplica. */
export async function sincronizarUrlAcs(olt: OltRow): Promise<string | null> {
  const ip = await ipLocalHacia(olt.host)
  if (!ip && !process.env.ACS_PUBLIC_URL) return null
  const url = urlDeseada(ip ?? '')
  // Sin cambios desde la última verificación y revisada hace <10 min: no se abre SSH
  if (ultima.get(olt.id) === url && Date.now() - (ultimaLectura.get(olt.id) ?? 0) < 600_000) return null
  const cx = conexion(olt)
  const [lista] = await huaweiLeer(cx, ['display ont tr069-server-profile all | no-more'], 30_000)
  const id = idPerfil(limpiarPaginacion(lista?.salida ?? ''), NOMBRE())
  if (!id) return null // la OLT no tiene el perfil gestionado: nada que mantener
  const [det] = await huaweiLeer(cx, [`display ont tr069-server-profile profile-id ${id} | no-more`], 30_000)
  const actual = limpiarPaginacion(det?.salida ?? '').match(/URL\s*:\s*(\S+)/)?.[1]
  ultima.set(olt.id, url); ultimaLectura.set(olt.id, Date.now())
  if (actual === url) return null
  // La OLT no deja modificar un perfil enlazado: se desenlazan sus ONT, se cambia la URL y se vuelven a enlazar (siempre, aunque falle el cambio)
  const [cfg] = await huaweiLeer(cx, [{ send: 'display current-configuration | no-more', timeoutMs: 120_000 }], 125_000)
  const enlaces = enlacesDePerfil(limpiarPaginacion(cfg?.salida ?? ''), id)
  const porTarjeta = (f: (e: Enlace) => string) => [...new Set(enlaces.map((e) => e.tarjeta))].flatMap((t) => [`interface gpon ${t}`, ...enlaces.filter((e) => e.tarjeta === t).map(f), 'quit'])
  try {
    if (enlaces.length) await huaweiConfigurar(cx, porTarjeta((e) => `undo ont tr069-server-config ${e.puerto} ${e.ont}`), 40_000)
    await huaweiConfigurar(cx, [`ont tr069-server-profile modify profile-id ${id} url "${url}"`], 30_000)
  } finally {
    if (enlaces.length) await huaweiConfigurar(cx, porTarjeta((e) => `ont tr069-server-config ${e.puerto} ${e.ont} profile-id ${id}`), 40_000)
  }
  const [ver] = await huaweiLeer(cx, [`display ont tr069-server-profile profile-id ${id} | no-more`], 30_000)
  const nuevo = limpiarPaginacion(ver?.salida ?? '').match(/URL\s*:\s*(\S+)/)?.[1]
  if (nuevo !== url) { ultima.delete(olt.id); throw new Error(`La OLT no aceptó la URL (quedó ${nuevo ?? '?'})`) }
  console.log(`[acs-url] ${olt.nombre}: perfil ${NOMBRE()} ${actual ?? '?'} → ${url}`)
  return url
}

export async function mantenerUrlAcs() {
  if (process.env.ACS_URL_AUTO === '0') return
  const { data } = await db.from('olt_devices').select('*').eq('brand', 'huawei')
  await Promise.allSettled((data ?? []).map(async (raw) => {
    const olt = raw as OltRow
    if (olt.last_test_ok === false || enCurso.has(olt.id)) return
    enCurso.add(olt.id)
    try { await sincronizarUrlAcs(olt) } catch (e) { console.error('[acs-url]', olt.nombre, (e as Error).message) } finally { enCurso.delete(olt.id) }
  }))
}
