import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { vincular } from './olt-onts.ts'
import { aplicar, ipValida, metodosDisponibles, registrarEvento, MOTIVOS, type ContratoCorte, type Metodo } from '../lib/cortes.ts'

export const contratos = new Hono<{ Variables: AuthVars }>()
contratos.use('*', requireAuth)
contratos.use('*', requirePermiso('clientes'))

const ESTADOS = ['activo', 'suspendido', 'finalizado']

/** Número único por tenant, generado SIEMPRE en el backend: CTR-AAAA-NNNNN (03 §3.3). */
async function siguienteNumero(tenantId: string): Promise<string> {
  const año = new Date().getFullYear()
  const prefijo = `CTR-${año}-`
  const { data } = await db.from('contratos').select('numero').eq('tenant_id', tenantId).like('numero', `${prefijo}%`)
    .order('numero', { ascending: false }).limit(1)
  const ultimo = data?.[0]?.numero ? Number(String(data[0].numero).slice(prefijo.length)) : 0
  return prefijo + String((Number.isFinite(ultimo) ? ultimo : 0) + 1).padStart(5, '0')
}

contratos.post('/', async (c) => {
  const t = c.get('tenantId')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const clienteId = asStr(b.cliente_id, 'Cliente', 40)
  const { data: cli } = await db.from('clientes').select('id').eq('tenant_id', t).eq('id', clienteId).maybeSingle()
  if (!cli) throw new HttpError(404, 'Cliente no encontrado')
  const planId = optStr(b.plan_id, 40)
  if (planId) {
    const { data: p } = await db.from('planes').select('id').eq('tenant_id', t).eq('id', planId).maybeSingle()
    if (!p) throw new HttpError(404, 'Plan no encontrado')
  }
  const fecha = optStr(b.fecha_inicio, 10)

  // Reintenta si dos técnicos crean contratos a la vez (violación del unique)
  for (let i = 0; i < 5; i++) {
    const numero = await siguienteNumero(t)
    const { data, error } = await db.from('contratos')
      .insert({ tenant_id: t, cliente_id: clienteId, plan_id: planId, numero, ...(fecha ? { fecha_inicio: fecha } : {}) })
      .select('*').single()
    if (!error) return c.json(data, 201)
    if (error.code !== '23505') throw new HttpError(500, error.message)
  }
  throw new HttpError(409, 'No se pudo generar un número de contrato único, reintenta')
})

