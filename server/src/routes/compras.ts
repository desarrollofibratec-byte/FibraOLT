import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asStr } from '../lib/errors.ts'
import { parseCompraXml, type CompraParseada } from '../lib/parseCompraXml.ts'
import { insertarCompra, registrarCompra } from '../services/compras.ts'

export const compras = new Hono<{ Variables: AuthVars }>()
compras.use('*', requireAuth)
compras.use('*', requirePermiso('compras'))
const num = (v: unknown, n: string) => { const x = Number(v); if (!Number.isFinite(x) || x < 0) throw new HttpError(400, `${n} inválido`); return Math.round(x * 100) / 100 }

compras.get('/', async (c) => {
  const { data, error } = await db.from('compras').select('id, folio_fiscal, numero, proveedor_rfc, proveedor_razon_social, fecha_emision, subtotal_neto, iva_valor, valor_total, estado, cuenta_destino_id, cuentas_contables(codigo, nombre)').eq('tenant_id', c.get('tenantId')).order('fecha_emision', { ascending: false }).limit(500)
  if (error) throw new HttpError(500, error.message); return c.json(data)
})

compras.post('/importar-xml', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { xml?: unknown }
  const xml = asStr(b.xml, 'XML', 2_000_000)
  return c.json(await insertarCompra(c.get('tenantId'), parseCompraXml(xml), xml), 201)
})

/** Carga manual: mismos datos que trae todo CFDI timbrado; subtotal + IVA debe coincidir con el total (tolerancia 2 centavos). */
compras.post('/manual', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const folio = asStr(b.folio_fiscal, 'Folio fiscal (UUID)', 36).toLowerCase(); if (!/^[0-9a-f-]{36}$/.test(folio)) throw new HttpError(400, 'Folio fiscal inválido (UUID de 36 caracteres)')
  const rfc = asStr(b.proveedor_rfc, 'RFC', 13).toUpperCase().replace(/\s/g, ''); if (!/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc)) throw new HttpError(400, 'RFC del proveedor inválido')
  const fecha = asStr(b.fecha_emision, 'Fecha de emisión', 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha))) throw new HttpError(400, 'Fecha de emisión inválida')
  const sub = num(b.subtotal_neto, 'Subtotal'), iva = num(b.iva_valor ?? 0, 'IVA'), total = num(b.valor_total, 'Total')
  if (Math.abs(sub + iva - total) > 0.02) throw new HttpError(400, 'Subtotal + IVA no coincide con el total')
  const data: CompraParseada = { folio_fiscal: folio, numero: b.numero ? asStr(b.numero, 'Número', 40) : null, proveedor_rfc: rfc, proveedor_razon_social: asStr(b.proveedor_razon_social, 'Razón social', 250), fecha_emision: fecha, subtotal_neto: sub, iva_valor: iva, valor_total: total }
  return c.json(await insertarCompra(c.get('tenantId'), data, null), 201)
})

compras.patch('/:id', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  return c.json(await registrarCompra(c.get('tenantId'), c.req.param('id'), asStr(b.cuenta_destino_id, 'Cuenta destino', 40)))
})
compras.delete('/:id', async (c) => {
  const t = c.get('tenantId'); const { data } = await db.from('compras').select('estado').eq('tenant_id', t).eq('id', c.req.param('id')).maybeSingle()
  if (!data) throw new HttpError(404, 'Compra no encontrada'); if (data.estado === 'registrada') throw new HttpError(409, 'Una compra registrada no se puede eliminar')
  await db.from('compras').delete().eq('tenant_id', t).eq('id', c.req.param('id')); return c.json({ ok: true })
})
