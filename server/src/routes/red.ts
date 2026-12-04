import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, type AuthVars } from '../middleware/auth.ts'
import { HttpError } from '../lib/errors.ts'

export const red = new Hono<{ Variables: AuthVars }>()
red.use('*', requireAuth)

/** Estado de todos los equipos de red + últimos eventos. Liviano: se consulta cada 30 s desde cualquier pantalla. */
red.get('/estado', async (c) => {
  const t = c.get('tenantId')
  // Nunca `select *`: no se tocan columnas con credenciales
  const cols = 'id, nombre, host, monitor_ok, monitor_at, monitor_desde, monitor_error'
  const [olts, mks, ev] = await Promise.all([
    db.from('olt_devices').select(`${cols}, brand`).eq('tenant_id', t).order('nombre'),
    db.from('mikrotik_devices').select(cols).eq('tenant_id', t).order('nombre'),
    db.from('alertas_red').select('id, tipo, equipo_id, nombre, host, evento, detalle, created_at').eq('tenant_id', t).order('created_at', { ascending: false }).limit(20),
  ])
  const err = [olts, mks, ev].find((r) => r.error)?.error
  if (err) throw new HttpError(500, err.message)

  const estado = (ok: boolean | null) => (ok === true ? 'online' : ok === false ? 'offline' : 'desconocido')
  const equipos = [
    ...(olts.data ?? []).map((o) => ({ tipo: 'olt' as const, id: o.id, nombre: o.nombre, host: o.host, marca: o.brand, estado: estado(o.monitor_ok), desde: o.monitor_desde, ultimo_chequeo: o.monitor_at, error: o.monitor_error })),
    ...(mks.data ?? []).map((m) => ({ tipo: 'mikrotik' as const, id: m.id, nombre: m.nombre, host: m.host, marca: null, estado: estado(m.monitor_ok), desde: m.monitor_desde, ultimo_chequeo: m.monitor_at, error: m.monitor_error })),
  ]
  const resumen = {
    total: equipos.length,
    online: equipos.filter((e) => e.estado === 'online').length,
    offline: equipos.filter((e) => e.estado === 'offline').length,
    desconocido: equipos.filter((e) => e.estado === 'desconocido').length,
  }
  return c.json({ generado_en: new Date().toISOString(), resumen, equipos, eventos: ev.data ?? [] })
})
