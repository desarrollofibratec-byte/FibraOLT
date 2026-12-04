// Emisión interna de facturas (CFDI en borrador hasta conectar el PAC) + su asiento contable.
// Mensualidad: se devenga (acredita 2.1.03, no el ingreso). Cargos puntuales: el ingreso se reconoce completo al facturar.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'
import { anularAsiento, crearAsiento, hoy, r2 } from './contabilidad.ts'

export const IVA = 0.16
export const TIPOS_CARGO = { instalacion: { cuenta: '4.1.02', concepto: 'Instalación' }, servicio_adicional: { cuenta: '4.1.03', concepto: 'Servicio adicional' }, venta_equipo: { cuenta: '4.1.04', concepto: 'Venta de equipo' }, mora: { cuenta: '4.1.05', concepto: 'Mora / reconexión' } } as const
export type TipoCargo = keyof typeof TIPOS_CARGO
export const separarIva = (totalConIva: number) => { const subtotal = r2(totalConIva / (1 + IVA)); return { subtotal, iva: r2(totalConIva - subtotal), total: r2(totalConIva) } }

/** Siguiente serie/folio del emisor; sin configuración de facturación, la factura queda sin folio (no se inventa). */
async function reservarFolio(tenantId: string): Promise<{ serie: string | null; folio: number | null }> {
  const { data: cfg } = await db.from('facturacion_config').select('serie, siguiente_folio').eq('tenant_id', tenantId).maybeSingle()
  if (!cfg) return { serie: null, folio: null }
  const { error } = await db.from('facturacion_config').update({ siguiente_folio: cfg.siguiente_folio + 1 }).eq('tenant_id', tenantId).eq('siguiente_folio', cfg.siguiente_folio)
  if (error) throw new HttpError(409, 'No se pudo reservar el folio, intenta de nuevo')
  return { serie: cfg.serie, folio: cfg.siguiente_folio }
}

async function contratoConPlan(tenantId: string, contratoId: string) {
  const { data, error } = await db.from('contratos').select('id, numero, cliente_id, estado, planes(nombre, precio_mensual)').eq('tenant_id', tenantId).eq('id', contratoId).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Contrato no encontrado')
  return data as unknown as { id: string; numero: string; cliente_id: string; estado: string; planes: { nombre: string; precio_mensual: number } | null }
}

interface NuevaFactura { contratoId: string; clienteId: string; tipo: 'mensualidad' | 'cargo_adicional' | 'venta'; periodo: string | null; concepto: string; totales: { subtotal: number; iva: number; total: number }; items: { descripcion: string; cantidad: number; precio_unitario: number; inventario_item_id?: string | null }[]; lineasAsiento: (f: { subtotal: number; iva: number; total: number }) => { codigo: string; debe?: number; haber?: number }[] }

export async function emitirFacturaConAsiento(tenantId: string, n: NuevaFactura) {
  const { serie, folio } = await reservarFolio(tenantId)
  const ins = await db.from('facturas').insert({ tenant_id: tenantId, cliente_id: n.clienteId, contrato_id: n.contratoId, serie, folio, periodo: n.periodo, concepto: n.concepto, ...n.totales, tipo: n.tipo, estado: 'borrador', fecha_vencimiento: hoy() }).select('*').single()
  if (ins.error) throw new HttpError(ins.error.code === '23505' ? 409 : 500, ins.error.code === '23505' ? 'Ya existe una factura para ese contrato y período' : ins.error.message)
  const f = ins.data
  try {
    if (n.items.length) { const it = await db.from('factura_items').insert(n.items.map((i) => ({ ...i, factura_id: f.id, tenant_id: tenantId }))); if (it.error) throw new HttpError(500, it.error.message) }
    const asiento = await crearAsiento(tenantId, { fecha: hoy(), concepto: `${n.concepto} — factura ${serie ?? ''}${folio ?? f.id.slice(0, 8)}`, origen: 'factura', origenId: f.id, lineas: n.lineasAsiento(n.totales) })
    await db.from('facturas').update({ asiento_id: asiento }).eq('id', f.id)
    return { ...f, asiento_id: asiento }
  } catch (e) {
    await db.from('facturas').delete().eq('id', f.id) // si falla el asiento no queda factura huérfana
    throw e
  }
}

