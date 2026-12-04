// Zonas, planes y modelos de ONT: catálogos simples cargados una vez por sesión.
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'

export const catalogos = new Hono<{ Variables: AuthVars }>()
catalogos.use('*', requireAuth)
catalogos.use('*', requirePermiso('clientes'))

function crud(path: string, table: string, validar: (b: Record<string, unknown>) => Record<string, unknown>, orden: string) {
  catalogos.get(path, async (c) => {
    const { data, error } = await db.from(table).select('*').eq('tenant_id', c.get('tenantId')).order(orden)
    if (error) throw new HttpError(500, error.message)
    return c.json(data)
  })
  catalogos.post(path, async (c) => {
    const datos = validar((await c.req.json().catch(() => ({}))) as Record<string, unknown>)
    const { data, error } = await db.from(table).insert({ ...datos, tenant_id: c.get('tenantId') }).select('*').single()
    if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.message)
    return c.json(data, 201)
  })
  catalogos.patch(`${path}/:id`, async (c) => {
    const datos = validar((await c.req.json().catch(() => ({}))) as Record<string, unknown>)
    const { data, error } = await db.from(table).update(datos).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()
    if (error) throw new HttpError(500, error.message)
    if (!data) throw new HttpError(404, 'No encontrado')
    return c.json(data)
  })
  catalogos.delete(`${path}/:id`, async (c) => {
    const { error } = await db.from(table).delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
    if (error) throw new HttpError(500, error.message)
    return c.json({ ok: true })
  })
}

crud('/zonas', 'zonas', (b) => ({ nombre: asStr(b.nombre, 'Nombre', 100), descripcion: optStr(b.descripcion, 300) }), 'nombre')

crud('/planes', 'planes', (b) => ({
  nombre: asStr(b.nombre, 'Nombre', 100),
  velocidad_bajada_mbps: asInt(b.velocidad_bajada_mbps, 'Bajada (Mbps)', 1, 100_000),
  velocidad_subida_mbps: asInt(b.velocidad_subida_mbps, 'Subida (Mbps)', 1, 100_000),
  precio_mensual: Number.isFinite(Number(b.precio_mensual)) && Number(b.precio_mensual) >= 0 ? Number(b.precio_mensual) : (() => { throw new HttpError(400, 'Precio inválido') })(),
  activo: b.activo === undefined ? true : !!b.activo,
  olt_speed_profile_id: optStr(b.olt_speed_profile_id, 40),
}), 'precio_mensual')

crud('/ont-models', 'ont_models', (b) => ({
  nombre: asStr(b.nombre, 'Nombre', 100), fabricante: optStr(b.fabricante, 100),
  puertos_eth: asInt(b.puertos_eth ?? 1, 'Puertos ETH', 0, 32), wifi: !!b.wifi, catv: !!b.catv,
}), 'nombre')
