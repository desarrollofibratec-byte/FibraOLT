// Arrendamientos (NIIF 16 vía PYMES): gasto mensual directo, un asiento consolidado por período.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'
import { anularAsiento, crearAsiento, fechaFinPeriodo, r2, verificarPeriodoAbierto } from './contabilidad.ts'

export async function generarGastoArrendamientoMensual(tenantId: string, anio: number, mes: number) {
  const periodo = await verificarPeriodoAbierto(tenantId, anio, mes)
  const inicioMes = `${anio}-${String(mes).padStart(2, '0')}-01`, fin = fechaFinPeriodo(anio, mes)
  const [arr, hechos] = await Promise.all([
    db.from('arrendamientos').select('id, monto_cuota').eq('tenant_id', tenantId).eq('activo', true).lte('fecha_inicio', fin).or(`fecha_fin.is.null,fecha_fin.gte.${inicioMes}`),
    db.from('arrendamiento_gastos').select('arrendamiento_id').eq('tenant_id', tenantId).eq('periodo_id', periodo.id),
  ])
  if (arr.error) throw new HttpError(500, arr.error.message); if (hechos.error) throw new HttpError(500, hechos.error.message)
  const ya = new Set((hechos.data ?? []).map((x) => x.arrendamiento_id as string))
  const pend = (arr.data ?? []).filter((a) => !ya.has(a.id))
  if (!pend.length) return { arrendamientos: 0, total: 0 }
  const total = r2(pend.reduce((s, a) => s + Number(a.monto_cuota), 0))
  const asiento = await crearAsiento(tenantId, { fecha: fin, concepto: `Arrendamientos ${anio}-${String(mes).padStart(2, '0')}`, origen: 'arrendamiento', lineas: [{ codigo: '5.2.02', debe: total }, { codigo: '2.1.01', haber: total }] })
  const ins = await db.from('arrendamiento_gastos').insert(pend.map((a) => ({ tenant_id: tenantId, arrendamiento_id: a.id, periodo_id: periodo.id, monto: Number(a.monto_cuota), asiento_id: asiento })))
  if (ins.error) { await anularAsiento(tenantId, asiento); throw new HttpError(500, ins.error.message) }
  return { arrendamientos: pend.length, total }
}
