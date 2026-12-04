import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr, cliSafe } from '../lib/errors.ts'
import { getOlt, conexion, enablePass, publicOlt, type OltRow } from '../lib/olt.ts'
import { huaweiLeer, limpiarPaginacion } from '../ssh/huawei-client.ts'
import { vsolLeer } from '../ssh/vsol-client.ts'
import { runZteCommands } from '../ssh/zte-client.ts'

export const oltDevices = new Hono<{ Variables: AuthVars }>()
oltDevices.use('*', requireAuth)
oltDevices.use('*', requirePermiso('olt'))

const BRANDS = ['huawei', 'vsol', 'zte']

function validar(b: Record<string, unknown>, parcial: boolean) {
  const o: Record<string, unknown> = {}
  const set = (k: string, f: () => unknown) => { if (!parcial || b[k] !== undefined) o[k] = f() }
  set('nombre', () => asStr(b.nombre, 'Nombre', 100))
  set('host', () => cliSafe(asStr(b.host, 'Host', 120), 'Host'))
  set('brand', () => { if (!BRANDS.includes(String(b.brand))) throw new HttpError(400, 'Marca inválida'); return b.brand })
  set('protocol', () => { const p = String(b.protocol ?? 'ssh'); if (!['ssh', 'telnet'].includes(p)) throw new HttpError(400, 'Protocolo inválido'); return p })
  set('ssh_port', () => asInt(b.ssh_port ?? (b.protocol === 'telnet' ? 23 : 22), 'Puerto', 1, 65535))
  set('username', () => asStr(b.username, 'Usuario', 100))
  set('zona', () => optStr(b.zona, 100))
  set('snmp_community', () => asStr(b.snmp_community ?? 'public', 'Comunidad SNMP', 100))
  set('snmp_version', () => { const v = String(b.snmp_version ?? '2c'); if (!['1', '2c'].includes(v)) throw new HttpError(400, 'Versión SNMP inválida'); return v })
  // password solo si viene (en edición, vacío = no cambiar)
  if (typeof b.password === 'string' && b.password) o.password = b.password
  else if (!parcial) throw new HttpError(400, 'Contraseña obligatoria')
  return o
}

const COLUMNAS = 'id, tenant_id, nombre, host, brand, protocol, ssh_port, username, zona, extra_params, snmp_community, snmp_version, cpu_percent, memoria_percent, temperatura_c, uptime_texto, firmware_version, last_test_ok, last_test_at, created_at'

oltDevices.get('/', async (c) => {
  const { data, error } = await db.from('olt_devices').select(COLUMNAS).eq('tenant_id', c.get('tenantId')).order('nombre')
  if (error) throw new HttpError(500, error.message)
  return c.json((data ?? []).map((d) => publicOlt(d as Record<string, unknown>)))
})

oltDevices.get('/:id', async (c) => c.json(publicOlt(await getOlt(c.get('tenantId'), c.req.param('id')))))

/** extra_params: enable_pass (V-SOL/ZTE) y pon_ports (V-SOL). Se fusiona sin pisar lo existente. */
function extra(b: Record<string, unknown>, previo: Record<string, unknown> = {}) {
  const e = { ...previo }
  if (typeof b.enable_pass === 'string' && b.enable_pass) e.enable_pass = b.enable_pass
  if (b.pon_ports !== undefined && b.pon_ports !== '') e.pon_ports = asInt(b.pon_ports, 'Puertos PON', 1, 64)
  return e
}

/** Prueba la conexión real con los datos del formulario, SIN guardar nada. Si trae id y la contraseña va vacía, usa la guardada. */
async function sondearDatos(b: Record<string, unknown>, previo?: OltRow) {
  const v = validar(b, !!previo)
  const ep = extra(b, previo?.extra_params ?? {})
  const fila = { ...(previo ?? {}), ...v, extra_params: ep } as unknown as OltRow
  if (!fila.password) throw new HttpError(400, 'Contraseña obligatoria')
  const inicio = Date.now()
  try { await sondear(fila) } catch (e) { return { ok: false, mensaje: (e as Error).message, ms: Date.now() - inicio } }
  return { ok: true, mensaje: `Conexión ${fila.protocol === 'telnet' ? 'Telnet' : 'SSH'} correcta`, ms: Date.now() - inicio }
}