/** Mensualidad del plan: acredita el pasivo del contrato (2.1.03); el ingreso se reconoce al cerrar el período. */
export async function generarFacturaMensualidad(tenantId: string, contratoId: string, periodo: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) throw new HttpError(400, 'Período inválido (AAAA-MM)')
  const k = await contratoConPlan(tenantId, contratoId)
  if (k.estado !== 'activo') throw new HttpError(409, 'El contrato no está activo')
  if (!k.planes) throw new HttpError(422, 'El contrato no tiene plan asignado')
  const totales = separarIva(Number(k.planes.precio_mensual))
  return emitirFacturaConAsiento(tenantId, {
    contratoId: k.id, clienteId: k.cliente_id, tipo: 'mensualidad', periodo, concepto: `Internet ${k.planes.nombre} ${periodo}`, totales,
    items: [{ descripcion: `Servicio de internet ${k.planes.nombre} — ${periodo}`, cantidad: 1, precio_unitario: totales.subtotal }],
    lineasAsiento: (t) => [{ codigo: '1.1.02', debe: t.total }, { codigo: '2.1.03', haber: t.subtotal }, { codigo: '2.1.02', haber: t.iva }],
  })
}

/** Cargo puntual (instalación, equipo suelto, servicio, mora): ingreso reconocido completo al facturar. */
export async function generarCargoAdicional(tenantId: string, p: { contratoId: string; tipo: TipoCargo; montoTotal: number; inventarioItemId?: string | null }) {
  const def = TIPOS_CARGO[p.tipo]; if (!def) throw new HttpError(400, 'Tipo de cargo inválido')
  if (!(p.montoTotal > 0)) throw new HttpError(400, 'El monto debe ser mayor que cero')
  const k = await contratoConPlan(tenantId, p.contratoId)
  let costo = 0
  if (p.tipo === 'venta_equipo' && p.inventarioItemId) {
    const { data: it } = await db.from('inventario_items').select('id, nombre, cantidad, costo_unitario, estado').eq('tenant_id', tenantId).eq('id', p.inventarioItemId).maybeSingle()
    if (!it) throw new HttpError(404, 'Ítem de inventario no encontrado')
    if (it.estado === 'vendido' || it.estado === 'baja') throw new HttpError(409, 'El ítem ya no está disponible')
    costo = it.costo_unitario === null ? 0 : r2(Number(it.costo_unitario)) // sin costo cargado no se inventa un costo de venta
  }
  const totales = separarIva(p.montoTotal)
  const f = await emitirFacturaConAsiento(tenantId, {
    contratoId: k.id, clienteId: k.cliente_id, tipo: 'cargo_adicional', periodo: hoy().slice(0, 7), concepto: `${def.concepto} — contrato ${k.numero}`, totales,
    items: [{ descripcion: def.concepto, cantidad: 1, precio_unitario: totales.subtotal, inventario_item_id: p.inventarioItemId ?? null }],
    lineasAsiento: (t) => [{ codigo: '1.1.02', debe: t.total }, { codigo: def.cuenta, haber: t.subtotal }, { codigo: '2.1.02', haber: t.iva },
      ...(costo > 0 ? [{ codigo: '5.1.03', debe: costo }, { codigo: '1.1.06', haber: costo }] : [])],
  })
  if (p.tipo === 'venta_equipo' && p.inventarioItemId) await db.from('inventario_items').update({ estado: 'vendido', updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', p.inventarioItemId)
  return f
}

/** Cobro de una factura: Debe caja y bancos / Haber cuentas por cobrar. */
export async function registrarCobro(tenantId: string, facturaId: string) {
  const { data: f } = await db.from('facturas').select('id, total, estado, pagada_at, castigada_at').eq('tenant_id', tenantId).eq('id', facturaId).maybeSingle()
  if (!f) throw new HttpError(404, 'Factura no encontrada')
  if (f.estado === 'cancelada') throw new HttpError(409, 'La factura está cancelada')
  if (f.pagada_at) throw new HttpError(409, 'La factura ya está pagada')
  if (f.castigada_at) throw new HttpError(409, 'La factura fue castigada como incobrable')
  const total = Number(f.total)
  const a = await crearAsiento(tenantId, { fecha: hoy(), concepto: 'Cobro de factura', origen: 'cobro', origenId: f.id, lineas: [{ codigo: '1.1.01', debe: total }, { codigo: '1.1.02', haber: total }] })
  const up = await db.from('facturas').update({ pagada_at: new Date().toISOString() }).eq('id', f.id)
  if (up.error) { await anularAsiento(tenantId, a); throw new HttpError(500, up.error.message) }
  return { ok: true, monto: total }
}
