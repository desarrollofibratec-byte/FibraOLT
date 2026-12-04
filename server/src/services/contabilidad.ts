// Motor contable (Fase 15): asientos de doble partida, períodos y balances.
// Principio transversal: nunca se inventa un dato — si falta una cuenta/costo/fecha, la operación se rechaza o no ocurre.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const hoy = () => new Date().toISOString().slice(0, 10)
export const ultimoDiaMes = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate()
export const fechaFinPeriodo = (anio: number, mes: number) => `${anio}-${String(mes).padStart(2, '0')}-${String(ultimoDiaMes(anio, mes)).padStart(2, '0')}`

export interface Linea { codigo: string; debe?: number; haber?: number; detalle?: string }

/** Resuelve códigos a IDs reales; lanza si falta alguno (nunca asume un ID). */
export async function resolverCuentas(tenantId: string, codigos: string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(codigos)]
  let { data, error } = await db.from('cuentas_contables').select('id, codigo').eq('tenant_id', tenantId).in('codigo', unicos)
  if (error) throw new HttpError(500, error.message)
  if ((data ?? []).length < unicos.length) {
    await db.rpc('sembrar_plan_cuentas', { p_tenant: tenantId }) // tenant creado antes de la migración
    ;({ data, error } = await db.from('cuentas_contables').select('id, codigo').eq('tenant_id', tenantId).in('codigo', unicos))
    if (error) throw new HttpError(500, error.message)
  }
  const m = new Map((data ?? []).map((x) => [x.codigo as string, x.id as string]))
  const faltan = unicos.filter((c) => !m.has(c))
  if (faltan.length) throw new HttpError(422, `Faltan cuentas contables en el plan de cuentas: ${faltan.join(', ')}`)
  return m
}

/** Los períodos nacen perezosamente, la primera vez que algo los necesita. */
export async function obtenerOCrearPeriodo(tenantId: string, anio: number, mes: number) {
  const sel = () => db.from('periodos_contables').select('id, anio, mes, estado').eq('tenant_id', tenantId).eq('anio', anio).eq('mes', mes).maybeSingle()
  const a = await sel(); if (a.error) throw new HttpError(500, a.error.message)
  if (a.data) return a.data
  const ins = await db.from('periodos_contables').insert({ tenant_id: tenantId, anio, mes }).select('id, anio, mes, estado').single()
  if (ins.error) { const b = await sel(); if (b.data) return b.data; throw new HttpError(500, ins.error.message) } // carrera con otra petición
  return ins.data
}
export async function verificarPeriodoAbierto(tenantId: string, anio: number, mes: number) {
  const p = await obtenerOCrearPeriodo(tenantId, anio, mes)
  if (p.estado !== 'abierto') throw new HttpError(409, `El período ${anio}-${String(mes).padStart(2, '0')} está cerrado`)
  return p
}
const partes = (fecha: string) => { const [a, m] = fecha.split('-').map(Number); return { anio: a!, mes: m! } }

/** Crea un asiento (cabecera + líneas en UN insert). El trigger de la base rechaza cualquier descuadre. */
export async function crearAsiento(tenantId: string, a: { fecha: string; concepto: string; origen: string; origenId?: string | null; lineas: Linea[] }): Promise<string> {
  const lineas = a.lineas.map((l) => ({ ...l, debe: r2(l.debe ?? 0), haber: r2(l.haber ?? 0) })).filter((l) => l.debe > 0 || l.haber > 0)
  if (lineas.length < 2) throw new HttpError(422, 'Un asiento necesita al menos dos líneas con importe')
  const td = r2(lineas.reduce((s, l) => s + l.debe, 0)); const th = r2(lineas.reduce((s, l) => s + l.haber, 0))
  if (td !== th) throw new HttpError(422, `Asiento descuadrado: debe ${td} ≠ haber ${th}`)
  const { anio, mes } = partes(a.fecha)
  const periodo = await verificarPeriodoAbierto(tenantId, anio, mes)
  const cuentas = await resolverCuentas(tenantId, lineas.map((l) => l.codigo))
  const cab = await db.from('asientos_contables').insert({ tenant_id: tenantId, periodo_id: periodo.id, fecha: a.fecha, concepto: a.concepto.slice(0, 250), origen: a.origen, origen_id: a.origenId ?? null }).select('id').single()
  if (cab.error) throw new HttpError(500, cab.error.message)
  const det = await db.from('asiento_detalles').insert(lineas.map((l) => ({ asiento_id: cab.data.id, tenant_id: tenantId, cuenta_id: cuentas.get(l.codigo)!, debe: l.debe, haber: l.haber, detalle: l.detalle ?? null })))
  if (det.error) { await db.from('asientos_contables').delete().eq('id', cab.data.id); throw new HttpError(422, det.error.message) }
  return cab.data.id as string
}

export async function anularAsiento(tenantId: string, asientoId: string) {
  await db.from('asientos_contables').delete().eq('tenant_id', tenantId).eq('id', asientoId)
}

interface FilaBalance { codigo: string; nombre: string; tipo: string; naturaleza: string; debe: number; haber: number; saldo: number }

