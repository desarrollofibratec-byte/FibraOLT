import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'
import type { CompraParseada } from '../lib/parseCompraXml.ts'
import { anularAsiento, crearAsiento, r2 } from './contabilidad.ts'

/** Inserta una compra pendiente. Rechaza un folio fiscal duplicado del mismo tenant con el literal 'DUPLICADA'. */
export async function insertarCompra(tenantId: string, c: CompraParseada, xml: string | null) {
  const r = await db.from('compras').insert({ tenant_id: tenantId, ...c, xml_original: xml }).select('*').single()
  if (r.error?.code === '23505') throw new HttpError(409, 'DUPLICADA')
  if (r.error) throw new HttpError(500, r.error.message)
  return r.data
}

/** Registrar = generar el asiento: Debe cuenta destino (+ crédito IVA 1.1.05) / Haber cuentas por pagar 2.1.01. Inmutable después. */
export async function registrarCompra(tenantId: string, id: string, cuentaDestinoId: string) {
  const { data: compra } = await db.from('compras').select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  if (!compra) throw new HttpError(404, 'Compra no encontrada')
  if (compra.estado === 'registrada') throw new HttpError(409, 'La compra ya está registrada')
  const { data: cta } = await db.from('cuentas_contables').select('id, codigo, activa').eq('tenant_id', tenantId).eq('id', cuentaDestinoId).maybeSingle()
  if (!cta || !cta.activa) throw new HttpError(400, 'Cuenta destino inválida')
  const neto = r2(Number(compra.subtotal_neto)), iva = r2(Number(compra.iva_valor)), total = r2(Number(compra.valor_total))
  const asiento = await crearAsiento(tenantId, {
    fecha: String(compra.fecha_emision), concepto: `Compra ${compra.numero ?? compra.folio_fiscal.slice(0, 8)} — ${compra.proveedor_razon_social}`, origen: 'compra', origenId: compra.id,
    lineas: [{ codigo: cta.codigo, debe: neto }, ...(iva > 0 ? [{ codigo: '1.1.05', debe: iva }] : []), { codigo: '2.1.01', haber: total }],
  })
  const up = await db.from('compras').update({ cuenta_destino_id: cta.id, asiento_id: asiento, estado: 'registrada' }).eq('id', id).eq('estado', 'pendiente').select('*').single()
  if (up.error) { await anularAsiento(tenantId, asiento); throw new HttpError(409, 'La compra cambió mientras se registraba') }
  return up.data
}
