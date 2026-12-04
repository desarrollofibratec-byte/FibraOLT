import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, requireRole, type AuthVars } from '../middleware/auth.ts'
import { generarCargoAdicional, generarFacturaMensualidad, registrarCobro, TIPOS_CARGO, type TipoCargo } from '../services/facturacionContable.ts'
import { castigarFactura } from '../services/deterioroCartera.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { FORMAS_PAGO, REGIMENES_FISCALES, USOS_CFDI, validarRegimen } from '../lib/cfdi.ts'
import { paisDe, validarCodigoPostal } from '../lib/paises.ts'

export const facturacion = new Hono<{ Variables: AuthVars }>()
facturacion.use('*', requireAuth)
facturacion.use('*', requirePermiso('facturacion'))

const RFC_RE = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/
const ESTADOS = ['borrador', 'timbrada', 'cancelada']

facturacion.get('/catalogos', (c) => c.json({ regimenes: REGIMENES_FISCALES, usos: USOS_CFDI, formas_pago: FORMAS_PAGO }))

facturacion.get('/config', async (c) => {
  const { data, error } = await db.from('facturacion_config').select('*').eq('tenant_id', c.get('tenantId')).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  return c.json(data ?? { rfc_emisor: null, razon_social: null, regimen_fiscal: null, cp_expedicion: null, serie: 'A', siguiente_folio: 1, pac: null, ambiente: 'pruebas' })
})

facturacion.put('/config', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const rfc = asStr(b.rfc_emisor, 'RFC del emisor', 13).replace(/\s+/g, '').toUpperCase()
  if (!RFC_RE.test(rfc)) throw new HttpError(400, 'RFC del emisor inválido')
  const serie = asStr(b.serie ?? 'A', 'Serie', 10).toUpperCase()
  if (!/^[A-Z0-9]+$/.test(serie)) throw new HttpError(400, 'Serie inválida (solo letras y números)')
  const ambiente = String(b.ambiente ?? 'pruebas')
  if (!['pruebas', 'produccion'].includes(ambiente)) throw new HttpError(400, 'Ambiente inválido')
  const fila = {
    tenant_id: c.get('tenantId'),
    rfc_emisor: rfc,
    razon_social: asStr(b.razon_social, 'Razón social', 250),
    regimen_fiscal: validarRegimen(asStr(b.regimen_fiscal, 'Régimen fiscal', 5)),
    cp_expedicion: validarCodigoPostal(paisDe('MX'), asStr(b.cp_expedicion, 'Código postal de expedición', 5)),
    serie,
    siguiente_folio: b.siguiente_folio === undefined || b.siguiente_folio === '' ? 1 : asInt(b.siguiente_folio, 'Folio inicial', 1),
    pac: optStr(b.pac, 60),
    ambiente,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await db.from('facturacion_config').upsert(fila, { onConflict: 'tenant_id' }).select('*').single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

/** Cuántos clientes piden factura y cuántos tienen sus datos fiscales completos. */
facturacion.get('/resumen', async (c) => {
  const t = c.get('tenantId')
  const [cfg, cli, fac] = await Promise.all([
    db.from('facturacion_config').select('rfc_emisor, razon_social, regimen_fiscal, cp_expedicion, pac').eq('tenant_id', t).maybeSingle(),
    db.from('clientes').select('id, nombre_completo, documento, tipo_documento, razon_social, regimen_fiscal, uso_cfdi, cp_fiscal').eq('tenant_id', t).eq('requiere_factura', true).limit(5000),
    db.from('facturas').select('estado').eq('tenant_id', t).limit(10000),
  ])
  for (const r of [cfg, cli, fac]) if (r.error) throw new HttpError(500, r.error.message)
  const emisor = cfg.data
  const incompletos = (cli.data ?? []).filter((x) => !(x.tipo_documento === 'RFC' && x.documento && x.razon_social && x.regimen_fiscal && x.uso_cfdi && x.cp_fiscal))
  const porEstado = Object.fromEntries(ESTADOS.map((e) => [e, (fac.data ?? []).filter((f) => f.estado === e).length]))
  return c.json({
    emisor_configurado: !!(emisor?.rfc_emisor && emisor.razon_social && emisor.regimen_fiscal && emisor.cp_expedicion),
    pac_conectado: !!emisor?.pac,
    clientes_con_factura: (cli.data ?? []).length,
    clientes_incompletos: incompletos.map((x) => ({ id: x.id, nombre_completo: x.nombre_completo })),
    facturas: porEstado,
  })
})

facturacion.get('/', async (c) => {
  const estado = c.req.query('estado')
  let q = db.from('facturas').select('id, serie, folio, periodo, concepto, tipo, subtotal, iva, total, moneda, estado, uuid_cfdi, pagada_at, castigada_at, created_at, cliente_id, clientes(nombre_completo, documento)')
    .eq('tenant_id', c.get('tenantId')).order('created_at', { ascending: false }).limit(200)
  if (estado) {
    if (!ESTADOS.includes(estado)) throw new HttpError(400, 'Estado inválido')
    q = q.eq('estado', estado)
  }
  const { data, error } = await q
  if (error) throw new HttpError(500, error.message)
  return c.json(data ?? [])
})

const uuid = (v: unknown, n: string) => { const s = asStr(v, n, 40); if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, `${n} inválido`); return s }
const cuerpo = async (c: { req: { json: () => Promise<unknown> } }) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>

/** Genera la mensualidad de un contrato (borrador CFDI + asiento de devengo). */
facturacion.post('/generar', async (c) => {
  const b = await cuerpo(c)
  const periodo = b.periodo ? asStr(b.periodo, 'Período', 7) : new Date().toISOString().slice(0, 7)
  return c.json(await generarFacturaMensualidad(c.get('tenantId'), uuid(b.contrato_id, 'Contrato'), periodo), 201)
})
facturacion.post('/cargo-adicional', async (c) => {
  const b = await cuerpo(c); const tipo = String(b.tipo ?? '')
  if (!(tipo in TIPOS_CARGO)) throw new HttpError(400, 'Tipo de cargo inválido')
  const monto = Number(b.monto_total)
  return c.json(await generarCargoAdicional(c.get('tenantId'), { contratoId: uuid(b.contrato_id, 'Contrato'), tipo: tipo as TipoCargo, montoTotal: monto, inventarioItemId: b.inventario_item_id ? uuid(b.inventario_item_id, 'Ítem') : null }), 201)
})
facturacion.post('/:id/cobrar', async (c) => c.json(await registrarCobro(c.get('tenantId'), uuid(c.req.param('id'), 'Factura'))))
facturacion.post('/:id/castigar', requireRole('contador', 'admin'), async (c) => c.json(await castigarFactura(c.get('tenantId'), uuid(c.req.param('id'), 'Factura'))))
