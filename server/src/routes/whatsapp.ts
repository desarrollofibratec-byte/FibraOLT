import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError } from '../lib/errors.ts'
import { estadoWhatsapp, detenerWhatsapp, iniciarWhatsapp, reiniciarWhatsapp } from '../lib/whatsapp.ts'

export const whatsapp = new Hono<{ Variables: AuthVars }>()
whatsapp.use('*', requireAuth)
whatsapp.use('*', requirePermiso('whatsapp'))

whatsapp.get('/status', (c) => c.json(estadoWhatsapp()))

/** Inicia la conexión (muestra el QR si no hay sesión vinculada). */
whatsapp.post('/start', async (c) => { await iniciarWhatsapp(); return c.json(estadoWhatsapp()) })
whatsapp.post('/stop', async (c) => { await detenerWhatsapp(); return c.json(estadoWhatsapp()) })
/** Reinicia; con { borrarSesion: true } olvida las credenciales y pide un QR nuevo. */
whatsapp.post('/restart', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { borrarSesion?: unknown }
  await reiniciarWhatsapp(b.borrarSesion === true)
  return c.json(estadoWhatsapp())
})

whatsapp.get('/conversaciones', async (c) => {
  const t = c.get('tenantId')
  const { data: convs, error } = await db.from('whatsapp_conversaciones').select('id, telefono, estado, requiere_atencion, actualizado_at, clientes(id, nombre_completo)').eq('tenant_id', t).order('actualizado_at', { ascending: false }).limit(100)
  if (error) throw new HttpError(500, error.message)
  const tels = (convs ?? []).map((x) => x.telefono)
  const ult = new Map<string, { texto: string | null; direccion: string; created_at: string }>()
  if (tels.length) {
    const { data: ms } = await db.from('whatsapp_mensajes').select('telefono, texto, direccion, created_at').eq('tenant_id', t).in('telefono', tels).order('created_at', { ascending: false }).limit(1000)
    for (const m of ms ?? []) if (!ult.has(m.telefono)) ult.set(m.telefono, m)
  }
  return c.json((convs ?? []).map((x) => ({ ...x, ultimo_mensaje: ult.get(x.telefono) ?? null })))
})

whatsapp.get('/conversaciones/:telefono/mensajes', async (c) => {
  const { data, error } = await db.from('whatsapp_mensajes').select('id, direccion, texto, created_at').eq('tenant_id', c.get('tenantId')).eq('telefono', c.req.param('telefono')).order('created_at', { ascending: false }).limit(100)
  if (error) throw new HttpError(500, error.message)
  return c.json((data ?? []).reverse())
})

/** Marca la conversación como atendida (sale de la bandeja de "requiere atención"). */
whatsapp.post('/conversaciones/:id/atendida', async (c) => {
  const { error } = await db.from('whatsapp_conversaciones').update({ requiere_atencion: false }).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})
