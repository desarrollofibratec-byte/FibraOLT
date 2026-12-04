import { Hono } from 'hono'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asStr } from '../lib/errors.ts'
import { generarVenta } from '../services/ventas.ts'

export const ventas = new Hono<{ Variables: AuthVars }>()
ventas.use('*', requireAuth)
ventas.use('*', requirePermiso('ventas'))

ventas.post('/', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { contrato_id?: unknown; lineas?: unknown }
  if (!Array.isArray(b.lineas)) throw new HttpError(400, 'lineas debe ser una lista')
  const lineas = (b.lineas as Record<string, unknown>[]).map((l) => ({ inventarioItemId: asStr(l.inventario_item_id, 'Producto', 40), cantidad: Number(l.cantidad), precioUnitarioConIva: Number(l.precio_unitario_con_iva) }))
  return c.json(await generarVenta(c.get('tenantId'), { contratoId: asStr(b.contrato_id, 'Contrato', 40), lineas }), 201)
})
