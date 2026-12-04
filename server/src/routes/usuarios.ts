// Usuarios y privilegios (solo admin). Crea usuarios reales con contraseña temporal puesta por el admin.
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requireRole, invalidarPermisos, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asStr } from '../lib/errors.ts'
import { MODULOS, NIVELES, PERMISOS_OPERADOR, type Nivel } from '../lib/permisos.ts'

export const usuarios = new Hono<{ Variables: AuthVars }>()
usuarios.use('*', requireAuth)
usuarios.use('*', requireRole('admin'))
const ROLES = ['admin', 'contador', 'operador']

function matriz(v: unknown): Record<string, Nivel> {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>; const r: Record<string, Nivel> = {}
  for (const m of MODULOS) { const n = String(o[m] ?? 'ninguno'); if (!NIVELES.includes(n as Nivel)) throw new HttpError(400, `Nivel inválido para ${m}`); r[m] = n as Nivel }
  return r
}
async function guardarMatriz(t: string, id: string, m: Record<string, Nivel>) {
  const { error } = await db.from('permisos_usuario').upsert(MODULOS.map((mod) => ({ tenant_id: t, usuario_id: id, modulo: mod, nivel: m[mod] })), { onConflict: 'tenant_id,usuario_id,modulo' })
  if (error) throw new HttpError(500, error.message); invalidarPermisos(id)
}

usuarios.get('/', async (c) => {
  const t = c.get('tenantId')
  const [p, pm] = await Promise.all([db.from('perfiles').select('id, nombre, email, rol, created_at').eq('tenant_id', t).order('created_at'), db.from('permisos_usuario').select('usuario_id, modulo, nivel').eq('tenant_id', t)])
  if (p.error) throw new HttpError(500, p.error.message); if (pm.error) throw new HttpError(500, pm.error.message)
  return c.json((p.data ?? []).map((u) => ({ ...u, permisos: Object.fromEntries(MODULOS.map((m) => [m, (pm.data ?? []).find((x) => x.usuario_id === u.id && x.modulo === m)?.nivel ?? 'ninguno'])) })))
})

usuarios.post('/', async (c) => {
  const t = c.get('tenantId'); const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const email = asStr(b.email, 'Correo', 200).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Correo inválido')
  const password = asStr(b.password, 'Contraseña temporal', 100); if (password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres')
  const rol = String(b.rol ?? 'operador'); if (!ROLES.includes(rol)) throw new HttpError(400, 'Rol inválido')
  const nombre = asStr(b.nombre, 'Nombre', 120)
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { nombre } })
  if (error || !data.user) throw new HttpError(/already|registered/i.test(error?.message ?? '') ? 409 : 400, error?.message ?? 'No se pudo crear el usuario')
  const up = await db.from('perfiles').upsert({ id: data.user.id, tenant_id: t, nombre, email, rol }, { onConflict: 'id' })
  if (up.error) { await db.auth.admin.deleteUser(data.user.id); throw new HttpError(500, up.error.message) }
  const m = b.permisos !== undefined ? matriz(b.permisos) : Object.fromEntries(MODULOS.map((x) => [x, rol === 'operador' && PERMISOS_OPERADOR.includes(x) ? 'escritura' : 'ninguno'])) as Record<string, Nivel>
  await guardarMatriz(t, data.user.id, m)
  return c.json({ id: data.user.id, email, nombre, rol, permisos: m }, 201)
})

usuarios.patch('/:id/permisos', async (c) => {
  const t = c.get('tenantId'); const id = c.req.param('id')
  const { data } = await db.from('perfiles').select('id').eq('tenant_id', t).eq('id', id).maybeSingle(); if (!data) throw new HttpError(404, 'Usuario no encontrado')
  const b = (await c.req.json().catch(() => ({}))) as { permisos?: unknown }
  const m = matriz(b.permisos); await guardarMatriz(t, id, m); return c.json({ ok: true, permisos: m })
})
