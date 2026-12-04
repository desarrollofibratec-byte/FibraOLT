// Cliente SSH Huawei MA5800 — comandos verificados en 07-comandos-reales-olt-ont.md
import { runShell, detectarFallo, type Conexion, type PasoInput, type Resultado } from './shell.ts'

export const HUAWEI_PROMPT = /[\w.\-]*(?:\([\w\-\/.]+\))?[>#]\s*$/
export const HUAWEI_FALLO = /Failure|% Parameter error|% Unknown command|% Incomplete|Error:/i
const CFG = { promptRe: HUAWEI_PROMPT, stepTimeoutMs: 30_000 }

/** Ejecuta comandos en modo lectura (enable) — para display ... */
export function huaweiLeer(conn: Conexion, comandos: PasoInput[], timeoutMs = 30_000) {
  return runShell(conn, { ...CFG, stepTimeoutMs: timeoutMs }, ['enable', 'config', ...comandos, 'quit']).then((r) => r.slice(2, -1))
}

/** Ejecuta comandos de configuración. `quit` final siempre; confirma (y/n) automáticamente. */
export async function huaweiConfigurar(conn: Conexion, comandos: PasoInput[], timeoutMs = 30_000): Promise<Resultado[]> {
  const r = await runShell(conn, { ...CFG, stepTimeoutMs: timeoutMs }, ['enable', 'config', ...comandos, 'quit'])
  const res = r.slice(2, -1)
  const fallo = detectarFallo(res, HUAWEI_FALLO)
  if (fallo) throw new HuaweiError(fallo)
  return res
}

export class HuaweiError extends Error {}

/** Quita la paginación residual y ruido de un volcado largo. */
export function limpiarPaginacion(t: string): string {
  return t.replace(/-{2,}\s*More\s*\(.*?\)\s*-{2,}\s*/gi, '').replace(/\x08+/g, '').replace(/\n{3,}/g, '\n\n')
}

// ---------- Constructores de comandos (07) ----------
export const cmd = {
  /** 07 §3.1 + 04 §4.7 — se ejecuta DENTRO de `interface gpon f/s` */
  registrarOnt: (p: { port: number; ontId: number; serial: string; lp: number; sp: number; desc: string }) =>
    `ont add ${p.port} ${p.ontId} sn-auth "${p.serial}" omci ont-lineprofile-id ${p.lp} ont-srvprofile-id ${p.sp} desc "${p.desc.replace(/"/g, '')}"`,
  /** 07 §4.1 */
  servicePort: (p: { vlan: number; f: number; s: number; port: number; ontId: number; gem?: number; inbound?: number; outbound?: number }) =>
    `service-port vlan ${p.vlan} gpon ${p.f}/${p.s}/${p.port} ont ${p.ontId} gemport ${p.gem ?? 1} multi-service user-vlan ${p.vlan} tag-transform translate inbound traffic-table index ${p.inbound ?? 8} outbound traffic-table index ${p.outbound ?? 9}`,
  /** 07 §2.1 — type4 (max, sin garantía). No requiere commit. */
  crearDba: (id: number, nombre: string, kbps: number) => `dba-profile add profile-id ${id} profile-name "${nombre}" type4 max ${kbps}`,
  /** 07 §2.2 */
  borrarDba: (id: number) => `dba-profile delete profile-id ${id}`,
  /** 07 §1.3 — OJO: "fec enable", NO "fec switch enable" (trampa de la etiqueta <E>) */
  crearLineProfile: (id: number, nombre: string, dba: number): string[] => [
    `ont-lineprofile gpon profile-id ${id} profile-name "${nombre}"`,
    'fec enable', 'omcc encrypt on', 'tr069 enable', 'mapping-mode priority',
    'tcont 0 dba-profile-id 2',
    `tcont 1 dba-profile-id ${dba}`, `tcont 2 dba-profile-id ${dba}`, `tcont 3 dba-profile-id ${dba}`,
    'gem add 1 eth tcont 1 encrypt on', 'gem add 2 eth tcont 2 encrypt on', 'gem add 3 eth tcont 3 encrypt on',
    'gem mapping 1 1 priority 0', 'gem mapping 2 1 priority 2', 'gem mapping 3 1 priority 5',
    'commit',
  ],
  /** 07 §1.5 — "ont-lineprofile gpon delete ..." NO funciona */
  borrarLineProfile: (id: number) => `undo ont-lineprofile gpon profile-id ${id}`,
  /** 07 §1.7 — solo reasigna el DBA de un perfil ya estructurado; NO repetir fec/omcc/gem */
  reasignarDba: (id: number, dba: number): string[] => [
    `ont-lineprofile gpon profile-id ${id}`,
    `tcont 1 dba-profile-id ${dba}`, `tcont 2 dba-profile-id ${dba}`, `tcont 3 dba-profile-id ${dba}`,
    'commit',
  ],
  /** 07 §3.4 */
  verServicePorts: (f: number, s: number, p: number, ontId: number) => `display service-port port ${f}/${s}/${p} ont ${ontId} | no-more`,
  quitarServicePort: (index: number) => `undo service-port ${index}`,
  borrarOnt: (port: number, ontId: number) => `ont delete ${port} ${ontId}`,
  activarOnt: (port: number, ontId: number) => `ont activate ${port} ${ontId}`,
  desactivarOnt: (port: number, ontId: number) => `ont deactivate ${port} ${ontId}`,
  /** 07 §3.2 */
  modificarOnt: (port: number, ontId: number, lp?: number, sp?: number) =>
    `ont modify ${port} ${ontId}${lp !== undefined ? ` ont-lineprofile-id ${lp}` : ''}${sp !== undefined ? ` ont-srvprofile-id ${sp}` : ''}`,
  // Lecturas (04)
  board: (frame = 0) => `display board ${frame}`,
  /** Verificados contra una MA5800-X17 real (R021C11): sin slot, `display cpu`/`display mem` se quedan esperando */
  cpu: (slot: number) => `display cpu 0/${slot}`,
  mem: (slot: number) => `display mem 0/${slot}`,
  temp: (slot: number) => `display temperature 0/${slot}`,
  /** `display port state 0/<slot>` NO existe en R021C11; se usa DENTRO de `interface gpon 0/<slot>` (ver parsePuertos) */
  portState: (slot: number) => `display port state 0/${slot}`,
  portStateAll: 'display port state all',
  autofind: 'display ont autofind all',
  uplinks: ['display interface GigabitEthernet brief', 'display interface XGigabitEthernet brief'],
  infoOnts: (port: string | number = 'all') => `display ont info ${port} all`,
  optical: (port: number, ontId: number) => `display ont optical-info ${port} ${ontId}`,
  config: 'display current-configuration | no-more',
  vlans: 'display vlan all | no-more',
}

// ---------- Parsers (sintaxis de salida típica MA5800; ajustar si el firmware difiere) ----------
export interface BoardRow { slot: number; tipo: string; estado: string }
/** "CPU occupancy: 9%" → 9 (null si la tarjeta respondió "Failure: ...") */
export const parseCpu = (t: string): number | null => { const m = t.match(/CPU occupancy:\s*(\d+)\s*%/i); return m ? Number(m[1]) : null }
/** "Memory occupancy: 49%" → 49 */
export const parseMem = (t: string): number | null => { const m = t.match(/Memory occupancy:\s*(\d+)\s*%/i); return m ? Number(m[1]) : null }
/** "The temperature of the board:  34C(  93F)" → 34 */
export const parseTemp = (t: string): number | null => { const m = t.match(/temperature of the board:\s*(-?\d+)\s*C/i); return m ? Number(m[1]) : null }

export function parseBoards(t: string): BoardRow[] {
  const out: BoardRow[] = []
  for (const l of t.split('\n')) {
    const m = l.match(/^\s*(\d+)\s+(\S+)\s+(Active_normal|Standby_normal|Normal|Failed|Offline|--|\S+)\s*/)
    if (m && !/^(BRD|-+)$/i.test(m[2]!)) out.push({ slot: Number(m[1]), tipo: m[2]!, estado: m[3]! })
  }
  return out
}

/**
 * ¿Es una tarjeta de interfaces PON? Los nombres reales son "H903GPHF" (GPON 16p), "H901XSHF"… (verificado en MA5800-X17);
 * en equipos más viejos "GPBD"/"GPBH". Las de control (MPLB) y uplink (NXED, PILA) NO lo son.
 */
export const esTarjetaPon = (tipo: string): boolean => /(?:^|[A-Z]\d{3})(?:GP|XG|XS)[A-Z]{2}/i.test(tipo)
/** Solo las tarjetas operativas se pueden consultar (las "Failed/Offline" responden "Board fault") */
export const tarjetaOperativa = (estado: string): boolean => /^(Normal|Active_normal|Standby_normal)$/i.test(estado)

export interface PortRow { puerto: string; admin: string; oper: string; desc: string; modulo?: string; estado?: string; tx?: number | null; temp?: number | null }

/**
 * `display port state all` DENTRO de `interface gpon 0/<slot>` (verificado en MA5800-X17 R021C11):
 * un bloque por puerto — "F/S/P  0/1/6", "Port state  Offline", "Optical Module status  Online", "TX power(dBm)  5.07"…
 * Nota: "Port state Offline" en un PON significa "sin ONTs en línea", no una falla del puerto.
 */
export function parsePuertos(t: string): PortRow[] {
  const out: PortRow[] = []
  const bloques = t.split(/(?=F\/S\/P\s+\d+\/\d+\/\d+)/).filter((b) => /^F\/S\/P\s+\d+\/\d+\/\d+/.test(b.trimStart()))
  for (const b of bloques) {
    const campo = (re: RegExp) => b.match(re)?.[1]?.trim()
    const puerto = campo(/F\/S\/P\s+(\d+\/\d+\/\d+)/)
    if (!puerto) continue
    const modulo = campo(/Optical Module status\s+(\S+)/i)?.toLowerCase() ?? '—'
    const estado = campo(/Port state\s+(\S+)/i)?.toLowerCase() ?? '—'
    const tx = campo(/TX power\(dBm\)\s+(-?[\d.]+)/i), temp = campo(/Temperature\(C\)\s+(-?[\d.]+)/i)
    out.push({ puerto, admin: modulo, oper: estado, desc: '', modulo, estado, tx: tx != null ? Number(tx) : null, temp: temp != null ? Number(temp) : null })
  }
  return out.length ? out : parsePortState(t) // firmwares con tabla "0/4/0 up up …"
}

export interface AutofindRow { frame: number; slot: number; port: number; serial: string; modelo: string | null; version: string | null; detectada: string | null }
/**
 * `display ont autofind all` (verificado): ONUs conectadas que la OLT ve pero NO están registradas. Un bloque por equipo:
 *   F/S/P : 0/1/6 · Ont SN : 48575443CD319AB1 (HWTC-CD319AB1) · Ont EquipmentID : HG8145V5V3 · Ont autofind time : …
 */
export function parseAutofind(t: string): AutofindRow[] {
  const out: AutofindRow[] = []
  for (const b of t.split(/(?=Number\s*:\s*\d+)/)) {
    const fsp = b.match(/F\/S\/P\s*:\s*(\d+)\/(\d+)\/(\d+)/)
    const sn = b.match(/Ont SN\s*:\s*([0-9A-Fa-f]{16})/)
    if (!fsp || !sn) continue
    out.push({
      frame: +fsp[1]!, slot: +fsp[2]!, port: +fsp[3]!, serial: sn[1]!.toUpperCase(),
      modelo: b.match(/Ont EquipmentID\s*:\s*(\S+)/)?.[1] ?? null,
      version: b.match(/Ont SoftwareVersion\s*:\s*(\S+)/)?.[1] ?? null,
      detectada: b.match(/Ont autofind time\s*:\s*(.+)/)?.[1]?.trim() ?? null,
    })
  }
  return out
}
export function parsePortState(t: string): PortRow[] {
  const out: PortRow[] = []
  for (const l of t.split('\n')) {
    const m = l.match(/^\s*(\d+\/\d+\/\d+)\s+(up|down)\s+(up|down)\s+\S+\s*(.*)$/i)
    if (m) out.push({ puerto: m[1]!, admin: m[2]!.toLowerCase(), oper: m[3]!.toLowerCase(), desc: (m[4] ?? '').trim() })
  }
  return out
}

export interface UplinkRow { interfaz: string; phy: string; protocolo: string; inUti: string; outUti: string }
export function parseUplinks(t: string): UplinkRow[] {
  const out: UplinkRow[] = []
  for (const l of t.split('\n')) {
    const m = l.match(/^\s*(X?GigabitEthernet\s*\d+\/\d+\/\d+)\s+(\S+)\s+(\S+)\s+([\d.]+%?)\s+([\d.]+%?)/i)
    if (m) out.push({ interfaz: m[1]!, phy: m[2]!, protocolo: m[3]!, inUti: m[4]!, outUti: m[5]! })
  }
  return out
}

export interface OntInfo { frame: number; slot: number; port: number; ontId: number; serial: string; runState: string; desc: string | null }
/**
 * Dos tablas (verificado en equipo real): estado y, debajo, descripciones.
 *   "0/ 1/6    0  48575443E868B2AF  active  offline  initial  initial  no"
 *   "0/ 1/6       0   Sergio Amado Segundo"
 */
export function parseOntInfo(t: string): OntInfo[] {
  const out: OntInfo[] = []
  const corte = t.search(/F\/S\/P\s+ONT-ID\s+Description/i)
  const tablaEstado = corte >= 0 ? t.slice(0, corte) : t
  const descripciones = new Map<string, string>()
  if (corte >= 0) {
    for (const m of t.slice(corte).matchAll(/^\s*(\d+)\/\s*(\d+)\/\s*(\d+)\s+(\d+)\s+(\S.*?)\s*$/gm)) descripciones.set(`${m[1]}/${m[2]}/${m[3]}/${m[4]}`, m[5]!)
  }
  const re = /^\s*(\d+)\/\s*(\d+)\/\s*(\d+)\s+(\d+)\s+([0-9A-Fa-f]{16})\s+\S+\s+(online|offline|\S+)/gm
  for (const m of tablaEstado.matchAll(re)) {
    out.push({ frame: +m[1]!, slot: +m[2]!, port: +m[3]!, ontId: +m[4]!, serial: m[5]!.toUpperCase(), runState: m[6]!.toLowerCase(), desc: descripciones.get(`${m[1]}/${m[2]}/${m[3]}/${m[4]}`) ?? null })
  }
  return out
}

const num = (re: RegExp, t: string) => { const m = t.match(re); return m ? Number(m[1]) : null }
export function parseOptical(t: string) {
  return {
    rx: num(/Rx optical power\(dBm\)\s*:\s*(-?[\d.]+)/i, t),
    tx: num(/Tx optical power\(dBm\)\s*:\s*(-?[\d.]+)/i, t),
    oltRx: num(/OLT Rx ONT optical power\(dBm\)\s*:\s*(-?[\d.]+)/i, t),
  }
}

/** índices de service-port a quitar antes de borrar la ONT */
export function parseServicePortIndexes(t: string): number[] {
  return [...t.matchAll(/^\s*(\d+)\s+\d+\s+/gm)].map((m) => Number(m[1]))
}
