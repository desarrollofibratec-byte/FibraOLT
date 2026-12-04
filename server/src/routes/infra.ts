// Infraestructura (Fase 10): elementos pasivos del mapa, clientes ubicados y ONTs activas con su ubicación.
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { errorBd } from '../lib/infra-topologia.ts'

export const infra = new Hono<{ Variables: AuthVars }>()
infra.use('*', requireAuth)
infra.use('*', requirePermiso('infraestructura'))

const TIPOS = ['caja_nap', 'splitter', 'manga', 'armario', 'poste', 'camara', 'otro']

function coord(v: unknown, nombre: string, max: number): number {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v)
  if (!Number.isFinite(n) || Math.abs(n) > max) throw new HttpError(400, `${nombre} inválida`)
  return n
}
const lat = (v: unknown) => coord(v, 'Latitud', 90)
const lng = (v: unknown) => coord(v, 'Longitud', 180)

function elemento(b: Record<string, unknown>, parcial: boolean): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  const tiene = (k: string) => b[k] !== undefined
  if (!parcial || tiene('nombre')) o.nombre = asStr(b.nombre, 'Nombre', 120)
  if (!parcial || tiene('tipo')) {
    const t = String(b.tipo ?? 'caja_nap')
    if (!TIPOS.includes(t)) throw new HttpError(400, 'Tipo inválido')
    o.tipo = t
  }
  for (const k of ['potencia', 'spliteo', 'notas', 'imagen_url'] as const) if (tiene(k)) o[k] = optStr(b[k], k === 'notas' ? 1000 : 300)
  if (tiene('activo')) o.activo = b.activo === true || b.activo === 'true'
  if (!parcial || tiene('lat')) o.lat = lat(b.lat)
  if (!parcial || tiene('lng')) o.lng = lng(b.lng)
  const uuidOpt = (v: unknown, n: string) => { if (v === null || v === '' || v === undefined) return null; const x = String(v); if (!/^[0-9a-f-]{36}$/i.test(x)) throw new HttpError(400, `${n} inválido`); return x }
  if (tiene('sitio_id')) o.sitio_id = uuidOpt(b.sitio_id, 'Sitio')
  if (tiene('parent_id')) o.parent_id = uuidOpt(b.parent_id, 'Elemento superior')
  if (tiene('capacidad_puertos')) o.capacidad_puertos = b.capacidad_puertos === null || b.capacidad_puertos === '' ? null : asInt(b.capacidad_puertos, 'Capacidad de puertos', 1, 512)
  // Conexión a un puerto PON (solo elementos de cabecera: si cuelga de otro elemento, hereda su PON)
  if (tiene('olt_id') || tiene('pon_slot') || tiene('pon_port') || tiene('pon_frame')) {
    const olt = uuidOpt(b.olt_id, 'OLT')
    o.olt_id = olt
    o.pon_frame = olt ? asInt(b.pon_frame ?? 0, 'Frame', 0, 64) : null
    o.pon_slot = olt ? asInt(b.pon_slot, 'Slot', 0, 64) : null
    o.pon_port = olt ? asInt(b.pon_port, 'Puerto PON', 0, 256) : null
  }
  if (o.parent_id) { o.olt_id = null; o.pon_frame = null; o.pon_slot = null; o.pon_port = null }
  return o
}

async function verificarOlt(t: string, oltId: string | null | undefined) {
  if (!oltId) return
  const { data } = await db.from('olt_devices').select('id').eq('tenant_id', t).eq('id', oltId).maybeSingle()
  if (!data) throw new HttpError(404, 'OLT no encontrada')
}

infra.get('/elementos', async (c) => {
  const { data, error } = await db.from('infra_elementos').select('*').eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})
infra.post('/elementos', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const fila = { ...elemento(b, false), tenant_id: c.get('tenantId') } as Record<string, unknown>
  await verificarOlt(c.get('tenantId'), fila.olt_id as string | null | undefined)
  const { data, error } = await db.from('infra_elementos').insert(fila).select('*').single()
  if (error) throw errorBd(error)
  return c.json(data, 201)
})
infra.patch('/elementos/:id', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const cambios = elemento(b, true)
  if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
  await verificarOlt(c.get('tenantId'), cambios.olt_id as string | null | undefined)
  const { data, error } = await db.from('infra_elementos').update({ ...cambios, updated_at: new Date().toISOString() }).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()
  if (error) throw errorBd(error)
  if (!data) throw new HttpError(404, 'Elemento no encontrado')
  return c.json(data)
})
infra.delete('/elementos/:id', async (c) => {
  const { error } = await db.from('infra_elementos').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw errorBd(error)
  return c.json({ ok: true })
})

/** Clientes con coordenadas, con sus contratos resumidos para el popup. */
infra.get('/onus', async (c) => {
  const { data, error } = await db.from('clientes').select('id, nombre_completo, telefono, direccion, lat, lng, estado, contratos(id, numero, estado, olt_device_id)')
    .eq('tenant_id', c.get('tenantId')).not('lat', 'is', null).not('lng', 'is', null)
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

/** OLT del tenant con su ubicación y estado. */
infra.get('/olts', async (c) => {
  const { data, error } = await db.from('olt_devices').select('id, nombre, brand, host, last_test_ok, lat, lng, sitio_id, rack, salud_boards').eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})
infra.patch('/olts/:id/ubicacion', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const { data, error } = await db.from('olt_devices').update({ lat: lat(b.lat), lng: lng(b.lng) }).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('id, lat, lng').maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'OLT no encontrada')
  return c.json(data)
})

