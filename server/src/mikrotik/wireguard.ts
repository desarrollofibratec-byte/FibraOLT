// WireGuard en RouterOS 7 — lógica pura (sin red): llaves, direccionamiento, validaciones y archivo del cliente.
// Todo lo que el sistema crea en el router lleva MARCA en el comentario, para distinguirlo (y poder borrarlo) sin tocar lo demás.
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { HttpError } from '../lib/errors.ts'

export const MARCA = 'fibraolt-wg'

// ---------- Llaves ----------
const b64 = (buf: Buffer) => buf.toString('base64')

/** Par de llaves Curve25519 en el formato de WireGuard (base64 de 32 bytes). La privada NO se guarda en ningún lado. */
export function generarLlaves(): { privada: string; publica: string } {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  const priv = privateKey.export({ format: 'jwk' }), pub = publicKey.export({ format: 'jwk' })
  return { privada: b64(Buffer.from(priv.d!, 'base64url')), publica: b64(Buffer.from(pub.x!, 'base64url')) }
}
export const generarPsk = () => b64(randomBytes(32))
export const esLlaveWg = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(s)

// ---------- IPv4 ----------
export const ipANum = (ip: string): number => ip.split('.').reduce((a, o) => a * 256 + Number(o), 0)
export const numAIp = (n: number): string => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')
const ipValida = (ip: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && ip.split('.').every((o) => Number(o) <= 255)

export function parseIp(texto: unknown, nombre = 'IP'): number {
  const t = String(texto ?? '').trim().replace(/\/32$/, '')
  if (!ipValida(t)) throw new HttpError(400, `${nombre}: usa una IPv4 válida, por ejemplo 10.99.0.2`)
  return ipANum(t)
}
export interface Cidr { ip: string; prefijo: number; red: number; mascara: number; difusion: number }
export function parseCidr(texto: string, nombre = 'Dirección'): Cidr {
  const m = String(texto ?? '').trim().match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/)
  if (!m || !ipValida(m[1]!)) throw new HttpError(400, `${nombre}: usa el formato 10.99.0.1/24`)
  const prefijo = Number(m[2])
  if (prefijo < 8 || prefijo > 30) throw new HttpError(400, `${nombre}: el prefijo debe estar entre /8 y /30`)
  const mascara = prefijo === 0 ? 0 : (0xffffffff << (32 - prefijo)) >>> 0
  const red = (ipANum(m[1]!) & mascara) >>> 0
  return { ip: m[1]!, prefijo, red, mascara, difusion: (red | (~mascara >>> 0)) >>> 0 }
}
export const cidrTexto = (c: Cidr) => `${numAIp(c.red)}/${c.prefijo}`
export const solapan = (a: Cidr, b: Cidr) => a.red <= b.difusion && b.red <= a.difusion

/** Primera IP libre del túnel (salta red, difusión, la del router y las ya usadas). */
export function siguienteIp(c: Cidr, usadas: string[]): string {
  const ocupadas = new Set(usadas.map(ipANum))
  ocupadas.add(ipANum(c.ip))
  for (let n = c.red + 1; n < c.difusion; n++) if (!ocupadas.has(n)) return numAIp(n)
  throw new HttpError(409, 'La red del túnel no tiene IPs libres. Usa un prefijo más amplio.')
}

// ---------- Validación de entrada (mensajes pensados para quien administra la red) ----------
export const validarNombre = (v: unknown, nombre = 'Nombre') => {
  const s = String(v ?? '').trim()
  if (!/^[A-Za-z0-9_-]{1,15}$/.test(s)) throw new HttpError(400, `${nombre}: 1 a 15 caracteres (letras, números, - y _), sin espacios`)
  return s
}
export const validarPuerto = (v: unknown) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new HttpError(400, 'Puerto UDP: un número entre 1 y 65535')
  return n
}
/** Host/IP/dominio público al que se conectarán los clientes. Se rechazan caracteres que rompan el .conf. */
export const validarEndpointHost = (v: unknown) => {
  const s = String(v ?? '').trim()
  if (!/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(s)) throw new HttpError(400, 'Endpoint: IP pública o dominio válido (sin puerto ni espacios)')
  return s
}
export const validarComentario = (v: unknown, max = 60) => String(v ?? '').replace(/[\r\n=]/g, ' ').trim().slice(0, max)

/** Lista "10.0.0.0/24, 192.168.1.0/24" → arreglo validado */
export function parseListaCidr(v: unknown, nombre: string, admitirHost = true): string[] {
  const partes = String(v ?? '').split(/[,\s]+/).filter(Boolean)
  return partes.map((p) => {
    const t = admitirHost && !p.includes('/') ? `${p}/32` : p
    const m = t.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/)
    if (!m || !ipValida(m[1]!) || Number(m[2]) > 32) throw new HttpError(400, `${nombre}: «${p}» no es una red válida (ej. 192.168.10.0/24)`)
    return t
  })
}

// ---------- Archivo del cliente ----------
export interface ConfCliente {
  privada: string; direccion: string; dns?: string
  publicaServidor: string; psk?: string; endpoint: string; puerto: number
  allowedIps: string[]; keepalive: number
}
export function construirConf(c: ConfCliente, titulo: string): string {
  return [
    `# ${titulo} — generado por FibraOLT. Contiene la llave PRIVADA: guárdalo en un lugar seguro.`,
    '[Interface]',
    `PrivateKey = ${c.privada}`,
    `Address = ${c.direccion}/32`,
    ...(c.dns ? [`DNS = ${c.dns}`] : []),
    '',
    '[Peer]',
    `PublicKey = ${c.publicaServidor}`,
    ...(c.psk ? [`PresharedKey = ${c.psk}`] : []),
    `Endpoint = ${c.endpoint.includes(':') ? `[${c.endpoint}]` : c.endpoint}:${c.puerto}`,
    `AllowedIPs = ${c.allowedIps.join(', ')}`,
    `PersistentKeepalive = ${c.keepalive}`,
    '',
  ].join('\n')
}

// ---------- Presentación de estado ----------
/** "1m30s" / "2h5m" / "" de RouterOS → segundos (null si nunca hubo handshake) */
export function duracionASegundos(t: string | undefined): number | null {
  if (!t) return null
  let s = 0, hubo = false
  for (const m of t.matchAll(/(\d+)([wdhms])/g)) { hubo = true; s += Number(m[1]) * ({ w: 604800, d: 86400, h: 3600, m: 60, s: 1 }[m[2] as 'w'] ?? 0) }
  return hubo ? s : null
}
/** Un peer se considera "conectado" si hubo handshake en los últimos 3 minutos (WireGuard renegocia cada ~2 min). */
export const peerConectado = (ultimoHandshake: string | undefined) => { const s = duracionASegundos(ultimoHandshake); return s != null && s <= 180 }
