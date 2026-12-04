// Topología de red (Fase 10 ampliada): árbol, impacto, capacidad, puertos PON, sitios, rutas de fibra y vínculo cliente→caja.
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { construirArbol, cargarRed, cupoPon, errorBd, impacto, leerOnts, mapaPuertos, ocupacion, usoElemento, type Elemento } from '../lib/infra-topologia.ts'

export const infraTopologia = new Hono<{ Variables: AuthVars }>()
infraTopologia.use('*', requireAuth)
infraTopologia.use('*', requirePermiso('infraestructura'))

const body = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>
const UUID = /^[0-9a-f-]{36}$/i
const uuidOpt = (v: unknown, n: string): string | null => { if (v === null || v === undefined || v === '') return null; const s = String(v); if (!UUID.test(s)) throw new HttpError(400, `${n} inválido`); return s }
const coord = (v: unknown, n: string, max: number): number | null => { if (v === null || v === undefined || v === '') return null; const x = Number(v); if (!Number.isFinite(x) || Math.abs(x) > max) throw new HttpError(400, `${n} inválida`); return x }

infraTopologia.get('/arbol', async (c) => c.json(construirArbol(await cargarRed(c.get('tenantId')))))
infraTopologia.get('/impacto/:tipo/:id', async (c) => c.json(await impacto(c.get('tenantId'), c.req.param('tipo'), c.req.param('id'))))

/** Elementos con su ocupación (para elegir una caja con puertos libres al asignar un cliente). */
infraTopologia.get('/elementos-uso', async (c) => {
  const red = await cargarRed(c.get('tenantId'))
  return c.json(red.elementos.map((e) => ({ id: e.id, nombre: e.nombre, tipo: e.tipo, activo: e.activo, parent_id: e.parent_id, padre: e.parent_id ? red.porId.get(e.parent_id)?.nombre ?? null : null, sitio_id: e.sitio_id, lat: e.lat, lng: e.lng, ...usoElemento(red, e) })).sort((a, b) => a.nombre.localeCompare(b.nombre)))
})

/** Mapa de puertos de un splitter/NAP: qué cliente ocupa cada número. */
infraTopologia.get('/elementos/:id/puertos', async (c) => {
  const { data, error } = await db.from('infra_elementos').select('id, nombre, tipo, activo, sitio_id, parent_id, olt_id, pon_frame, pon_slot, pon_port, capacidad_puertos, spliteo, potencia, lat, lng').eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Elemento no encontrado')
  return c.json(await mapaPuertos(c.get('tenantId'), data as Elemento))
})

// ---------------- Puertos PON ----------------
infraTopologia.get('/capacidad-pon', async (c) => {
  const q = c.req.query()
  if (!q.olt || !UUID.test(q.olt)) throw new HttpError(400, 'OLT inválida')
  return c.json(await cupoPon(c.get('tenantId'), q.olt, asInt(q.frame ?? 0, 'Frame', 0, 64), asInt(q.slot ?? 0, 'Slot', 0, 64), asInt(q.port, 'Puerto', 0, 256)))
})

