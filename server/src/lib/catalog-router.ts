// Fábrica de CRUD de catálogos por OLT: GET /:oltId, POST /:oltId, DELETE /:oltId/:id.
// Cada marca decide si "crear/borrar" también ejecuta comandos SSH en el equipo.
import { Hono } from 'hono'
import { supabaseAdmin as db } from './supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { getOlt, type Brand, type OltRow } from './olt.ts'
import { HttpError } from './errors.ts'

interface Opts {
  table: string
  brand: Brand
  orderBy?: string
  /** Valida el body y devuelve las columnas a insertar (sin tenant_id/olt_id) */
  validar: (body: Record<string, unknown>, olt: OltRow) => Record<string, unknown>
  /** Ejecuta el alta en el equipo (opcional). Si lanza, no se guarda en BD. */
  crear?: (olt: OltRow, datos: Record<string, unknown>) => Promise<void>
  borrar?: (olt: OltRow, fila: Record<string, unknown>) => Promise<void>
  /** Columnas sensibles a ocultar en las respuestas */
  ocultar?: string[]
}

export function catalogRouter(o: Opts) {
  const r = new Hono<{ Variables: AuthVars }>()
  r.use('*', requireAuth)
  r.use('*', requirePermiso('olt'))
  const limpiar = (row: Record<string, unknown>) => {
    const c = { ...row }
    for (const k of o.ocultar ?? []) delete c[k]
    return c
  }

  r.get('/:oltId', async (c) => {
    const t = c.get('tenantId')
    await getOlt(t, c.req.param('oltId'), o.brand)
    const { data, error } = await db.from(o.table).select('*').eq('tenant_id', t).eq('olt_id', c.req.param('oltId'))
      .order(o.orderBy ?? 'created_at', { ascending: true, nullsFirst: false })
    if (error) throw new HttpError(500, error.message)
    return c.json((data ?? []).map((x) => limpiar(x as Record<string, unknown>)))
  })

  r.post('/:oltId', async (c) => {
    const t = c.get('tenantId')
    const olt = await getOlt(t, c.req.param('oltId'), o.brand)
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const datos = o.validar(body, olt)
    if (o.crear) await o.crear(olt, datos)
    const { data, error } = await db.from(o.table).insert({ ...datos, tenant_id: t, olt_id: olt.id }).select('*').single()
    if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Ya existe un elemento con ese identificador en esta OLT' : error.message)
    return c.json(limpiar(data as Record<string, unknown>), 201)
  })

  r.delete('/:oltId/:id', async (c) => {
    const t = c.get('tenantId')
    const olt = await getOlt(t, c.req.param('oltId'), o.brand)
    const { data: fila } = await db.from(o.table).select('*').eq('tenant_id', t).eq('olt_id', olt.id).eq('id', c.req.param('id')).maybeSingle()
    if (!fila) throw new HttpError(404, 'No encontrado')
    if (o.borrar) await o.borrar(olt, fila as Record<string, unknown>)
    const { error } = await db.from(o.table).delete().eq('id', fila.id).eq('tenant_id', t)
    if (error) throw new HttpError(500, error.message)
    return c.json({ ok: true })
  })
  return r
}
