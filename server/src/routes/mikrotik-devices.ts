import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr } from '../lib/errors.ts'
import { getMikrotik, MK_COLUMNAS, type MkRow } from '../lib/mikrotik.ts'
import { conMikrotik, leer, type MkCreds } from '../mikrotik/client.ts'

export const mikrotikDevices = new Hono<{ Variables: AuthVars }>()
mikrotikDevices.use('*', requireAuth)
mikrotikDevices.use('*', requirePermiso('mikrotik'))

function coord(v: unknown, nombre: string, min: number, max: number): number | null {
  if (v === undefined || v === null || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${nombre} inválida`)
  return n
}

function validar(b: Record<string, unknown>, parcial: boolean) {
  const o: Record<string, unknown> = {}
  const set = (k: string, f: () => unknown) => { if (!parcial || b[k] !== undefined) o[k] = f() }
  set('nombre', () => asStr(b.nombre, 'Nombre', 100))
  set('host', () => {
    const h = asStr(b.host, 'Host', 120)
    if (!/^[A-Za-z0-9.\-:]+$/.test(h)) throw new HttpError(400, 'Host inválido')
    return h
  })
  set('use_tls', () => b.use_tls === true || b.use_tls === 'true')
  set('port', () => asInt(b.port ?? (b.use_tls === true ? 8729 : 8728), 'Puerto', 1, 65535))
  set('ssh_port', () => asInt(b.ssh_port ?? 22, 'Puerto SSH', 1, 65535))
  set('username', () => asStr(b.username, 'Usuario', 100))
  set('lat', () => coord(b.lat, 'Latitud', -90, 90))
  set('lng', () => coord(b.lng, 'Longitud', -180, 180))
  // password solo si viene (en edición, vacío = no cambiar)
  if (typeof b.password === 'string' && b.password) o.password = b.password
  else if (!parcial) throw new HttpError(400, 'Contraseña obligatoria')
  return o
}

/** Prueba real contra el router: abre sesión y pide la identidad. Nunca cuelga (conTimeout). */
async function sondear(c: MkCreds): Promise<string> {
  return conMikrotik(c, async (api) => (await leer(api, '/system/identity/print'))[0]?.name ?? '')
}

async function sondearDatos(b: Record<string, unknown>, previo?: MkRow) {
  const v = validar(b, !!previo)
  const fila = { ...(previo ?? {}), ...v } as unknown as MkRow
  if (!fila.password) throw new HttpError(400, 'Contraseña obligatoria')
  const inicio = Date.now()
  try {
    const identidad = await sondear(fila)
    return { ok: true, mensaje: `Conexión correcta${identidad ? ` — identidad: ${identidad}` : ''}`, ms: Date.now() - inicio }
  } catch (e) {
    return { ok: false, mensaje: (e as Error).message, ms: Date.now() - inicio }
  }
}

mikrotikDevices.get('/', async (c) => {
  const { data, error } = await db.from('mikrotik_devices').select(MK_COLUMNAS).eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message)
  return c.json(data ?? [])
})

// Probar con los datos del formulario SIN guardar (si trae id y contraseña vacía, usa la guardada)
mikrotikDevices.post('/probar', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const previo = typeof b.id === 'string' && b.id ? await getMikrotik(c.get('tenantId'), b.id) : undefined
  return c.json(await sondearDatos(b, previo))
})

mikrotikDevices.get('/:id', async (c) => {
  const { data, error } = await db.from('mikrotik_devices').select(MK_COLUMNAS).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'MikroTik no encontrado')
  return c.json(data)
})

// Un router que no responde NO se guarda (igual que las OLT)
mikrotikDevices.post('/', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const datos = validar(b, false)
  const r = await sondearDatos(b)
  if (!r.ok) throw new HttpError(422, `No se guardó: no se pudo conectar al MikroTik. ${r.mensaje}`)
  const { data, error } = await db.from('mikrotik_devices')
    .insert({ ...datos, tenant_id: c.get('tenantId'), last_test_ok: true, last_test_at: new Date().toISOString() })
    .select(MK_COLUMNAS).single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data, 201)
})

mikrotikDevices.patch('/:id', async (c) => {
  const t = c.get('tenantId')
  const mk = await getMikrotik(t, c.req.param('id'))
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const datos = validar(b, true)
  const clave = ['host', 'port', 'username', 'password', 'use_tls'] as const
  const cambia = clave.some((k) => datos[k] !== undefined && datos[k] !== mk[k])
  if (cambia) {
    const r = await sondearDatos(b, mk)
    if (!r.ok) throw new HttpError(422, `No se guardó: no se pudo conectar al MikroTik. ${r.mensaje}`)
    datos.last_test_ok = true; datos.last_test_at = new Date().toISOString()
  }
  const { data, error } = await db.from('mikrotik_devices').update(datos).eq('tenant_id', t).eq('id', mk.id).select(MK_COLUMNAS).single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data)
})

mikrotikDevices.delete('/:id', async (c) => {
  const { error } = await db.from('mikrotik_devices').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})

mikrotikDevices.post('/:id/test', async (c) => {
  const t = c.get('tenantId')
  const mk = await getMikrotik(t, c.req.param('id'))
  const inicio = Date.now()
  let ok = false, mensaje = ''
  try { const id = await sondear(mk); ok = true; mensaje = `Conexión correcta${id ? ` — identidad: ${id}` : ''}` }
  catch (e) { mensaje = (e as Error).message }
  await db.from('mikrotik_devices').update({ last_test_ok: ok, last_test_at: new Date().toISOString() }).eq('id', mk.id).eq('tenant_id', t)
  return c.json({ ok, mensaje, ms: Date.now() - inicio })
})