infraTopologia.get('/puertos-pon', async (c) => {
  const t = c.get('tenantId'); const oltId = c.req.query('olt_id')
  if (oltId && !UUID.test(oltId)) throw new HttpError(400, 'OLT inválida')
  const red = await cargarRed(t)
  const soloOlt = (o: { olt_id: string }) => !oltId || o.olt_id === oltId
  const claves = new Map<string, { olt_id: string; frame: number; slot: number; port: number }>()
  for (const p of red.puertos.filter(soloOlt)) claves.set(`${p.olt_id}:${p.frame}:${p.slot}:${p.port}`, p)
  for (const o of red.onts.filter(soloOlt)) claves.set(`${o.olt_id}:${o.frame}:${o.slot}:${o.port}`, { olt_id: o.olt_id, frame: o.frame, slot: o.slot, port: o.port })
  const nombre = new Map(red.olts.map((o) => [o.id, o.nombre]))
  return c.json([...claves.values()].map((k) => {
    const reg = red.puertos.find((p) => p.olt_id === k.olt_id && p.frame === k.frame && p.slot === k.slot && p.port === k.port)
    const reg2 = red.onts.filter((o) => o.olt_id === k.olt_id && o.frame === k.frame && o.slot === k.slot && o.port === k.port)
    const oc = ocupacion(reg2.length, reg?.capacidad ?? 128)
    const elementos = red.elementos.filter((e) => !e.parent_id && e.olt_id === k.olt_id && (e.pon_frame ?? 0) === k.frame && e.pon_slot === k.slot && e.pon_port === k.port).map((e) => ({ id: e.id, nombre: e.nombre, tipo: e.tipo }))
    return { olt_id: k.olt_id, olt_nombre: nombre.get(k.olt_id) ?? null, frame: k.frame, slot: k.slot, port: k.port, registrado: !!reg, id: reg?.id ?? null,
      capacidad: oc.capacidad, usados: oc.usados, libres: oc.libres, pct: oc.pct, nivel: oc.nivel, en_linea: reg2.filter((o) => o.run_state === 'online').length, fuera_de_linea: reg2.filter((o) => o.run_state === 'offline').length,
      admin_state: reg?.admin_state ?? null, oper_state: reg?.oper_state ?? null, modulo: reg?.modulo ?? null, tx_power_dbm: reg?.tx_power_dbm ?? null, temperatura_c: reg?.temperatura_c ?? null,
      vlan: reg?.vlan ?? null, perfil: reg?.perfil ?? null, notas: reg?.notas ?? null, observado_at: reg?.observado_at ?? null, elementos }
  }).sort((a, b) => (a.olt_nombre ?? '').localeCompare(b.olt_nombre ?? '') || a.frame - b.frame || a.slot - b.slot || a.port - b.port))
})

/** Crea o actualiza (por olt/frame/slot/port) los datos editables de un puerto: capacidad, VLAN, perfil, notas. */
infraTopologia.put('/puertos-pon', async (c) => {
  const t = c.get('tenantId'); const b = await body(c)
  const oltId = uuidOpt(b.olt_id, 'OLT'); if (!oltId) throw new HttpError(400, 'Indica la OLT')
  const { data: olt } = await db.from('olt_devices').select('id').eq('tenant_id', t).eq('id', oltId).maybeSingle()
  if (!olt) throw new HttpError(404, 'OLT no encontrada')
  const fila: Record<string, unknown> = { tenant_id: t, olt_id: oltId, frame: asInt(b.frame ?? 0, 'Frame', 0, 64), slot: asInt(b.slot ?? 0, 'Slot', 0, 64), port: asInt(b.port, 'Puerto', 0, 256) }
  if (b.capacidad !== undefined) {
    const cap = asInt(b.capacidad, 'Capacidad', 1, 1024)
    const usados = (await leerOnts(t, oltId)).filter((o) => o.frame === fila.frame && o.slot === fila.slot && o.port === fila.port).length
    if (cap < usados) throw new HttpError(409, `El puerto ya tiene ${usados} ONUs: no se puede bajar la capacidad a ${cap}`)
    fila.capacidad = cap
  }
  if (b.vlan !== undefined) fila.vlan = b.vlan === null || b.vlan === '' ? null : asInt(b.vlan, 'VLAN', 1, 4094)
  if (b.perfil !== undefined) fila.perfil = optStr(b.perfil, 120)
  if (b.notas !== undefined) fila.notas = optStr(b.notas, 500)
  const { data, error } = await db.from('olt_puertos_pon').upsert(fila, { onConflict: 'olt_id,frame,slot,port' }).select('*').single()
  if (error) throw errorBd(error)
  return c.json(data)
})

// ---------------- OLT → sitio / rack ----------------
infraTopologia.patch('/olts/:id/sitio', async (c) => {
  const t = c.get('tenantId'); const b = await body(c); const cambios: Record<string, unknown> = {}
  if (b.sitio_id !== undefined) {
    const s = uuidOpt(b.sitio_id, 'Sitio')
    if (s) { const { data } = await db.from('infra_sitios').select('id').eq('tenant_id', t).eq('id', s).maybeSingle(); if (!data) throw new HttpError(404, 'Sitio no encontrado') }
    cambios.sitio_id = s
  }
  if (b.rack !== undefined) cambios.rack = optStr(b.rack, 60)
  if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('olt_devices').update(cambios).eq('tenant_id', t).eq('id', c.req.param('id')).select('id, sitio_id, rack').maybeSingle()
  if (error) throw errorBd(error)
  if (!data) throw new HttpError(404, 'OLT no encontrada')
  return c.json(data)
})

