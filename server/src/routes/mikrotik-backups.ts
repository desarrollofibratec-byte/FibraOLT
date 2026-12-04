import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError } from '../lib/errors.ts'
import { getMikrotik } from '../lib/mikrotik.ts'
import { exportarConfig } from '../mikrotik/ssh-export.ts'

export const mikrotikBackups = new Hono<{ Variables: AuthVars }>()
mikrotikBackups.use('*', requireAuth)
mikrotikBackups.use('*', requirePermiso('mikrotik'))

// El contenido NO viaja en el listado, solo metadatos
mikrotikBackups.get('/:deviceId', async (c) => {
  const mk = await getMikrotik(c.get('tenantId'), c.req.param('deviceId'))
  const { data, error } = await db.from('mikrotik_backups').select('id, mikrotik_device_id, tamano_kb, creado_por, created_at')
    .eq('tenant_id', mk.tenant_id).eq('mikrotik_device_id', mk.id).order('created_at', { ascending: false })
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

mikrotikBackups.post('/:deviceId', async (c) => {
  const mk = await getMikrotik(c.get('tenantId'), c.req.param('deviceId'))
  let contenido: string
  try { contenido = await exportarConfig(mk) } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(502, `No se pudo exportar por SSH (${mk.host}:${mk.ssh_port}): ${(e as Error).message}. La API (puerto ${mk.port}) no puede exportar; el SSH del router debe estar accesible.`)
  }
  if (contenido.length < 50) throw new HttpError(502, 'El router devolvió una configuración vacía')
  const tamano = Math.round((Buffer.byteLength(contenido) / 1024) * 10) / 10
  const { data, error } = await db.from('mikrotik_backups')
    .insert({ tenant_id: mk.tenant_id, mikrotik_device_id: mk.id, contenido, tamano_kb: tamano, creado_por: c.get('userId') })
    .select('id, mikrotik_device_id, tamano_kb, created_at').single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data, 201)
})

mikrotikBackups.get('/:deviceId/:id/download', async (c) => {
  const mk = await getMikrotik(c.get('tenantId'), c.req.param('deviceId'))
  const { data } = await db.from('mikrotik_backups').select('contenido, created_at').eq('tenant_id', mk.tenant_id)
    .eq('mikrotik_device_id', mk.id).eq('id', c.req.param('id')).maybeSingle()
  if (!data) throw new HttpError(404, 'Backup no encontrado')
  const nombre = `${mk.nombre.replace(/[^\w.-]+/g, '_')}-config-${String(data.created_at).slice(0, 19).replace(/[:T]/g, '-')}.rsc`
  return new Response(data.contenido, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${nombre}"` } })
})

mikrotikBackups.delete('/:deviceId/:id', async (c) => {
  const mk = await getMikrotik(c.get('tenantId'), c.req.param('deviceId'))
  const { error } = await db.from('mikrotik_backups').delete().eq('tenant_id', mk.tenant_id).eq('mikrotik_device_id', mk.id).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})
