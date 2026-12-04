import type { MiddlewareHandler } from 'hono'
import { supabaseAdmin } from '../lib/supabase.ts'
import { env } from '../env.ts'
import { rango, type Modulo, type Nivel } from '../lib/permisos.ts'

export type AuthVars = { userId: string; tenantId: string; rol: string }

/** Nivel de aseguramiento del JWT (claim «aal»). El token ya fue validado por Supabase: aquí solo se lee su contenido. */
export function aalDelToken(token: string): string {
  try { return (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as { aal?: string }).aal ?? 'aal1' } catch { return 'aal1' }
}

// Valida el JWT de Supabase y resuelve el tenant del usuario (aislamiento multi-tenant).
export const requireAuth: MiddlewareHandler<{ Variables: AuthVars }> = async (c, next) => {
  const header = c.req.header('Authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token) return c.json({ error: 'No autenticado' }, 401)

  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data.user) return c.json({ error: 'Sesión inválida o expirada' }, 401)

  // Verificación en dos pasos: si el usuario tiene un factor TOTP verificado, la sesión debe haber pasado el segundo paso (aal2).
  // Sin esto, quien conozca la contraseña podría saltarse la pantalla de código llamando al API directamente con su token.
  const conMfa = (data.user.factors ?? []).some((f) => f.status === 'verified')
  if (conMfa && aalDelToken(token) !== 'aal2') return c.json({ error: 'Se requiere la verificación en dos pasos', codigo: 'mfa_requerido' }, 401)

  const { data: perfil } = await supabaseAdmin
    .from('perfiles')
    .select('tenant_id, rol')
    .eq('id', data.user.id)
    .maybeSingle()

  c.set('userId', data.user.id)
  c.set('tenantId', perfil?.tenant_id ?? env.defaultTenantId)
  c.set('rol', perfil?.rol ?? 'admin')
  await next()
}

/** Restringe una ruta a ciertos roles contables/administrativos (el rol «admin» siempre pasa). */
export const requireRole = (...roles: string[]): MiddlewareHandler<{ Variables: AuthVars }> => async (c, next) => {
  const rol = c.get('rol')
  if (rol !== 'admin' && !roles.includes(rol)) return c.json({ error: 'No tienes el rol necesario para esta acción' }, 403)
  await next()
}

// ---------- Permisos por módulo ----------
const cachePermisos = new Map<string, { t: number; m: Map<string, Nivel> }>()
const TTL_MS = 15_000
export const invalidarPermisos = (usuarioId?: string) => { if (usuarioId) cachePermisos.delete(usuarioId); else cachePermisos.clear() }

export async function permisosDe(tenantId: string, usuarioId: string): Promise<Map<string, Nivel>> {
  const hit = cachePermisos.get(usuarioId)
  if (hit && Date.now() - hit.t < TTL_MS) return hit.m
  const { data } = await supabaseAdmin.from('permisos_usuario').select('modulo, nivel').eq('tenant_id', tenantId).eq('usuario_id', usuarioId)
  const m = new Map((data ?? []).map((x) => [x.modulo as string, x.nivel as Nivel]))
  cachePermisos.set(usuarioId, { t: Date.now(), m })
  return m
}

/** GET/HEAD exigen lectura; el resto, escritura. Se aplica UNA vez por archivo de rutas. El rol admin siempre pasa. */
export const requirePermiso = (modulo: Modulo): MiddlewareHandler<{ Variables: AuthVars }> => async (c, next) => {
  if (c.get('rol') === 'admin') return next()
  const nivel = (await permisosDe(c.get('tenantId'), c.get('userId'))).get(modulo) ?? 'ninguno'
  const minimo: Nivel = c.req.method === 'GET' || c.req.method === 'HEAD' ? 'lectura' : 'escritura'
  if (rango(nivel) < rango(minimo)) return c.json({ error: `Sin permiso de ${minimo === 'lectura' ? 'lectura' : 'escritura'} en «${modulo}»` }, 403)
  await next()
}
