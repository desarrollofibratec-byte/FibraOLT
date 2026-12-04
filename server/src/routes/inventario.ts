// Inventario (Fase 11): equipos y material, vinculables a cliente/contrato, con búsqueda por serial (pistola lectora = teclado).
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { candidatosSerialGpon } from '../lib/ont-serial.ts'
import { marcaDeSerial } from '../lib/gpon-vendors.ts'

export const inventario = new Hono<{ Variables: AuthVars }>()
inventario.use('*', requireAuth)
inventario.use('*', requirePermiso('infraestructura'))

const CATEGORIAS = ['ont', 'router', 'antena', 'cable', 'conector', 'herramienta', 'otro']
const ESTADOS = ['disponible', 'asignado', 'instalado', 'dañado', 'baja', 'vendido']
const SELECT = '*, clientes(id, nombre_completo), contratos(id, numero), zonas(nombre), bodegas(nombre)'
const uuid = (v: unknown, n: string) => { const s = asStr(v, n, 40); if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, `${n} inválido`); return s }
const sufijo = (s: string) => { const l = s.trim(); return l.length >= 8 ? l.slice(-8) : null }
const likeSeguro = (s: string) => s.replace(/[%_\\,()]/g, '')

function campos(b: Record<string, unknown>, parcial: boolean): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  const tiene = (k: string) => b[k] !== undefined
  if (!parcial || tiene('nombre')) o.nombre = asStr(b.nombre, 'Nombre', 150)
  if (!parcial || tiene('categoria')) { const c = String(b.categoria ?? 'otro'); if (!CATEGORIAS.includes(c)) throw new HttpError(400, 'Categoría inválida'); o.categoria = c }
  for (const k of ['marca', 'modelo', 'serial', 'notas'] as const) if (tiene(k)) o[k] = optStr(b[k], k === 'notas' ? 1000 : 120)
  if (typeof o.serial === 'string') o.serial = o.serial.replace(/\s+/g, '').toUpperCase()
  if (tiene('cantidad')) o.cantidad = asInt(b.cantidad, 'Cantidad', 0, 1_000_000)
  if (tiene('unidad')) o.unidad = optStr(b.unidad, 30) ?? 'unidad'
  if (tiene('estado')) { const e = String(b.estado); if (!ESTADOS.includes(e)) throw new HttpError(400, 'Estado inválido'); o.estado = e }
  if (tiene('costo_unitario')) o.costo_unitario = b.costo_unitario === null || b.costo_unitario === '' ? null : (Number.isFinite(Number(b.costo_unitario)) && Number(b.costo_unitario) >= 0 ? Number(b.costo_unitario) : (() => { throw new HttpError(400, 'Costo inválido') })())
  if (tiene('fecha_inicio_depreciacion')) { const f = b.fecha_inicio_depreciacion; if (f === null || f === '') o.fecha_inicio_depreciacion = null; else { const s = asStr(f, 'Fecha de inicio de depreciación', 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, 'Fecha de inicio de depreciación inválida'); o.fecha_inicio_depreciacion = s } }
  if (tiene('instalado_por')) o.instalado_por = b.instalado_por ? uuid(b.instalado_por, 'Técnico') : null
  for (const k of ['zona_id', 'bodega_id'] as const) if (tiene(k)) o[k] = b[k] ? uuid(b[k], k) : null
  return o
}

/** Comprueba que cliente y contrato existan en el tenant y que el contrato sea de ese cliente. */
async function validarVinculo(t: string, clienteId: string, contratoId: string | null) {
  const { data: cli } = await db.from('clientes').select('id').eq('tenant_id', t).eq('id', clienteId).maybeSingle()
  if (!cli) throw new HttpError(404, 'Cliente no encontrado')
  if (!contratoId) return
  const { data: k } = await db.from('contratos').select('id, cliente_id').eq('tenant_id', t).eq('id', contratoId).maybeSingle()
  if (!k) throw new HttpError(404, 'Contrato no encontrado')
  if (k.cliente_id !== clienteId) throw new HttpError(400, 'El contrato no pertenece a ese cliente')
}

