// Contabilidad NIIF (Fase 15): plan de cuentas, diario, períodos y su cierre guiado, políticas y arrendamientos.
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, requireRole, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { balanceDeComprobacion, estadoResultados, fechaFinPeriodo, obtenerOCrearPeriodo, reconocerIngresoDevengado, resolverCuentas, ultimoDiaMes } from '../services/contabilidad.ts'
import { generarDepreciacionMensual } from '../services/depreciacion.ts'
import { generarProvisionDeterioro } from '../services/deterioroCartera.ts'
import { generarGastoArrendamientoMensual } from '../services/arrendamientos.ts'

export const contabilidad = new Hono<{ Variables: AuthVars }>()
contabilidad.use('*', requireAuth)
contabilidad.use('*', requirePermiso('contabilidad'))
const cuerpo = async (c: { req: { json: () => Promise<unknown> } }) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>
const fail = (e: { message: string } | null) => { if (e) throw new HttpError(500, e.message) }
const fechaIso = (v: unknown, n: string) => { const s = asStr(v, n, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new HttpError(400, `${n} inválida`); return s }
function periodoDe(c: { req: { param: (k: string) => string } }) {
  const anio = asInt(c.req.param('anio'), 'Año', 2000, 2100), mes = asInt(c.req.param('mes'), 'Mes', 1, 12); return { anio, mes }
}

// ---------- Plan de cuentas ----------
contabilidad.get('/plan-cuentas', async (c) => {
  await resolverCuentas(c.get('tenantId'), ['1.1.01']) // siembra si falta
  const { data, error } = await db.from('cuentas_contables').select('*').eq('tenant_id', c.get('tenantId')).order('codigo'); fail(error); return c.json(data)
})
contabilidad.post('/plan-cuentas', requireRole('contador'), async (c) => {
  const b = await cuerpo(c); const tipo = String(b.tipo ?? '')
  if (!['activo', 'pasivo', 'patrimonio', 'ingreso', 'gasto'].includes(tipo)) throw new HttpError(400, 'Tipo inválido')
  const codigo = asStr(b.codigo, 'Código', 20); if (!/^\d+(\.\d+)*$/.test(codigo)) throw new HttpError(400, 'Código inválido (ej. 5.2.10)')
  const naturaleza = b.naturaleza ? String(b.naturaleza) : tipo === 'activo' || tipo === 'gasto' ? 'deudora' : 'acreedora'
  if (!['deudora', 'acreedora'].includes(naturaleza)) throw new HttpError(400, 'Naturaleza inválida')
  const r = await db.from('cuentas_contables').insert({ tenant_id: c.get('tenantId'), codigo, nombre: asStr(b.nombre, 'Nombre', 150), tipo, naturaleza }).select('*').single()
  if (r.error?.code === '23505') throw new HttpError(409, 'Ya existe una cuenta con ese código'); fail(r.error); return c.json(r.data, 201)
})

// ---------- Diario ----------
contabilidad.get('/diario', async (c) => {
  const q = c.req.query(); const t = c.get('tenantId')
  let query = db.from('asientos_contables').select('id, fecha, concepto, origen, origen_id, asiento_detalles(debe, haber, detalle, cuentas_contables(codigo, nombre))').eq('tenant_id', t).order('fecha', { ascending: false }).order('created_at', { ascending: false }).limit(300)
  if (q.desde) query = query.gte('fecha', fechaIso(q.desde, 'Desde')); if (q.hasta) query = query.lte('fecha', fechaIso(q.hasta, 'Hasta'))
  const { data, error } = await query; fail(error); return c.json(data)
})

// ---------- Balance y resultados ----------
contabilidad.get('/balance-comprobacion', async (c) => { const q = c.req.query(); return c.json(await balanceDeComprobacion(c.get('tenantId'), { desde: q.desde ? fechaIso(q.desde, 'Desde') : undefined, hasta: q.hasta ? fechaIso(q.hasta, 'Hasta') : undefined })) })
contabilidad.get('/estado-resultados', async (c) => {
  const q = c.req.query(); const y = new Date().getUTCFullYear()
  return c.json(await estadoResultados(c.get('tenantId'), q.desde ? fechaIso(q.desde, 'Desde') : `${y}-01-01`, q.hasta ? fechaIso(q.hasta, 'Hasta') : `${y}-12-31`))
})

// ---------- Períodos y cierre guiado ----------
contabilidad.get('/periodos', async (c) => { const { data, error } = await db.from('periodos_contables').select('*').eq('tenant_id', c.get('tenantId')).order('anio', { ascending: false }).order('mes', { ascending: false }); fail(error); return c.json(data) })

contabilidad.post('/periodos/:anio/:mes/validar', async (c) => {
  const { anio, mes } = periodoDe(c); const t = c.get('tenantId'); const p = await obtenerOCrearPeriodo(t, anio, mes)
  const clave = `${anio}-${String(mes).padStart(2, '0')}`
  const sinAsiento = await db.from('facturas').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('periodo', clave).neq('estado', 'cancelada').is('asiento_id', null)
  const pendientes = await db.from('facturas').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('periodo', clave).eq('tipo', 'mensualidad').neq('estado', 'cancelada')
  fail(sinAsiento.error); fail(pendientes.error)
  const advertencias: string[] = []
  if (p.estado === 'cerrado') advertencias.push('El período ya está cerrado')
  if (sinAsiento.count) advertencias.push(`${sinAsiento.count} factura(s) sin asiento contable`)
  return c.json({ periodo: clave, estado: p.estado, facturas_mensualidad: pendientes.count ?? 0, ok: !advertencias.length, advertencias })
})
contabilidad.post('/periodos/:anio/:mes/reconocer-devengo', async (c) => { const { anio, mes } = periodoDe(c); return c.json(await reconocerIngresoDevengado(c.get('tenantId'), anio, mes)) })
contabilidad.post('/periodos/:anio/:mes/depreciar', async (c) => { const { anio, mes } = periodoDe(c); return c.json(await generarDepreciacionMensual(c.get('tenantId'), anio, mes)) })
contabilidad.post('/periodos/:anio/:mes/provision-cartera', async (c) => { const { anio, mes } = periodoDe(c); return c.json(await generarProvisionDeterioro(c.get('tenantId'), anio, mes)) })
contabilidad.post('/periodos/:anio/:mes/arrendamientos', async (c) => { const { anio, mes } = periodoDe(c); return c.json(await generarGastoArrendamientoMensual(c.get('tenantId'), anio, mes)) })
contabilidad.get('/periodos/:anio/:mes/balance-comprobacion', async (c) => { const { anio, mes } = periodoDe(c); return c.json(await balanceDeComprobacion(c.get('tenantId'), { hasta: fechaFinPeriodo(anio, mes) })) })

contabilidad.post('/periodos/:anio/:mes/cerrar', async (c) => {
  const { anio, mes } = periodoDe(c); const t = c.get('tenantId'); const p = await obtenerOCrearPeriodo(t, anio, mes)
  if (p.estado === 'cerrado') throw new HttpError(409, 'El período ya está cerrado')
  const b = await balanceDeComprobacion(t, { hasta: fechaFinPeriodo(anio, mes) })
  if (!b.cuadra) throw new HttpError(409, `El balance no cuadra (debe ${b.total_debe} ≠ haber ${b.total_haber}): no se puede cerrar`)
  const { data, error } = await db.from('periodos_contables').update({ estado: 'cerrado', cerrado_at: new Date().toISOString(), cerrado_por: c.get('userId') }).eq('id', p.id).select('*').single(); fail(error)
  return c.json(data)
})
contabilidad.post('/periodos/:anio/:mes/reabrir', requireRole('admin', 'contador'), async (c) => {
  const { anio, mes } = periodoDe(c); const t = c.get('tenantId')
  const { data, error } = await db.from('periodos_contables').update({ estado: 'abierto', cerrado_at: null, cerrado_por: null }).eq('tenant_id', t).eq('anio', anio).eq('mes', mes).select('*').maybeSingle(); fail(error)
  if (!data) throw new HttpError(404, 'Período no encontrado'); return c.json(data)
})

// ---------- Políticas ----------
contabilidad.get('/politicas', async (c) => {
  const t = c.get('tenantId')
  const [dep, det] = await Promise.all([db.from('politicas_depreciacion').select('*').eq('tenant_id', t).order('categoria'), db.from('politicas_deterioro_cartera').select('*').eq('tenant_id', t).order('dias_desde')])
  fail(dep.error); fail(det.error); return c.json({ depreciacion: dep.data, deterioro: det.data })
})
contabilidad.put('/politicas/depreciacion', requireRole('admin', 'contador'), async (c) => {
  const t = c.get('tenantId'); const b = await cuerpo(c); if (!Array.isArray(b.items)) throw new HttpError(400, 'items debe ser una lista')
  const filas = (b.items as Record<string, unknown>[]).map((x) => ({ tenant_id: t, categoria: asStr(x.categoria, 'Categoría', 40), vida_util_meses: asInt(x.vida_util_meses, 'Vida útil (meses)', 1, 600) }))
  fail((await db.from('politicas_depreciacion').delete().eq('tenant_id', t)).error)
  if (filas.length) fail((await db.from('politicas_depreciacion').insert(filas)).error)
  return c.json({ ok: true, total: filas.length })
})
contabilidad.put('/politicas/deterioro', requireRole('admin', 'contador'), async (c) => {
  const t = c.get('tenantId'); const b = await cuerpo(c); if (!Array.isArray(b.items)) throw new HttpError(400, 'items debe ser una lista')
  const filas = (b.items as Record<string, unknown>[]).map((x) => {
    const pct = Number(x.porcentaje); if (!(pct >= 0 && pct <= 100)) throw new HttpError(400, 'Porcentaje inválido')
    return { tenant_id: t, dias_desde: asInt(x.dias_desde, 'Días desde', 0, 100000), dias_hasta: x.dias_hasta === null || x.dias_hasta === '' || x.dias_hasta === undefined ? null : asInt(x.dias_hasta, 'Días hasta', 0, 100000), porcentaje: pct }
  })
  fail((await db.from('politicas_deterioro_cartera').delete().eq('tenant_id', t)).error)
  if (filas.length) fail((await db.from('politicas_deterioro_cartera').insert(filas)).error)
  return c.json({ ok: true, total: filas.length })
})

// ---------- Arrendamientos ----------
contabilidad.get('/arrendamientos', async (c) => { const { data, error } = await db.from('arrendamientos').select('*').eq('tenant_id', c.get('tenantId')).order('created_at', { ascending: false }); fail(error); return c.json(data) })
contabilidad.post('/arrendamientos', async (c) => {
  const b = await cuerpo(c); const monto = Number(b.monto_cuota); if (!(monto > 0)) throw new HttpError(400, 'Monto de la cuota inválido')
  const r = await db.from('arrendamientos').insert({ tenant_id: c.get('tenantId'), concepto: asStr(b.concepto, 'Concepto', 200), proveedor: optStr(b.proveedor, 150), monto_cuota: monto, fecha_inicio: fechaIso(b.fecha_inicio, 'Fecha de inicio'), fecha_fin: b.fecha_fin ? fechaIso(b.fecha_fin, 'Fecha de fin') : null }).select('*').single()
  if (r.error?.code === '23514') throw new HttpError(400, 'La fecha de fin no puede ser anterior al inicio'); fail(r.error); return c.json(r.data, 201)
})
contabilidad.patch('/arrendamientos/:id', async (c) => {
  const b = await cuerpo(c); const o: Record<string, unknown> = {}
  if (b.activo !== undefined) o.activo = !!b.activo
  if (b.fecha_fin !== undefined) o.fecha_fin = b.fecha_fin ? fechaIso(b.fecha_fin, 'Fecha de fin') : null
  if (b.monto_cuota !== undefined) { const m = Number(b.monto_cuota); if (!(m > 0)) throw new HttpError(400, 'Monto inválido'); o.monto_cuota = m }
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('arrendamientos').update(o).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle(); fail(error)
  if (!data) throw new HttpError(404, 'No encontrado'); return c.json(data)
})
void ultimoDiaMes
