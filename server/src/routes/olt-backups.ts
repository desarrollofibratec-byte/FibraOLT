import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { getOlt, conexion, enablePass } from '../lib/olt.ts'
import { HttpError } from '../lib/errors.ts'
import { huaweiLeer, limpiarPaginacion } from '../ssh/huawei-client.ts'
import { vsolLeer } from '../ssh/vsol-client.ts'
import { runZteCommands, zcmd } from '../ssh/zte-client.ts'

export const oltBackups = new Hono<{ Variables: AuthVars }>()
oltBackups.use('*', requireAuth)
oltBackups.use('*', requirePermiso('olt'))

oltBackups.get('/:oltId', async (c) => {
  const t = c.get('tenantId')
  const { data, error } = await db.from('olt_backups').select('id, olt_id, tamano_kb, creado_por, created_at')
    .eq('tenant_id', t).eq('olt_id', c.req.param('oltId')).order('created_at', { ascending: false })
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

/** Configuración en ejecución de la OLT, según la marca (lectura: no modifica nada en el equipo) */
async function leerConfig(olt: Awaited<ReturnType<typeof getOlt>>): Promise<string> {
  const T = 120_000
  if (olt.brand === 'huawei') {
    const [r] = await huaweiLeer(conexion(olt), [{ send: 'display current-configuration | no-more', timeoutMs: T }], T)
    return r?.salida ?? ''
  }
  if (olt.brand === 'vsol') {
    const [r] = await vsolLeer({ ...conexion(olt), enablePass: enablePass(olt) }, [{ send: 'show running-config', timeoutMs: T }], T)
    return r?.salida ?? ''
  }
  const r = await runZteCommands({ ...conexion(olt), enablePass: enablePass(olt) }, [{ send: zcmd.showRun, timeoutMs: T }], { configMode: false, timeoutMs: T })
  return r[0]?.salida ?? ''
}

/** pedir backup → SSH/Telnet → limpiar paginación → calcular tamaño → insertar (04 §4.12) */
oltBackups.post('/:oltId', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('oltId'))
  const contenido = limpiarPaginacion(await leerConfig(olt))
  if (contenido.length < 50) throw new HttpError(502, 'La OLT devolvió una configuración vacía')
  const tamano = Math.round((Buffer.byteLength(contenido) / 1024) * 10) / 10
  const { data, error } = await db.from('olt_backups')
    .insert({ tenant_id: t, olt_id: olt.id, contenido, tamano_kb: tamano, creado_por: c.get('userId') })
    .select('id, olt_id, tamano_kb, created_at').single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data, 201)
})

oltBackups.get('/:oltId/:id/download', async (c) => {
  const { data } = await db.from('olt_backups').select('contenido, created_at').eq('tenant_id', c.get('tenantId'))
    .eq('olt_id', c.req.param('oltId')).eq('id', c.req.param('id')).maybeSingle()
  if (!data) throw new HttpError(404, 'Backup no encontrado')
  const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'))
  const nombre = `${olt.nombre.replace(/[^\w.-]+/g, '_')}-config-${String(data.created_at).slice(0, 19).replace(/[:T]/g, '-')}.txt`
  return new Response(data.contenido, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${nombre}"` } })
})

oltBackups.delete('/:oltId/:id', async (c) => {
  const { error } = await db.from('olt_backups').delete().eq('tenant_id', c.get('tenantId')).eq('olt_id', c.req.param('oltId')).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})