inventario.get('/items', async (c) => {
  const t = c.get('tenantId'); const q = c.req.query()
  let query = db.from('inventario_items').select(SELECT).eq('tenant_id', t).order('created_at', { ascending: false }).limit(2000)
  if (q.clienteId) query = query.eq('cliente_id', uuid(q.clienteId, 'Cliente'))
  if (q.categoria) { if (!CATEGORIAS.includes(q.categoria)) throw new HttpError(400, 'Categoría inválida'); query = query.eq('categoria', q.categoria) }
  if (q.q?.trim()) { const s = likeSeguro(q.q.trim()); if (s) query = query.or(`nombre.ilike.%${s}%,modelo.ilike.%${s}%,marca.ilike.%${s}%,serial.ilike.%${s}%`) }
  const { data, error } = await query
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

inventario.post('/items', async (c) => {
  const t = c.get('tenantId'); const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const fila: Record<string, unknown> = { ...campos(b, false), tenant_id: t }
  if (b.cliente_id) {
    const cli = uuid(b.cliente_id, 'Cliente'), con = b.contrato_id ? uuid(b.contrato_id, 'Contrato') : null
    await validarVinculo(t, cli, con); fila.cliente_id = cli; fila.contrato_id = con; fila.estado = fila.estado === undefined || fila.estado === 'disponible' ? 'asignado' : fila.estado
  }
  const { data, error } = await db.from('inventario_items').insert(fila).select(SELECT).single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data, 201)
})

inventario.patch('/items/:id', async (c) => {
  const t = c.get('tenantId'); const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const cambios = campos(b, true)
  if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('inventario_items').update({ ...cambios, updated_at: new Date().toISOString() }).eq('tenant_id', t).eq('id', c.req.param('id')).select(SELECT).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Ítem no encontrado')
  return c.json(data)
})

inventario.delete('/items/:id', async (c) => {
  const { error } = await db.from('inventario_items').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})

inventario.post('/items/:id/asignar', async (c) => {
  const t = c.get('tenantId'); const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const cli = uuid(b.clienteId, 'Cliente'), con = b.contratoId ? uuid(b.contratoId, 'Contrato') : null
  await validarVinculo(t, cli, con)
  const { data, error } = await db.from('inventario_items').update({ cliente_id: cli, contrato_id: con, estado: 'asignado', updated_at: new Date().toISOString() }).eq('tenant_id', t).eq('id', c.req.param('id')).select(SELECT).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Ítem no encontrado')
  return c.json(data)
})
inventario.post('/items/:id/desasignar', async (c) => {
  const { data, error } = await db.from('inventario_items').update({ cliente_id: null, contrato_id: null, estado: 'disponible', updated_at: new Date().toISOString() }).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select(SELECT).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Ítem no encontrado')
  return c.json(data)
})

/** Escáner: suma 1 al ítem con ese serial exacto; si no existe responde 404 para ofrecer registrarlo. */
inventario.post('/escanear', async (c) => {
  const t = c.get('tenantId'); const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const serial = asStr(b.serial, 'Serial', 80).replace(/\s+/g, '').toUpperCase()
  const { data: it } = await db.from('inventario_items').select('id, cantidad').eq('tenant_id', t).ilike('serial', likeSeguro(serial)).limit(1).maybeSingle()
  if (!it) return c.json({ existe: false, serial })
  const { data, error } = await db.from('inventario_items').update({ cantidad: it.cantidad + 1, updated_at: new Date().toISOString() }).eq('id', it.id).eq('tenant_id', t).select(SELECT).single()
  if (error) throw new HttpError(500, error.message)
  return c.json({ existe: true, item: data })
})

// ---------------- Búsquedas por serial ----------------
async function posicionHuawei(t: string, serial: string) {
  const sel = 'olt_id, frame, slot, port, ont_id, serial'
  for (const cand of candidatosSerialGpon(serial)) {
    const { data } = await db.from('olt_ont_inventory').select(sel).eq('tenant_id', t).ilike('serial', likeSeguro(cand)).limit(1).maybeSingle()
    if (data) return { fila: data, exacta: true }
  }
  const suf = sufijo(serial)
  if (suf) { const { data } = await db.from('olt_ont_inventory').select(sel).eq('tenant_id', t).ilike('serial', `%${likeSeguro(suf)}`).limit(2); if (data?.length === 1) return { fila: data[0]!, exacta: false } }
  return null
}

inventario.get('/lookup-serial/:serial', async (c) => {
  const t = c.get('tenantId'); const serial = c.req.param('serial').trim()
  if (!serial) throw new HttpError(400, 'Serial vacío')
  const cands = candidatosSerialGpon(serial); const suf = sufijo(serial)
  const buscar = async (tabla: string, sel: string) => {
    for (const cand of cands) { const { data } = await db.from(tabla).select(sel).eq('tenant_id', t).ilike('serial', likeSeguro(cand)).limit(1).maybeSingle(); if (data) return { fila: data as unknown as Record<string, unknown>, exacta: true } }
    if (suf) { const { data } = await db.from(tabla).select(sel).eq('tenant_id', t).ilike('serial', `%${likeSeguro(suf)}`).limit(2); if (data?.length === 1) return { fila: data[0] as unknown as Record<string, unknown>, exacta: false } }
    return null
  }
  const marca = marcaDeSerial(serial)
  const respuesta = (origen: string, exacta: boolean, extra: Record<string, unknown>) => c.json({ encontrado: true, origen, coincidenciaExacta: exacta, categoria: 'ont', vendor_id: marca.vendor_id, ...extra })

  const h = await buscar('olt_ont_inventory', 'serial, descripcion')
  if (h) return respuesta('olt_huawei', h.exacta, { marca: marca.marca, modelo: null, nombre: h.fila.descripcion ?? null })
  const v = await buscar('vsol_ont_inventory', 'serial, descripcion, ont_models(nombre, fabricante)')
  if (v) { const m = v.fila.ont_models as { nombre?: string; fabricante?: string } | null; return respuesta('olt_vsol', v.exacta, { marca: m?.fabricante ?? marca.marca, modelo: m?.nombre ?? null, nombre: v.fila.descripcion ?? null }) }
  const z = await buscar('zte_ont_inventory', 'serial, modelo, descripcion')
  if (z) return respuesta('olt_zte', z.exacta, { marca: marca.marca, modelo: z.fila.modelo ?? null, nombre: z.fila.descripcion ?? null })
  const tr = await buscar('tr069_devices', 'cpe_serial, cpe_oui, cpe_product_class')
  if (tr) return respuesta('tr069', tr.exacta, { marca: marca.marca, modelo: tr.fila.cpe_product_class ?? null, nombre: null })
  if (marca.vendor_id) return c.json({ encontrado: true, origen: 'serial', coincidenciaExacta: false, categoria: marca.marca ? 'ont' : null, vendor_id: marca.vendor_id, marca: marca.marca, modelo: null, nombre: null })
  return c.json({ encontrado: false })
})

inventario.get('/lookup-contrato-por-serial/:serial', async (c) => {
  const t = c.get('tenantId'); const serial = c.req.param('serial').trim()
  const pos = await posicionHuawei(t, serial)
  if (!pos) return c.json({ encontrado: false, motivo: 'El serial no está en el inventario de ninguna OLT Huawei (la detección de contrato solo aplica a Huawei).' })
  const p = pos.fila
  const { data: k } = await db.from('contratos').select('id, numero, cliente_id, clientes(nombre_completo)').eq('tenant_id', t)
    .eq('olt_device_id', p.olt_id).eq('olt_frame', p.frame).eq('olt_slot', p.slot).eq('olt_port', p.port).eq('olt_ont_id', p.ont_id).limit(1).maybeSingle()
  if (!k) return c.json({ encontrado: false, motivo: 'La ONT está en la OLT pero ningún contrato está vinculado a ella.' })
  const cli = k.clientes as unknown as { nombre_completo?: string } | null
  return c.json({ encontrado: true, coincidenciaExacta: pos.exacta, contratoId: k.id, numero: k.numero, clienteId: k.cliente_id, clienteNombre: cli?.nombre_completo ?? null })
})

inventario.get('/sugerencias', async (c) => {
  const cat = c.req.query('categoria')
  let q = db.from('inventario_items').select('marca, modelo, unidad').eq('tenant_id', c.get('tenantId')).limit(5000)
  if (cat) { if (!CATEGORIAS.includes(cat)) throw new HttpError(400, 'Categoría inválida'); q = q.eq('categoria', cat) }
  const { data, error } = await q
  if (error) throw new HttpError(500, error.message)
  const uniq = (k: 'marca' | 'modelo' | 'unidad') => [...new Set((data ?? []).map((r) => r[k]?.trim()).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'es'))
  return c.json({ marcas: uniq('marca'), modelos: uniq('modelo'), unidades: uniq('unidad') })
})

// ---------------- Bodegas ----------------
inventario.get('/bodegas', async (c) => {
  const { data, error } = await db.from('bodegas').select('*').eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})
inventario.post('/bodegas', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const { data, error } = await db.from('bodegas').insert({ tenant_id: c.get('tenantId'), nombre: asStr(b.nombre, 'Nombre', 80), direccion: optStr(b.direccion, 250) }).select('*').single()
  if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Ya existe una bodega con ese nombre' : error.message)
  return c.json(data, 201)
})

inventario.patch('/bodegas/:id', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>; const o: Record<string, unknown> = {}
  if (b.nombre !== undefined) o.nombre = asStr(b.nombre, 'Nombre', 80)
  if (b.direccion !== undefined) o.direccion = optStr(b.direccion, 250)
  if (b.activo !== undefined) o.activo = !!b.activo
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('bodegas').update(o).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()
  if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Ya existe una bodega con ese nombre' : error.message)
  if (!data) throw new HttpError(404, 'Bodega no encontrada'); return c.json(data)
})
inventario.delete('/bodegas/:id', async (c) => {
  const { error } = await db.from('bodegas').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message); return c.json({ ok: true })
})
