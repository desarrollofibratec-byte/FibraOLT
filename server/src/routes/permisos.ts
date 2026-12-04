import { Hono } from 'hono'
import { requireAuth, permisosDe, type AuthVars } from '../middleware/auth.ts'
import { ETIQUETAS, MODULOS, NIVELES } from '../lib/permisos.ts'

export const permisos = new Hono<{ Variables: AuthVars }>()
permisos.use('*', requireAuth)
permisos.get('/modulos', (c) => c.json({ modulos: MODULOS.map((id) => ({ id, nombre: ETIQUETAS[id] })), niveles: NIVELES }))
permisos.get('/mios', async (c) => {
  const rol = c.get('rol')
  if (rol === 'admin') return c.json({ rol, permisos: Object.fromEntries(MODULOS.map((m) => [m, 'escritura'])) })
  const m = await permisosDe(c.get('tenantId'), c.get('userId'))
  return c.json({ rol, permisos: Object.fromEntries(MODULOS.map((x) => [x, m.get(x) ?? 'ninguno'])) })
})
