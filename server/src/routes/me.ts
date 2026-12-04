import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requireRole, type AuthVars } from '../middleware/auth.ts'
import { HttpError } from '../lib/errors.ts'

export const me = new Hono<{ Variables: AuthVars }>()
me.use('*', requireAuth)

/** Solo id + nombre (para el selector de técnico instalador); no expone el rol ni exige ser admin. */
me.get('/usuarios-basico', async (c) => {
  const { data, error } = await db.from('perfiles').select('id, nombre').eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message); return c.json(data)
})
me.get('/usuarios', requireRole('admin'), async (c) => {
  const { data, error } = await db.from('perfiles').select('id, nombre, email, rol').eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message); return c.json(data)
})
me.patch('/usuarios/:id', requireRole('admin'), async (c) => {
  const t = c.get('tenantId'); const id = c.req.param('id'); const b = (await c.req.json().catch(() => ({}))) as { rol?: unknown }
  const rol = String(b.rol ?? ''); if (!['admin', 'contador', 'operador'].includes(rol)) throw new HttpError(400, 'Rol inválido')
  if (rol !== 'admin') {
    const { count } = await db.from('perfiles').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('rol', 'admin').neq('id', id)
    if (!count) throw new HttpError(409, 'Debe quedar al menos un administrador')
  }
  const { data, error } = await db.from('perfiles').update({ rol }).eq('tenant_id', t).eq('id', id).select('id, nombre, email, rol').maybeSingle()
  if (error) throw new HttpError(500, error.message); if (!data) throw new HttpError(404, 'Usuario no encontrado'); return c.json(data)
})
