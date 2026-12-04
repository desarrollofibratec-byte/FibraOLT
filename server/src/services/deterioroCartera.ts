// Deterioro de cartera (NIIF 9 simplificada): provisión por matriz de antigüedad. Se postea solo el DELTA contra el saldo de la
// cuenta de provisión, por lo que una segunda corrida en el mismo período es naturalmente idempotente.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'
import { crearAsiento, fechaFinPeriodo, hoy, r2, saldoCuenta, verificarPeriodoAbierto } from './contabilidad.ts'

const dias = (a: string, b: string) => Math.floor((Date.parse(b) - Date.parse(a)) / 86_400_000)

export async function generarProvisionDeterioro(tenantId: string, anio: number, mes: number) {
  await verificarPeriodoAbierto(tenantId, anio, mes)
  const corte = fechaFinPeriodo(anio, mes)
  const [pol, facs] = await Promise.all([
    db.from('politicas_deterioro_cartera').select('dias_desde, dias_hasta, porcentaje').eq('tenant_id', tenantId).order('dias_desde'),
    db.from('facturas').select('total, fecha_vencimiento').eq('tenant_id', tenantId).neq('estado', 'cancelada').is('pagada_at', null).is('castigada_at', null).not('fecha_vencimiento', 'is', null).lt('fecha_vencimiento', corte),
  ])
  if (pol.error) throw new HttpError(500, pol.error.message); if (facs.error) throw new HttpError(500, facs.error.message)
  if (!(pol.data ?? []).length) return { requerida: 0, saldo_actual: 0, ajuste: 0, nota: 'Sin matriz de deterioro cargada: no se genera movimiento' }
  let requerida = 0
  for (const f of facs.data ?? []) {
    const d = dias(String(f.fecha_vencimiento), corte)
    const tramo = (pol.data ?? []).find((p) => d >= p.dias_desde && (p.dias_hasta === null || d <= p.dias_hasta))
    if (tramo) requerida += Number(f.total) * (Number(tramo.porcentaje) / 100)
  }
  requerida = r2(requerida)
  const actual = await saldoCuenta(tenantId, '1.1.03'); const delta = r2(requerida - actual)
  if (delta === 0) return { requerida, saldo_actual: actual, ajuste: 0 }
  const lineas = delta > 0 ? [{ codigo: '5.2.03', debe: delta }, { codigo: '1.1.03', haber: delta }] : [{ codigo: '1.1.03', debe: -delta }, { codigo: '5.2.03', haber: -delta }]
  await crearAsiento(tenantId, { fecha: corte, concepto: `Provisión de cartera ${anio}-${String(mes).padStart(2, '0')}`, origen: 'provision', lineas })
  return { requerida, saldo_actual: actual, ajuste: delta }
}

/** Baja definitiva de una factura incobrable: Debe provisión / Haber cuentas por cobrar. */
export async function castigarFactura(tenantId: string, facturaId: string) {
  const { data: f, error } = await db.from('facturas').select('id, total, estado, pagada_at, castigada_at').eq('tenant_id', tenantId).eq('id', facturaId).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!f) throw new HttpError(404, 'Factura no encontrada')
  if (f.estado === 'cancelada') throw new HttpError(409, 'La factura está cancelada')
  if (f.pagada_at) throw new HttpError(409, 'La factura ya está pagada')
  if (f.castigada_at) throw new HttpError(409, 'La factura ya fue castigada')
  const total = Number(f.total)
  await crearAsiento(tenantId, { fecha: hoy(), concepto: 'Castigo de cartera incobrable', origen: 'castigo', origenId: f.id, lineas: [{ codigo: '1.1.03', debe: total }, { codigo: '1.1.02', haber: total }] })
  await db.from('facturas').update({ castigada_at: new Date().toISOString() }).eq('id', f.id)
  return { ok: true, monto: total }
}
