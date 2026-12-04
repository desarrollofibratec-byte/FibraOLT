// Servidores TR-069 (GenieACS). El de GENIEACS_NBI es el "principal" (id null); los demás viven en acs_servidores.
import { supabaseAdmin as db } from './supabase.ts'
import { env } from '../env.ts'
import { HttpError } from './errors.ts'
import { conAcs, type Acs } from './genieacs.ts'

export interface Servidor { id: string | null; nombre: string; url: string; usuario: string | null; password: string | null; activo: boolean }

export const principal = (): Servidor => ({ id: null, nombre: 'Principal (GENIEACS_NBI)', url: env.genieacsNbi, usuario: null, password: null, activo: true })
const aAcs = (s: Servidor): Acs => ({ url: s.url, usuario: s.usuario, password: s.password })

/** URL de NBI válida: http(s), sin credenciales embebidas. */
export function validarUrlNbi(v: unknown): string {
  let u: URL
  try { u = new URL(String(v ?? '').trim()) } catch { throw new HttpError(400, 'URL de NBI inválida (ej. http://acs.midominio.com:7557)') }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HttpError(400, 'La URL debe ser http o https')
  if (u.username || u.password) throw new HttpError(400, 'Pon el usuario y la contraseña en sus campos, no dentro de la URL')
  return u.origin + u.pathname.replace(/\/+$/, '')
}

export async function listarServidores(t: string, soloActivos = false): Promise<Servidor[]> {
  const q = db.from('acs_servidores').select('id, nombre, nbi_url, usuario, password, activo').eq('tenant_id', t).order('nombre')
  const { data, error } = await (soloActivos ? q.eq('activo', true) : q)
  if (error) throw new HttpError(500, error.message)
  return [principal(), ...(data ?? []).map((x) => ({ id: x.id as string, nombre: x.nombre as string, url: x.nbi_url as string, usuario: x.usuario as string | null, password: x.password as string | null, activo: x.activo as boolean }))]
}

/** Servidor por id (null = principal). Sin tenant (jobs) solo se usa con ids que ya salieron de la base. */
export async function servidorPorId(acsId: string | null, t?: string): Promise<Servidor> {
  if (!acsId) return principal()
  let q = db.from('acs_servidores').select('id, nombre, nbi_url, usuario, password, activo').eq('id', acsId)
  if (t) q = q.eq('tenant_id', t)
  const { data } = await q.maybeSingle()
  if (!data) throw new HttpError(404, 'Servidor TR-069 no encontrado')
  return { id: data.id, nombre: data.nombre, url: data.nbi_url, usuario: data.usuario, password: data.password, activo: data.activo }
}

/** Ejecuta `fn` contra el servidor ACS del dispositivo (o el indicado). */
export async function enServidor<T>(acsId: string | null, fn: () => Promise<T>, t?: string): Promise<T> {
  return conAcs(aAcs(await servidorPorId(acsId, t)), fn)
}
export const enSrv = <T>(s: Servidor, fn: () => Promise<T>) => conAcs(aAcs(s), fn)
