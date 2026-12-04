export class HttpError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 422 | 500 | 502, message: string) { super(message) }
}

export function asInt(v: unknown, nombre: string, min = 0, max = 1_000_000_000): number {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${nombre} inválido`)
  return n
}
export function asStr(v: unknown, nombre: string, max = 200): string {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${nombre} es obligatorio`)
  if (v.length > max) throw new HttpError(400, `${nombre} demasiado largo`)
  return v.trim()
}
export function optStr(v: unknown, max = 500): string | null {
  if (v === undefined || v === null || v === '') return null
  if (typeof v !== 'string' || v.length > max) throw new HttpError(400, 'Texto inválido')
  return v.trim()
}
/** Caracteres seguros para interpolar en comandos CLI (evita inyección de comandos) */
export function cliSafe(v: string, nombre: string): string {
  if (!/^[\w .\-\/:+@]+$/.test(v)) throw new HttpError(400, `${nombre} contiene caracteres no permitidos`)
  return v
}
export function serialSafe(v: unknown): string {
  const s = asStr(v, 'Serial', 32).toUpperCase()
  if (!/^[A-Z0-9]{8,20}$/.test(s)) throw new HttpError(400, 'Serial inválido (solo letras y números)')
  return s
}