/** Solo estado y plan. La posición OLT NO se toca aquí (suspender no borra el vínculo — 03 checklist). */
contratos.patch('/:id', async (c) => {
  const t = c.get('tenantId')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const datos: Record<string, unknown> = {}
  if (b.estado !== undefined) {
    if (!ESTADOS.includes(String(b.estado))) throw new HttpError(400, 'Estado inválido')
    datos.estado = b.estado
  }
  if (b.plan_id !== undefined) datos.plan_id = optStr(b.plan_id, 40)
  if (!Object.keys(datos).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('contratos').update(datos).eq('tenant_id', t).eq('id', c.req.param('id')).select('*').maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Contrato no encontrado')
  return c.json(data)
})

contratos.delete('/:id', async (c) => {
  const t = c.get('tenantId')
  const { error } = await db.from('contratos').delete().eq('tenant_id', t).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})

// ================= ONU ↔ contrato, servicio de red y cortes =================
const COLS_CORTE = 'id, numero, estado, cliente_id, olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id, ip_servicio, mikrotik_device_id'
async function contratoDe(t: string, id: string): Promise<ContratoCorte> {
  const { data } = await db.from('contratos').select(COLS_CORTE).eq('tenant_id', t).eq('id', id).maybeSingle()
  if (!data) throw new HttpError(404, 'Contrato no encontrado')
  return data as ContratoCorte
}
const usuario = (c: { get: (k: 'userId') => string }) => c.get('userId') ?? null
const metodosDe = (v: unknown): Metodo[] | undefined => {
  if (v === undefined || v === null) return undefined
  if (!Array.isArray(v) || v.some((m) => m !== 'olt' && m !== 'mikrotik')) throw new HttpError(400, 'Método de corte inválido')
  return v as Metodo[]
}

/** Motivos predefinidos y routers disponibles para el formulario de servicio */
contratos.get('/opciones-corte', async (c) => {
  const { data } = await db.from('mikrotik_devices').select('id, nombre, host').eq('tenant_id', c.get('tenantId')).order('nombre')
  return c.json({ motivos: MOTIVOS, routers: data ?? [] })
})

/** ONUs Huawei del inventario que todavía no tienen contrato (para vincular desde el cliente). */
contratos.get('/onts-disponibles', async (c) => {
  const t = c.get('tenantId')
  const q = (c.req.query('q') ?? '').trim().toLowerCase()
  const [{ data: onts, error }, { data: ctr }, { data: olts }] = await Promise.all([
    db.from('olt_ont_inventory').select('olt_id, frame, slot, port, ont_id, serial, descripcion, run_state, rx_power_dbm').eq('tenant_id', t).order('slot').order('port').order('ont_id').limit(5000),
    db.from('contratos').select('olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id').eq('tenant_id', t).not('olt_ont_id', 'is', null),
    db.from('olt_devices').select('id, nombre').eq('tenant_id', t).eq('brand', 'huawei'),
  ])
  if (error) throw new HttpError(500, error.message)
  const usadas = new Set((ctr ?? []).map((k) => `${k.olt_device_id}/${k.olt_frame}/${k.olt_slot}/${k.olt_port}/${k.olt_ont_id}`))
  const nombres = new Map((olts ?? []).map((o) => [o.id as string, o.nombre as string]))
  const libres = (onts ?? [])
    .filter((o) => nombres.has(o.olt_id as string) && !usadas.has(`${o.olt_id}/${o.frame}/${o.slot}/${o.port}/${o.ont_id}`))
    .map((o) => ({ ...o, olt_nombre: nombres.get(o.olt_id as string) }))
    .filter((o) => !q || [o.serial, o.descripcion, o.olt_nombre, `${o.frame}/${o.slot}/${o.port}`].some((x) => String(x ?? '').toLowerCase().includes(q)))
  return c.json(libres.slice(0, 300))
})

/** Vincula una ONU del inventario al contrato (desde el lado del cliente). */
contratos.post('/:id/ont', async (c) => {
  const t = c.get('tenantId')
  const k = await contratoDe(t, c.req.param('id'))
  if (k.estado === 'finalizado') throw new HttpError(409, 'El contrato está finalizado')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const x = { f: asInt(b.frame, 'Frame', 0, 16), s: asInt(b.slot, 'Slot', 0, 64), p: asInt(b.port, 'Puerto', 0, 64), id: asInt(b.ont_id, 'ONT-ID', 0, 255) }
  const oltId = asStr(b.olt_id, 'OLT', 40)
  const { data: ont } = await db.from('olt_ont_inventory').select('serial').eq('tenant_id', t).eq('olt_id', oltId).eq('frame', x.f).eq('slot', x.s).eq('port', x.p).eq('ont_id', x.id).maybeSingle()
  if (!ont) throw new HttpError(404, 'ONU no encontrada en el inventario (sincroniza la OLT)')
  await vincular(t, oltId, k.id, x)
  await registrarEvento(t, k, 'vinculo', { detalle: `ONU ${ont.serial ?? ''} en ${x.f}/${x.s}/${x.p} id ${x.id}`, usuario: usuario(c) })
  return c.json({ ok: true })
})

contratos.delete('/:id/ont', async (c) => {
  const t = c.get('tenantId')
  const k = await contratoDe(t, c.req.param('id'))
  if (k.estado === 'suspendido') throw new HttpError(409, 'El servicio está cortado: reconéctalo antes de desvincular la ONU (si no, la ONU quedaría apagada sin forma de reactivarla desde aquí).')
  await db.from('contratos').update({ olt_device_id: null, olt_frame: null, olt_slot: null, olt_port: null, olt_ont_id: null }).eq('tenant_id', t).eq('id', k.id)
  await registrarEvento(t, k, 'desvinculo', { detalle: 'ONU desvinculada del contrato', usuario: usuario(c) })
  return c.json({ ok: true })
})

/** IP de servicio + router MikroTik del cliente (para cortar también por MikroTik). */
contratos.patch('/:id/servicio', async (c) => {
  const t = c.get('tenantId')
  const k = await contratoDe(t, c.req.param('id'))
  if (k.estado === 'suspendido') throw new HttpError(409, 'El servicio está cortado: reconéctalo antes de cambiar la IP o el router')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const ip = b.ip_servicio === '' || b.ip_servicio == null ? null : ipValida(b.ip_servicio)
  const mk = optStr(b.mikrotik_device_id, 40)
  if (mk) {
    const { data } = await db.from('mikrotik_devices').select('id').eq('tenant_id', t).eq('id', mk).maybeSingle()
    if (!data) throw new HttpError(404, 'MikroTik no encontrado')
  }
  if ((ip && !mk) || (!ip && mk)) throw new HttpError(400, 'Indica la IP y el router juntos (o deja ambos vacíos)')
  await db.from('contratos').update({ ip_servicio: ip, mikrotik_device_id: mk }).eq('tenant_id', t).eq('id', k.id)
  await registrarEvento(t, k, 'servicio', { detalle: ip ? `IP ${ip} en router` : 'Se quitó la IP de servicio', usuario: usuario(c) })
  return c.json({ ok: true })
})

contratos.post('/:id/cortar', async (c) => {
  const t = c.get('tenantId')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const r = await aplicar(t, usuario(c), c.req.param('id'), 'cortar', { motivo: optStr(b.motivo, 200), metodos: metodosDe(b.metodos) })
  return c.json(r.ok ? r : { ...r, error: r.mensaje }, r.ok ? 200 : 409)
})
contratos.post('/:id/reconectar', async (c) => {
  const r = await aplicar(c.get('tenantId'), usuario(c), c.req.param('id'), 'reconectar', {})
  return c.json(r.ok ? r : { ...r, error: r.mensaje }, r.ok ? 200 : 409)
})

/** Corte o reconexión de varios contratos. Uno por uno (la OLT no admite sesiones en paralelo); un fallo no detiene los demás. */
contratos.post('/accion-masiva', async (c) => {
  const t = c.get('tenantId')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const accion = b.accion === 'reconectar' ? 'reconectar' : b.accion === 'cortar' ? 'cortar' : null
  if (!accion) throw new HttpError(400, 'Acción inválida')
  const ids = Array.isArray(b.contrato_ids) ? [...new Set(b.contrato_ids.map(String))] : []
  if (!ids.length) throw new HttpError(400, 'Selecciona al menos un contrato')
  if (ids.length > 100) throw new HttpError(400, 'Máximo 100 contratos por operación')
  const motivo = optStr(b.motivo, 200)
  const resultados = []
  for (const id of ids) {
    try { resultados.push(await aplicar(t, usuario(c), id, accion, { motivo })) }
    catch (e) { resultados.push({ contrato_id: id, numero: '', ok: false, mensaje: (e as Error).message }) }
  }
  return c.json({ ok: resultados.filter((r) => r.ok).length, fallidos: resultados.filter((r) => !r.ok).length, resultados })
})

contratos.get('/:id/eventos', async (c) => {
  const t = c.get('tenantId')
  const { data, error } = await db.from('contrato_eventos').select('id, tipo, detalle, motivo, metodo, created_at')
    .eq('tenant_id', t).eq('contrato_id', c.req.param('id')).order('created_at', { ascending: false }).limit(100)
  if (error) throw new HttpError(500, error.message)
  return c.json(data ?? [])
})
/** Qué se puede hacer con este contrato en la red */
contratos.get('/:id/capacidades', async (c) => c.json({ metodos: metodosDisponibles(await contratoDe(c.get('tenantId'), c.req.param('id'))) }))
