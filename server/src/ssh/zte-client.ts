// Cliente SSH ZTE (ZXA10 C300/C600/C620) — CLI estilo Cisco.
// Login deja en ZXAN>, "enable"+password → ZXAN#, "conf t" → config. Ctrl+Z vuelve a modo privilegiado.
// CONFIRMADO por manual ZTE C620: registro de ONU, VLAN, TCONT, onu-type, show pon onu information.
// NO CONFIRMADO (sintaxis típica): eliminar ONU, activar/desactivar, potencia óptica, borrar VLAN/perfil/tipo.
import { runShell, detectarFallo, CTRL_Z, type Conexion, type PasoInput, type Resultado } from './shell.ts'

export const ZTE_PROMPT = /[#>]\s*$/
export const ZTE_PASSWORD = /Password:\s*$/
const FALLO = /Unknown command|Invalid input|incomplete|Error|Failure/i

export class ZteError extends Error {}
export interface ZteCreds extends Conexion { enablePass?: string }

export async function runZteCommands(c: ZteCreds, comandos: PasoInput[], opts: { configMode?: boolean; timeoutMs?: number } = {}): Promise<Resultado[]> {
  const configMode = opts.configMode ?? true
  const pre: PasoInput[] = [
    { send: 'enable', expect: /(Password:\s*|[#>]\s*)$/ },
    { send: c.enablePass ?? c.password },
    ...(configMode ? ['conf t'] : []),
  ]
  const r = await runShell(c, { promptRe: ZTE_PROMPT, stepTimeoutMs: opts.timeoutMs ?? 30_000 }, [...pre, ...comandos])
  return r.slice(pre.length)
}

/** Igual criterio que VSOL: el comando rechazado no rompe el protocolo, solo aparece en el texto. */
export function verificarFalloZte(res: Resultado[]): string | null {
  return detectarFallo(res, FALLO)
}

export const ctrlZ = { send: CTRL_Z, raw: true } as const

// ---------- Constructores (zte-commands) ----------
export const ifOlt = (f: number, s: number, p: number) => `gpon_olt-${f}/${s}/${p}`
export const ifOnu = (f: number, s: number, p: number, id: number) => `gpon_onu-${f}/${s}/${p}:${id}`

export const zcmd = {
  /** CONFIRMADO end-to-end (06 §6.4) */
  registrarOnu(p: {
    frame: number; slot: number; port: number; onuId: number; modelo: string; serial: string
    nombre: string; descripcion: string; tcont: string; vlanUsuario: number; vlanNucleo: number; ethPort: number; service: string
  }): PasoInput[] {
    return [
      `interface ${ifOlt(p.frame, p.slot, p.port)}`,
      `onu ${p.onuId} type ${p.modelo} sn ${p.serial}`,
      'exit',
      `interface ${ifOnu(p.frame, p.slot, p.port, p.onuId)}`,
      `name ${p.nombre}`,
      `description ${p.descripcion}`,
      'sn-bind enable sn',
      `tcont 1 name PPP profile ${p.tcont}`,
      'gemport 1 name PPP unicast tcont 1 dir both',
      'encrypt 1 enable downstream',
      'switchport mode hybrid vport 1',
      `service-port 1 vport 1 user-vlan ${p.vlanUsuario} vlan ${p.vlanNucleo}`,
      'exit',
      `pon-onu-mng ${ifOnu(p.frame, p.slot, p.port, p.onuId)}`,
      `vlan port eth_0/${p.ethPort} mode tag vlan ${p.vlanNucleo}`,
      `service ${p.service} type internet gemport 1 vlan ${p.vlanNucleo}`,
      ctrlZ,
      'write',
    ]
  },
  /** CONFIRMADO (06 §6.5) */
  crearVlan: (n: number): PasoInput[] => [`vlan ${n}`, 'exit', ctrlZ, 'write'],
  crearTcont: (nombre: string, assured: number, max: number): PasoInput[] =>
    ['gpon', `profile tcont ${nombre} type 3 assured ${assured} maximum ${max}`, 'exit', ctrlZ, 'write'],
  crearOnuType(t: { nombre: string; maxTcont: number; maxGemport: number; maxSwitch: number; maxFlow: number; maxIphost: number; eth: number; wifi: number }): PasoInput[] {
    const p: PasoInput[] = [
      'pon',
      `onu-type ${t.nombre} gpon max-tcont ${t.maxTcont}`,
      `onu-type ${t.nombre} gpon max-gemport ${t.maxGemport}`,
      `onu-type ${t.nombre} gpon max-switch-perslot ${t.maxSwitch}`,
      `onu-type ${t.nombre} gpon max-flow-perswitch ${t.maxFlow}`,
      `onu-type ${t.nombre} gpon max-iphost ${t.maxIphost}`,
    ]
    for (let i = 1; i <= t.eth; i++) p.push(`onu-type-if ${t.nombre} eth_0/${i}`)
    for (let i = 1; i <= t.wifi; i++) p.push(`onu-type-if ${t.nombre} wifi_0/${i}`)
    return [...p, 'exit', ctrlZ, 'write']
  },
  // ---- NO CONFIRMADOS (6.7) ----
  eliminarOnu: (f: number, s: number, p: number, id: number): PasoInput[] => [`interface ${ifOlt(f, s, p)}`, `no onu ${id}`, 'exit', ctrlZ, 'write'],
  adminOnu: (f: number, s: number, p: number, id: number, on: boolean): PasoInput[] =>
    [`interface ${ifOlt(f, s, p)}`, `onu ${id} admin-state ${on ? 'enable' : 'disable'}`, 'exit', ctrlZ, 'write'],
  borrarVlan: (n: number): PasoInput[] => [`no vlan ${n}`, ctrlZ, 'write'],
  borrarTcont: (nombre: string): PasoInput[] => ['gpon', `no profile tcont ${nombre}`, 'exit', ctrlZ, 'write'],
  borrarOnuType: (nombre: string): PasoInput[] => ['pon', `no onu-type ${nombre}`, 'exit', ctrlZ, 'write'],
  // ---- Lecturas ----
  infoPuerto: (f: number, s: number, p: number) => `show pon onu information ${ifOlt(f, s, p)}`,
  potencia: (f: number, s: number, p: number, id: number) => `show pon power attenuation ${ifOnu(f, s, p, id)}`, // NO confirmado
  tcontProfiles: 'show gpon profile tcont',
  onuTypes: 'show onu-type',
  showRun: 'show run',
  sinConfigurar: 'show pon uncfg',
}

// ---------- Parsers ----------
export interface ZteOnuReg { frame: number; slot: number; port: number; onuId: number; modelo: string; serial: string }
export function parseOnusRegistradas(showRun: string): ZteOnuReg[] {
  const out: ZteOnuReg[] = []
  let cur: { f: number; s: number; p: number } | null = null
  for (const l of showRun.split('\n')) {
    const i = l.match(/^interface gpon_olt-(\d+)\/(\d+)\/(\d+)/)
    if (i) { cur = { f: +i[1]!, s: +i[2]!, p: +i[3]! }; continue }
    const o = l.match(/^\s*onu\s+(\d+)\s+type\s+(\S+)\s+sn\s+(\S+)/)
    if (o && cur) out.push({ frame: cur.f, slot: cur.s, port: cur.p, onuId: +o[1]!, modelo: o[2]!, serial: o[3]! })
    if (/^!/.test(l)) cur = null
  }
  return out
}
/** Columna State: working = online */
export function parseInfoPuerto(t: string): { onuId: number; estado: string }[] {
  const out: { onuId: number; estado: string }[] = []
  for (const l of t.split('\n')) {
    const m = l.match(/gpon_onu-\d+\/\d+\/\d+:(\d+)\s+.*?\b(working|offline|los|dyinggasp|syncmib|logging|authfailed)\b/i)
    if (m) out.push({ onuId: +m[1]!, estado: m[2]!.toLowerCase() === 'working' ? 'online' : 'offline' })
  }
  return out
}
export function parsePotencia(t: string): { rx: number | null; tx: number | null } {
  const g = (re: RegExp) => { const m = t.match(re); return m ? Number(m[1]) : null }
  return { rx: g(/Rx\s*:?\s*(-?[\d.]+)\s*\(?dbm/i), tx: g(/Tx\s*:?\s*(-?[\d.]+)\s*\(?dbm/i) }
}
export function parseTcontProfiles(t: string) {
  return [...t.matchAll(/profile tcont (\S+)\s+type\s+\d+\s+assured\s+(\d+)\s+maximum\s+(\d+)/gi)].map((m) => ({ nombre: m[1]!, assured: +m[2]!, maximum: +m[3]! }))
}
export function parseVlansRun(t: string): number[] {
  return [...t.matchAll(/^vlan\s+(\d+)\s*$/gm)].map((m) => Number(m[1]))
}
export function parseOnuTypes(t: string): string[] {
  return [...new Set([...t.matchAll(/^onu-type\s+(\S+)\s+gpon/gm)].map((m) => m[1]!))]
}