// ---------------- ONTs activas (las tres marcas) ----------------
export interface OntActiva {
  olt_id: string; serial: string; descripcion: string | null; posicion: string
  rxPowerDbm: number | null; txPowerDbm: number | null; oltRxPowerDbm: number | null
}
const num = (v: unknown) => (v == null || v === '' ? null : Number(v))
const txt = (v: unknown) => (v == null || v === '' ? null : String(v))

export async function listarOntsActivas(tenantId: string): Promise<OntActiva[]> {
  const q = (tabla: string) => db.from(tabla).select('*').eq('tenant_id', tenantId).eq('run_state', 'online').limit(20000)
  const [h, v, z] = await Promise.all([q('olt_ont_inventory'), q('vsol_ont_inventory'), q('zte_ont_inventory')])
  for (const r of [h, v, z]) if (r.error) throw new HttpError(500, r.error.message)
  const out: OntActiva[] = []
  for (const r of h.data ?? []) out.push({ olt_id: r.olt_id, serial: r.serial, descripcion: txt(r.descripcion), posicion: `${r.frame}/${r.slot}/${r.port} · ${r.ont_id}`, rxPowerDbm: num(r.rx_power_dbm), txPowerDbm: num(r.tx_power_dbm), oltRxPowerDbm: num(r.olt_rx_power_dbm) })
  // V-SOL: el único origen de potencia es rx_power_dbm, que es también lo que ve la OLT
  for (const r of v.data ?? []) out.push({ olt_id: r.olt_id, serial: r.serial, descripcion: txt(r.descripcion) ?? txt(r.nombre), posicion: `${r.port} · ${r.onu_id}`, rxPowerDbm: num(r.rx_power_dbm), txPowerDbm: num(r.tx_power_dbm), oltRxPowerDbm: num(r.rx_power_dbm) })
  // ZTE: no reporta la potencia vista por la OLT por separado
  for (const r of z.data ?? []) out.push({ olt_id: r.olt_id, serial: r.serial, descripcion: txt(r.descripcion) ?? txt(r.nombre), posicion: `${r.frame}/${r.slot}/${r.port}:${r.onu_id}`, rxPowerDbm: num(r.rx_power_dbm), txPowerDbm: num(r.tx_power_dbm), oltRxPowerDbm: null })
  return out.filter((o) => o.serial)
}

infra.get('/ont-ubicaciones', async (c) => {
  const t = c.get('tenantId')
  const [activas, ub, olts] = await Promise.all([
    listarOntsActivas(t),
    db.from('ont_ubicaciones').select('olt_id, serial, lat, lng, notas').eq('tenant_id', t),
    db.from('olt_devices').select('id, nombre').eq('tenant_id', t),
  ])
  if (ub.error) throw new HttpError(500, ub.error.message)
  const porClave = new Map((ub.data ?? []).map((u) => [`${u.olt_id}/${u.serial}`, u]))
  const nombres = new Map((olts.data ?? []).map((o) => [o.id, o.nombre]))
  return c.json(activas.map((o) => {
    const u = porClave.get(`${o.olt_id}/${o.serial}`)
    return { ...o, olt_nombre: nombres.get(o.olt_id) ?? null, lat: u?.lat ?? null, lng: u?.lng ?? null, notas: u?.notas ?? null }
  }))
})

/** Fija (upsert) la ubicación de una ONT. La ONT debe existir en el inventario de esa OLT. */
infra.patch('/ont-ubicaciones', async (c) => {
  const t = c.get('tenantId')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const oltId = asStr(b.olt_id, 'OLT', 60), serial = asStr(b.serial, 'Serial', 40)
  const { data: olt } = await db.from('olt_devices').select('id').eq('tenant_id', t).eq('id', oltId).maybeSingle()
  if (!olt) throw new HttpError(404, 'OLT no encontrada')
  const fila: Record<string, unknown> = { tenant_id: t, olt_id: oltId, serial, lat: lat(b.lat), lng: lng(b.lng), updated_at: new Date().toISOString() }
  if (b.notas !== undefined) fila.notas = optStr(b.notas, 500)
  const { data, error } = await db.from('ont_ubicaciones').upsert(fila, { onConflict: 'olt_id,serial' }).select('*').single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

/**
 * Coloca, con un punto al azar alrededor de un centro, toda ONT activa que aún no tiene ubicación (punto de partida para
 * verlas todas en el mapa; luego se corrigen arrastrando cada marcador). El centro lo elige quien opera: no hay uno fijo.
 */
infra.post('/ont-ubicaciones/auto-ubicar', async (c) => {
  const t = c.get('tenantId')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const cLat = lat(b.lat), cLng = lng(b.lng)
  const radio = Number(b.radio_km ?? 3)
  if (!Number.isFinite(radio) || radio <= 0 || radio > 50) throw new HttpError(400, 'Radio inválido (0–50 km)')
  const [activas, ub] = await Promise.all([listarOntsActivas(t), db.from('ont_ubicaciones').select('olt_id, serial').eq('tenant_id', t)])
  const ya = new Set((ub.data ?? []).map((u) => `${u.olt_id}/${u.serial}`))
  const nuevas = activas.filter((o) => !ya.has(`${o.olt_id}/${o.serial}`))
  const dLat = radio / 111, dLng = radio / (111 * Math.max(0.1, Math.cos((cLat * Math.PI) / 180)))
  const filas = nuevas.map((o) => ({ tenant_id: t, olt_id: o.olt_id, serial: o.serial, lat: cLat + (Math.random() * 2 - 1) * dLat, lng: cLng + (Math.random() * 2 - 1) * dLng }))
  if (filas.length) {
    const { error } = await db.from('ont_ubicaciones').upsert(filas, { onConflict: 'olt_id,serial', ignoreDuplicates: true })
    if (error) throw new HttpError(500, error.message)
  }
  return c.json({ ubicadas: filas.length })
})
