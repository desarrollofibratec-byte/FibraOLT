// Cliente SSH V-SOL — CLI estilo Cisco/Zebra: login → enable (password aparte) → configure terminal
import { runShell, detectarFallo, type Conexion, type PasoInput, type Resultado } from './shell.ts'

export const VSOL_PROMPT = /[\w.\-]*(?:\([\w\-\/.: ]+\))?[>#]\s*$/
// El equipo emite líneas espontáneas tipo "User Login... Logined from ..." en CUALQUIER momento (05 §5.2)
export const VSOL_NOISE = [/User Login/i, /Logined from/i, /^\s*Login(ed)? (from|by)/i]
const FALLO = /Unknown command|Invalid input|incomplete|% Error|Failure|Error:/i
const CFG = { promptRe: VSOL_PROMPT, noise: VSOL_NOISE, stepTimeoutMs: 30_000 }

export class VsolError extends Error {}

export interface VsolCreds extends Conexion { enablePass: string }

function preludio(c: VsolCreds, config: boolean): PasoInput[] {
  const p: PasoInput[] = [{ send: 'enable', expect: /(Password:\s*|[#>]\s*)$/ }]
  // Si pidió password la enviamos; si no, el prompt # ya llegó
  p.push({ send: c.enablePass })
  if (config) p.push('configure terminal')
  return p
}

export async function vsolEjecutar(c: VsolCreds, comandos: PasoInput[], opts: { config?: boolean; timeoutMs?: number } = {}): Promise<Resultado[]> {
  const config = opts.config ?? true
  const pre = preludio(c, config)
  const r = await runShell(c, { ...CFG, stepTimeoutMs: opts.timeoutMs ?? 30_000 }, [...pre, ...comandos])
  const res = r.slice(pre.length)
  const fallo = detectarFallo(res, FALLO)
  if (fallo) throw new VsolError(fallo)
  return res
}

/** Lecturas puras (show ...) en modo enable, sin configure terminal. No lanza por texto de error. */
export async function vsolLeer(c: VsolCreds, comandos: PasoInput[], timeoutMs = 30_000): Promise<Resultado[]> {
  const pre = preludio(c, false)
  const r = await runShell(c, { ...CFG, stepTimeoutMs: timeoutMs }, [...pre, ...comandos])
  return r.slice(pre.length)
}

// Todos los `show onu ...` van DENTRO de "interface gpon 0/<puerto>"; puertos GPON empiezan en 1
export const vcmd = {
  interfaz: (puerto: number) => `interface gpon 0/${puerto}`,
  /** 05 §5.4 */
  registrarOnu: (p: { onuId: number; serial: string; onuProfile: number; dbaProfile: number; desc: string }) =>
    `onu add ${p.onuId} sn ${p.serial} onu-profile-id ${p.onuProfile} dba-profile-id ${p.dbaProfile} desc ${p.desc.replace(/\s+/g, '_')}`,
  vlanOnu: (onuId: number, vlan: number) => [
    `onu ${onuId} service-port 1 gemport 1 uservlan ${vlan} vlan ${vlan}`,
    `onu ${onuId} portvlan veip 1 mode tag vlan ${vlan}`,
  ],
  // NO verificados end-to-end contra hardware real (05 §5.4)
  eliminarOnu: (onuId: number) => `no onu ${onuId}`,
  activarOnu: (onuId: number) => `onu ${onuId} activate`,
  desactivarOnu: (onuId: number) => `onu ${onuId} deactivate`,
  estados: 'show onu state',
  info: 'show onu info',
  optica: (onuId: number) => `show onu optical-info ${onuId}`,
  autoFind: 'show onu auto-find',
  guardar: 'write',
}

export interface VsolOnuEstado { port: number; onuId: number; serial?: string; estado: string }
export function parseOnuState(t: string, puerto: number): VsolOnuEstado[] {
  const out: VsolOnuEstado[] = []
  for (const l of t.split('\n')) {
    const m = l.match(/^\s*(?:\d+\/)?(\d+)\s+(?:(\w{4}[0-9A-Fa-f]{8})\s+)?(online|offline|working|los|dying[-\s]?gasp|\w+)\s*/i)
    if (m && /^(online|offline|working|los|dying)/i.test(m[3]!)) {
      out.push({ port: puerto, onuId: Number(m[1]), serial: m[2], estado: /online|working/i.test(m[3]!) ? 'online' : 'offline' })
    }
  }
  return out
}
export function parseOnuInfo(t: string): { onuId: number; serial: string }[] {
  return [...t.matchAll(/^\s*(?:\d+\/)?(\d+)\s+.*?\b([A-Z]{4}[0-9A-Fa-f]{8})\b/gm)].map((m) => ({ onuId: Number(m[1]), serial: m[2]!.toUpperCase() }))
}
export function parseOpticaVsol(t: string) {
  const g = (re: RegExp) => { const m = t.match(re); return m ? Number(m[1]) : null }
  return { rx: g(/Rx optical level\s*:?\s*(-?[\d.]+)/i), tx: g(/Tx optical level\s*:?\s*(-?[\d.]+)/i) }
}
