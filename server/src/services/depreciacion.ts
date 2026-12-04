// Depreciación NIC 16: línea recta, sin valor residual. Un ítem sin costo, sin fecha de inicio o sin política NO se deprecia.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'
import { anularAsiento, crearAsiento, fechaFinPeriodo, r2, verificarPeriodoAbierto } from './contabilidad.ts'

export async function generarDepreciacionMensual(tenantId: string, anio: number, mes: number) {
  const periodo = await verificarPeriodoAbierto(tenantId, anio, mes)
  const fin = fechaFinPeriodo(anio, mes)
  const [items, pol, hechas] = await Promise.all([
    db.from('inventario_items').select('id, nombre, categoria, cantidad, costo_unitario, fecha_inicio_depreciacion').eq('tenant_id', tenantId).not('costo_unitario', 'is', null).not('fecha_inicio_depreciacion', 'is', null).lte('fecha_inicio_depreciacion', fin).neq('estado', 'baja').neq('estado', 'vendido'),
    db.from('politicas_depreciacion').select('categoria, vida_util_meses').eq('tenant_id', tenantId),
    db.from('inventario_item_depreciaciones').select('item_id').eq('tenant_id', tenantId).eq('periodo_id', periodo.id),
  ])
  for (const r of [items, pol, hechas]) if (r.error) throw new HttpError(500, r.error.message)
  const vida = new Map((pol.data ?? []).map((p) => [p.categoria as string, p.vida_util_meses as number]))
  const ya = new Set((hechas.data ?? []).map((x) => x.item_id as string))
  const filas: { item_id: string; monto: number }[] = []
  for (const it of items.data ?? []) {
    const meses = vida.get(it.categoria); if (!meses || ya.has(it.id)) continue
    const inicio = String(it.fecha_inicio_depreciacion)
    const transcurridos = (anio - Number(inicio.slice(0, 4))) * 12 + (mes - Number(inicio.slice(5, 7)))
    if (transcurridos >= meses) continue // totalmente depreciado
    const costo = Number(it.costo_unitario) * it.cantidad
    const monto = r2(costo / meses); if (monto > 0) filas.push({ item_id: it.id, monto })
  }
  if (!filas.length) return { periodo: `${anio}-${String(mes).padStart(2, '0')}`, items: 0, total: 0 }
  const total = r2(filas.reduce((s, f) => s + f.monto, 0))
  const asiento = await crearAsiento(tenantId, { fecha: fin, concepto: `Depreciación ${anio}-${String(mes).padStart(2, '0')} (${filas.length} ítems)`, origen: 'depreciacion', lineas: [{ codigo: '5.2.01', debe: total }, { codigo: '1.2.02', haber: total }] })
  const ins = await db.from('inventario_item_depreciaciones').insert(filas.map((f) => ({ tenant_id: tenantId, item_id: f.item_id, periodo_id: periodo.id, monto: f.monto, asiento_id: asiento })))
  if (ins.error) { await anularAsiento(tenantId, asiento); throw new HttpError(500, ins.error.message) }
  return { periodo: `${anio}-${String(mes).padStart(2, '0')}`, items: filas.length, total }
}