oltDevices.post('/probar', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const previo = typeof b.id === 'string' && b.id ? await getOlt(c.get('tenantId'), b.id) : undefined
  return c.json(await sondearDatos(b, previo))
})

/** Una OLT que no responde NO se guarda: la conexión se verifica en el servidor, no solo en el navegador. */
oltDevices.post('/', async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const datos = validar(b, false)
  const r = await sondearDatos(b)
  if (!r.ok) throw new HttpError(422, `No se guardó: no se pudo conectar a la OLT. ${r.mensaje}`)
  const { data, error } = await db.from('olt_devices').insert({ ...datos, extra_params: extra(b), tenant_id: c.get('tenantId'), last_test_ok: true, last_test_at: new Date().toISOString() }).select(COLUMNAS).single()
  if (error) throw new HttpError(500, error.message)
  return c.json(publicOlt(data as Record<string, unknown>), 201)
})

oltDevices.patch('/:id', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('id'))
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const datos = validar(b, true)
  datos.extra_params = extra(b, olt.extra_params ?? {})
  // Si cambia algo que afecta la conexión, se vuelve a probar antes de guardar
  const clave = ['host', 'ssh_port', 'protocol', 'username', 'password', 'brand']
  const cambia = clave.some((k) => datos[k] !== undefined && datos[k] !== olt[k]) || (b.enable_pass !== undefined && b.enable_pass !== '')
  if (cambia) {
    const r = await sondearDatos(b, olt)
    if (!r.ok) throw new HttpError(422, `No se guardó: no se pudo conectar a la OLT. ${r.mensaje}`)
    datos.last_test_ok = true; datos.last_test_at = new Date().toISOString()
  }
  const { data, error } = await db.from('olt_devices').update(datos).eq('tenant_id', t).eq('id', olt.id).select(COLUMNAS).single()
  if (error) throw new HttpError(500, error.message)
  return c.json(publicOlt(data as Record<string, unknown>))
})

oltDevices.delete('/:id', async (c) => {
  const { error } = await db.from('olt_devices').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})

async function sondear(o: OltRow): Promise<string> {
  if (o.brand === 'huawei') {
    const [r] = await huaweiLeer(conexion(o), ['display version'], 20_000)
    return r?.salida ?? ''
  }
  if (o.brand === 'vsol') {
    const [r] = await vsolLeer({ ...conexion(o), enablePass: enablePass(o) }, ['show version'], 20_000)
    return r?.salida ?? ''
  }
  const r = await runZteCommands({ ...conexion(o), enablePass: enablePass(o) }, ['show version'], { configMode: false, timeoutMs: 20_000 })
  return r[0]?.salida ?? ''
}

/** Prueba de conectividad SSH: abre una sesión real y guarda el resultado */
oltDevices.post('/:id/test', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('id'))
  const inicio = Date.now()
  let ok = false, mensaje = ''
  try { await sondear(olt); ok = true; mensaje = `Conexión ${olt.protocol === 'telnet' ? 'Telnet' : 'SSH'} correcta` }
  catch (e) { mensaje = (e as Error).message }
  await db.from('olt_devices').update({ last_test_ok: ok, last_test_at: new Date().toISOString() }).eq('id', olt.id).eq('tenant_id', t)
  return c.json({ ok, mensaje, ms: Date.now() - inicio })
})

/** Solo Huawei: configuración completa actual */
oltDevices.get('/:id/config-actual', async (c) => {
  const olt = await getOlt(c.get('tenantId'), c.req.param('id'), 'huawei')
  const [r] = await huaweiLeer(conexion(olt), [{ send: 'display current-configuration | no-more', timeoutMs: 90_000 }], 90_000)
  return c.json({ contenido: limpiarPaginacion(r?.salida ?? '') })
})
