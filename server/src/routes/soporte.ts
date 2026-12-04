import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { agendarVisita, crearTicket, etiquetaSlot, proximosSlotsDisponibles } from '../services/soporteService.ts'

export const soporte = new Hono<{ Variables: AuthVars }>()
soporte.use('*', requireAuth)
soporte.use('*', requirePermiso('soporte'))

const ESTADOS = ['pendiente', 'resuelto_autogestion', 'agendado', 'en_proceso', 'resuelto', 'cancelado']
const bool = (v: unknown) => v === true || v === 'true'
const uuid = (v: unknown, n: string) => { const s = asStr(v, n, 40); if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, `${n} inválido`); return s }
const body = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>

// CRUD genérico de las dos tablas de catálogo
function crud(ruta: string, tabla: string, orden: string, campos: (b: Record<string, unknown>, parcial: boolean) => Record<string, unknown>) {
  soporte.get(ruta, async (c) => {
    const { data, error } = await db.from(tabla).select('*').eq('tenant_id', c.get('tenantId')).order(orden)
    if (error) throw new HttpError(500, error.message)
    return c.json(data)
  })
  soporte.post(ruta, async (c) => {
    const { data, error } = await db.from(tabla).insert({ ...campos(await body(c), false), tenant_id: c.get('tenantId') }).select('*').single()
    if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Ya existe uno con ese nombre' : error.message)
    return c.json(data, 201)
  })
  soporte.patch(`${ruta}/:id`, async (c) => {
    const cambios = campos(await body(c), true)
    if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
    const { data, error } = await db.from(tabla).update(cambios).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()
    if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Ya existe uno con ese nombre' : error.message)
    if (!data) throw new HttpError(404, 'No encontrado')
    return c.json(data)
  })
  soporte.delete(`${ruta}/:id`, async (c) => {
    const { error } = await db.from(tabla).delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
    if (error) throw new HttpError(500, error.message)
    return c.json({ ok: true })
  })
}
crud('/grupos', 'soporte_grupos', 'nombre', (b, p) => ({ ...(!p || b.nombre !== undefined ? { nombre: asStr(b.nombre, 'Nombre', 80) } : {}), ...(b.activo !== undefined ? { activo: bool(b.activo) } : {}) }))
crud('/problemas', 'soporte_problemas', 'orden', (b, p) => ({
  ...(!p || b.titulo !== undefined ? { titulo: asStr(b.titulo, 'Título', 120) } : {}),
  ...(!p || b.descripcion_cliente !== undefined ? { descripcion_cliente: asStr(b.descripcion_cliente, 'Descripción', 600) } : {}),
  ...(b.solucion_autogestionable !== undefined ? { solucion_autogestionable: optStr(b.solucion_autogestionable, 1000) } : {}),
  ...(b.requiere_visita !== undefined ? { requiere_visita: bool(b.requiere_visita) } : {}),
  ...(b.orden !== undefined ? { orden: asInt(b.orden, 'Orden', 0, 10000) } : {}),
  ...(b.activo !== undefined ? { activo: bool(b.activo) } : {}),
}))

soporte.get('/tickets', async (c) => {
  const q = c.req.query()
  let query = db.from('soporte_tickets').select('*, clientes(id, nombre_completo, telefono), contratos(id, numero), soporte_grupos(id, nombre)').eq('tenant_id', c.get('tenantId')).order('created_at', { ascending: false }).limit(1000)
  if (q.estado) { if (!ESTADOS.includes(q.estado)) throw new HttpError(400, 'Estado inválido'); query = query.eq('estado', q.estado) }
  if (q.fecha) { if (!/^\d{4}-\d{2}-\d{2}$/.test(q.fecha)) throw new HttpError(400, 'Fecha inválida'); query = query.eq('fecha_visita', q.fecha) }
  const { data, error } = await query
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

soporte.post('/tickets', async (c) => {
  const t = c.get('tenantId'); const b = await body(c)
  const cliente = b.cliente_id ? uuid(b.cliente_id, 'Cliente') : null
  let contrato: string | null = null
  if (cliente) {
    const { data: cli } = await db.from('clientes').select('id').eq('tenant_id', t).eq('id', cliente).maybeSingle()
    if (!cli) throw new HttpError(404, 'Cliente no encontrado')
    if (b.contrato_id) {
      contrato = uuid(b.contrato_id, 'Contrato')
      const { data: k } = await db.from('contratos').select('id').eq('tenant_id', t).eq('id', contrato).eq('cliente_id', cliente).maybeSingle()
      if (!k) throw new HttpError(400, 'El contrato no pertenece a ese cliente')
    }
  }
  let titulo = optStr(b.problema_titulo, 150), problemaId: string | null = null
  if (b.problema_id) {
    problemaId = uuid(b.problema_id, 'Problema')
    const { data: p } = await db.from('soporte_problemas').select('titulo').eq('tenant_id', t).eq('id', problemaId).maybeSingle()
    if (!p) throw new HttpError(404, 'Problema no encontrado')
    titulo = p.titulo
  }
  if (!titulo) throw new HttpError(400, 'Indica el problema')
  return c.json(await crearTicket({ tenantId: t, clienteId: cliente, contratoId: contrato, problemaId, problemaTitulo: titulo, canal: 'panel', telefono: optStr(b.telefono, 30), notas: optStr(b.notas, 1000) }), 201)
})

soporte.patch('/tickets/:id', async (c) => {
  const b = await body(c); const o: Record<string, unknown> = {}
  if (b.estado !== undefined) {
    const e = String(b.estado); if (!ESTADOS.includes(e)) throw new HttpError(400, 'Estado inválido')
    if (e === 'agendado') throw new HttpError(400, 'Para agendar usa la acción Agendar')
    o.estado = e; o.resuelto_at = e === 'resuelto' ? new Date().toISOString() : null
  }
  if (b.grupo_id !== undefined) {
    o.grupo_id = b.grupo_id ? uuid(b.grupo_id, 'Grupo') : null
    if (o.grupo_id) { const { data: g } = await db.from('soporte_grupos').select('id').eq('tenant_id', c.get('tenantId')).eq('id', o.grupo_id as string).maybeSingle(); if (!g) throw new HttpError(404, 'Grupo no encontrado') }
  }
  if (b.notas !== undefined) o.notas = optStr(b.notas, 1000)
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('soporte_tickets').update({ ...o, updated_at: new Date().toISOString() }).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*, soporte_grupos(id, nombre)').maybeSingle()
  if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Ese grupo ya tiene una visita en ese horario' : error.message)
  if (!data) throw new HttpError(404, 'Ticket no encontrado')
  return c.json(data)
})

soporte.get('/disponibilidad', async (c) => {
  const n = Math.min(40, Math.max(1, Number(c.req.query('cantidad') ?? 8) || 8))
  return c.json((await proximosSlotsDisponibles(c.get('tenantId'), n)).map((s) => ({ ...s, etiqueta: etiquetaSlot(s) })))
})

soporte.post('/tickets/:id/agendar', async (c) => {
  const b = await body(c)
  return c.json(await agendarVisita(c.get('tenantId'), c.req.param('id'), asStr(b.fecha, 'Fecha', 10), asInt(b.hora, 'Hora', 0, 23)))
})