// ---------------- Sitios ----------------
const TIPOS_SITIO = ['central', 'pop', 'nodo', 'cabina']
function sitio(b: Record<string, unknown>, parcial: boolean) {
  const o: Record<string, unknown> = {}
  if (!parcial || b.nombre !== undefined) o.nombre = asStr(b.nombre, 'Nombre', 120)
  if (!parcial || b.tipo !== undefined) { const x = String(b.tipo ?? 'pop'); if (!TIPOS_SITIO.includes(x)) throw new HttpError(400, 'Tipo de sitio inválido'); o.tipo = x }
  if (b.direccion !== undefined) o.direccion = optStr(b.direccion, 300)
  if (b.notas !== undefined) o.notas = optStr(b.notas, 1000)
  if (b.zona_id !== undefined) o.zona_id = uuidOpt(b.zona_id, 'Zona')
  if (b.lat !== undefined) o.lat = coord(b.lat, 'Latitud', 90)
  if (b.lng !== undefined) o.lng = coord(b.lng, 'Longitud', 180)
  if ((o.lat == null) !== (o.lng == null) && ('lat' in o || 'lng' in o)) throw new HttpError(400, 'Indica latitud y longitud juntas')
  return o
}
infraTopologia.get('/sitios', async (c) => {
  const red = await cargarRed(c.get('tenantId'))
  return c.json(red.sitios.map((s) => ({ ...s, olts: red.olts.filter((o) => o.sitio_id === s.id).length, elementos: red.elementos.filter((e) => e.sitio_id === s.id).length })).sort((a, b) => a.nombre.localeCompare(b.nombre)))
})
infraTopologia.post('/sitios', async (c) => {
  const { data, error } = await db.from('infra_sitios').insert({ ...sitio(await body(c), false), tenant_id: c.get('tenantId') }).select('*').single()
  if (error) throw errorBd(error)
  return c.json(data, 201)
})
infraTopologia.patch('/sitios/:id', async (c) => {
  const cambios = sitio(await body(c), true)
  if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('infra_sitios').update(cambios).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()
  if (error) throw errorBd(error)
  if (!data) throw new HttpError(404, 'Sitio no encontrado')
  return c.json(data)
})
infraTopologia.delete('/sitios/:id', async (c) => {
  const { error } = await db.from('infra_sitios').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw errorBd(error)
  return c.json({ ok: true })
})

// ---------------- Rutas de fibra ----------------
const TIPOS_RUTA = ['troncal', 'distribucion', 'acometida']
async function existe(t: string, tabla: string, id: string | null, n: string) {
  if (!id) return
  const { data } = await db.from(tabla).select('id').eq('tenant_id', t).eq('id', id).maybeSingle()
  if (!data) throw new HttpError(404, `${n} no encontrado`)
}
async function ruta(t: string, b: Record<string, unknown>, parcial: boolean) {
  const o: Record<string, unknown> = {}
  if (!parcial || b.nombre !== undefined) o.nombre = asStr(b.nombre, 'Nombre', 120)
  if (b.tipo !== undefined) { const x = String(b.tipo); if (!TIPOS_RUTA.includes(x)) throw new HttpError(400, 'Tipo de ruta inválido'); o.tipo = x }
  if (b.hilos !== undefined) o.hilos = b.hilos === null || b.hilos === '' ? null : asInt(b.hilos, 'Hilos', 1, 1152)
  if (b.longitud_m !== undefined) { const x = b.longitud_m === null || b.longitud_m === '' ? null : Number(b.longitud_m); if (x !== null && (!Number.isFinite(x) || x < 0)) throw new HttpError(400, 'Longitud inválida'); o.longitud_m = x }
  if (b.notas !== undefined) o.notas = optStr(b.notas, 1000)
  if (b.puntos !== undefined) {
    const p = b.puntos
    if (!Array.isArray(p) || p.length > 500 || !p.every((x) => Array.isArray(x) && x.length === 2 && Math.abs(Number(x[0])) <= 90 && Math.abs(Number(x[1])) <= 180)) throw new HttpError(400, 'Trazado inválido (lista de [lat, lng], máximo 500 puntos)')
    o.puntos = p.map((x: number[]) => [Number(x[0]), Number(x[1])])
  }
  const extremos = ['desde_sitio_id', 'desde_olt_id', 'desde_elemento_id', 'hasta_sitio_id', 'hasta_elemento_id'] as const
  const tablas: Record<string, string> = { desde_sitio_id: 'infra_sitios', hasta_sitio_id: 'infra_sitios', desde_olt_id: 'olt_devices', desde_elemento_id: 'infra_elementos', hasta_elemento_id: 'infra_elementos' }
  if (!parcial || extremos.some((k) => b[k] !== undefined)) {
    for (const k of extremos) { const id = uuidOpt(b[k], k); o[k] = id; await existe(t, tablas[k]!, id, 'Extremo de la ruta') }
    if (extremos.slice(0, 3).filter((k) => o[k]).length !== 1) throw new HttpError(400, 'La ruta debe tener exactamente un origen (sitio, OLT o elemento)')
    if (extremos.slice(3).filter((k) => o[k]).length !== 1) throw new HttpError(400, 'La ruta debe tener exactamente un destino (sitio o elemento)')
  }
  return o
}
infraTopologia.get('/rutas', async (c) => {
  const { data, error } = await db.from('infra_rutas').select('*').eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})