/** Suma debe/haber por cuenta. `hasta` (YYYY-MM-DD) acota por fecha de asiento; `desde` también opcional. */
export async function balanceDeComprobacion(tenantId: string, opts: { desde?: string; hasta?: string } = {}) {
  const [ctas, dets] = await Promise.all([
    db.from('cuentas_contables').select('id, codigo, nombre, tipo, naturaleza').eq('tenant_id', tenantId).order('codigo'),
    (async () => {
      let q = db.from('asiento_detalles').select('cuenta_id, debe, haber, asientos_contables!inner(fecha)').eq('tenant_id', tenantId).limit(100000)
      if (opts.desde) q = q.gte('asientos_contables.fecha', opts.desde)
      if (opts.hasta) q = q.lte('asientos_contables.fecha', opts.hasta)
      return q
    })(),
  ])
  if (ctas.error) throw new HttpError(500, ctas.error.message)
  if (dets.error) throw new HttpError(500, dets.error.message)
  const sumas = new Map<string, { d: number; h: number }>()
  for (const d of dets.data ?? []) { const s = sumas.get(d.cuenta_id as string) ?? { d: 0, h: 0 }; s.d += Number(d.debe); s.h += Number(d.haber); sumas.set(d.cuenta_id as string, s) }
  const filas: FilaBalance[] = (ctas.data ?? []).map((c) => {
    const s = sumas.get(c.id) ?? { d: 0, h: 0 }; const debe = r2(s.d), haber = r2(s.h)
    return { codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, naturaleza: c.naturaleza, debe, haber, saldo: r2(c.naturaleza === 'deudora' ? debe - haber : haber - debe) }
  }).filter((f) => f.debe || f.haber)
  const totalDebe = r2(filas.reduce((s, f) => s + f.debe, 0)), totalHaber = r2(filas.reduce((s, f) => s + f.haber, 0))
  return { filas, total_debe: totalDebe, total_haber: totalHaber, cuadra: totalDebe === totalHaber }
}

/** Saldo histórico completo de una cuenta, en su naturaleza. */
export async function saldoCuenta(tenantId: string, codigo: string): Promise<number> {
  const m = await resolverCuentas(tenantId, [codigo])
  const { data: c } = await db.from('cuentas_contables').select('naturaleza').eq('id', m.get(codigo)!).single()
  const { data, error } = await db.from('asiento_detalles').select('debe, haber').eq('tenant_id', tenantId).eq('cuenta_id', m.get(codigo)!).limit(100000)
  if (error) throw new HttpError(500, error.message)
  const d = (data ?? []).reduce((s, x) => s + Number(x.debe), 0), h = (data ?? []).reduce((s, x) => s + Number(x.haber), 0)
  return r2(c?.naturaleza === 'deudora' ? d - h : h - d)
}

export async function estadoResultados(tenantId: string, desde: string, hasta: string) {
  const b = await balanceDeComprobacion(tenantId, { desde, hasta })
  const ingresos = b.filas.filter((f) => f.tipo === 'ingreso'), gastos = b.filas.filter((f) => f.tipo === 'gasto')
  const ti = r2(ingresos.reduce((s, f) => s + f.saldo, 0)), tg = r2(gastos.reduce((s, f) => s + f.saldo, 0))
  return { desde, hasta, ingresos, gastos, total_ingresos: ti, total_gastos: tg, utilidad: r2(ti - tg) }
}

// ---------- Devengo (NIIF 15): el ingreso de la mensualidad se reconoce al cerrar, prorrateado por días activos ----------
export async function reconocerIngresoDevengado(tenantId: string, anio: number, mes: number) {
  const periodo = await verificarPeriodoAbierto(tenantId, anio, mes)
  const clave = `${anio}-${String(mes).padStart(2, '0')}`
  const diasMes = ultimoDiaMes(anio, mes); const primero = `${clave}-01`
  const { data: facs, error } = await db.from('facturas').select('id, subtotal, contrato_id, contratos(estado, fecha_inicio)').eq('tenant_id', tenantId).eq('tipo', 'mensualidad').eq('periodo', clave).neq('estado', 'cancelada').is('castigada_at', null)
  if (error) throw new HttpError(500, error.message)
  const { data: hechas } = await db.from('devengo_reconocimientos').select('factura_id').eq('tenant_id', tenantId).in('factura_id', (facs ?? []).map((f) => f.id).concat(['00000000-0000-0000-0000-000000000000']))
  const ya = new Set((hechas ?? []).map((x) => x.factura_id as string))
  let reconocido = 0, procesadas = 0; const omitidas: string[] = []
  for (const f of facs ?? []) {
    if (ya.has(f.id)) continue
    const k = f.contratos as unknown as { estado: string; fecha_inicio: string } | null
    if (!k || k.estado !== 'activo') { omitidas.push(`${f.id}: contrato no activo (no se asume una fecha de baja)`); continue }
    const inicio = k.fecha_inicio > primero ? k.fecha_inicio : primero
    const diasActivos = Math.max(0, Math.min(diasMes, diasMes - Number(inicio.slice(8, 10)) + 1))
    if (!diasActivos) { omitidas.push(`${f.id}: contrato inicia después del período`); continue }
    const monto = r2(Number(f.subtotal) * (diasActivos / diasMes))
    if (monto <= 0) continue
    const asiento = await crearAsiento(tenantId, { fecha: fechaFinPeriodo(anio, mes), concepto: `Devengo ${clave} (${diasActivos}/${diasMes} días)`, origen: 'devengo', origenId: f.id, lineas: [{ codigo: '2.1.03', debe: monto }, { codigo: '4.1.01', haber: monto }] })
    const ins = await db.from('devengo_reconocimientos').insert({ tenant_id: tenantId, factura_id: f.id, periodo_id: periodo.id, asiento_id: asiento, monto })
    if (ins.error) { await anularAsiento(tenantId, asiento); throw new HttpError(500, ins.error.message) }
    reconocido = r2(reconocido + monto); procesadas++
  }
  return { periodo: clave, facturas_procesadas: procesadas, ingreso_reconocido: reconocido, omitidas }
}