infraTopologia.post('/rutas', async (c) => {
  const t = c.get('tenantId')
  const { data, error } = await db.from('infra_rutas').insert({ ...(await ruta(t, await body(c), false)), tenant_id: t }).select('*').single()
  if (error) throw errorBd(error)
  return c.json(data, 201)
})
infraTopologia.patch('/rutas/:id', async (c) => {
  const t = c.get('tenantId'); const cambios = await ruta(t, await body(c), true)
  if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('infra_rutas').update(cambios).eq('tenant_id', t).eq('id', c.req.param('id')).select('*').maybeSingle()
  if (error) throw errorBd(error)
  if (!data) throw new HttpError(404, 'Ruta no encontrada')
  return c.json(data)
})
infraTopologia.delete('/rutas/:id', async (c) => {
  const { error } = await db.from('infra_rutas').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw errorBd(error)
  return c.json({ ok: true })
})

// ---------------- Cliente (contrato) → caja/splitter y puerto ----------------
infraTopologia.patch('/contratos/:id/nap', async (c) => {
  const t = c.get('tenantId'); const b = await body(c)
  const contratoId = c.req.param('id')
  const { data: k } = await db.from('contratos').select('id, nap_id').eq('tenant_id', t).eq('id', contratoId).maybeSingle()
  if (!k) throw new HttpError(404, 'Contrato no encontrado')
  const napId = uuidOpt(b.nap_id, 'Caja')
  if (!napId) {
    const { data, error } = await db.from('contratos').update({ nap_id: null, nap_puerto: null }).eq('tenant_id', t).eq('id', contratoId).select('id, nap_id, nap_puerto').single()
    if (error) throw errorBd(error)
    return c.json(data)
  }
  const { data: el } = await db.from('infra_elementos').select('id, nombre, tipo, activo, sitio_id, parent_id, olt_id, pon_frame, pon_slot, pon_port, capacidad_puertos, spliteo, potencia, lat, lng').eq('tenant_id', t).eq('id', napId).maybeSingle()
  if (!el) throw new HttpError(404, 'Caja o splitter no encontrado')
  let puerto: number | null
  if (b.nap_puerto === undefined || b.nap_puerto === null || b.nap_puerto === '') {
    // automático: el primer número libre (sin contar este mismo contrato)
    const mapa = await mapaPuertos(t, el as Elemento)
    puerto = mapa.puertos.find((x) => !x.contrato || x.contrato.id === contratoId)?.puerto ?? null
    if (puerto === null) throw new HttpError(409, `«${el.nombre}» no tiene puertos libres`)
  } else puerto = asInt(b.nap_puerto, 'Puerto', 1, 512)
  const { data, error } = await db.from('contratos').update({ nap_id: napId, nap_puerto: puerto }).eq('tenant_id', t).eq('id', contratoId).select('id, nap_id, nap_puerto').single()
  if (error) throw errorBd(error)
  return c.json(data)
})
