import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, optStr } from '../lib/errors.ts'
import { firmwareUpgrade, getDevice, listAllDevices, listFaults, listFiles, listTasks, rebootDevice, refreshDevice, type NbiDevice } from '../lib/genieacs.ts'
import { enServidor, enSrv, listarServidores } from '../lib/acs-servidores.ts'
import { cambiarWifi } from '../lib/wifi.ts'
import { candidatosSerialGpon } from '../lib/ont-serial.ts'
import { estadoInform, resumir, val } from '../lib/tr069-params.ts'
import { RANGOS, calcularSerie, type Rango } from '../lib/bandwidth.ts'

export const tr069Devices = new Hono<{ Variables: AuthVars }>()
tr069Devices.use('*', requireAuth)
tr069Devices.use('*', requirePermiso('tr069'))

const COLS = 'id, acs_id, genieacs_id, cpe_oui, cpe_product_class, cpe_serial, contrato_id, notes, updated_at, contratos(id, numero, clientes(id, nombre_completo))'
// Lista: solo hojas habituales (IP WAN y SSID principal); el detalle sí trae todo
const PROYECCION_LISTA = [
  '_id', '_lastInform', '_deviceId._Manufacturer',
  'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress',
  'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress',
  'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID', 'Device.WiFi.SSID.1.SSID',
].join(',')

type Fila = { id: string; acs_id: string | null; genieacs_id: string; cpe_oui: string | null; cpe_product_class: string | null; cpe_serial: string; contrato_id: string | null; notes: string | null; updated_at: string; contratos: unknown }

async function fila(t: string, id: string): Promise<Fila> {
  const { data, error } = await db.from('tr069_devices').select(COLS).eq('tenant_id', t).eq('id', id).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Dispositivo TR-069 no encontrado')
  return data as unknown as Fila
}

/** Dispositivo en vivo desde la NBI; si el ACS no responde, 502 con mensaje claro. */
const enAcs = <T>(f: Fila, fn: () => Promise<T>) => enServidor(f.acs_id, fn)
async function enVivo(f: Fila): Promise<NbiDevice> {
  const d = await enAcs(f, () => getDevice(f.genieacs_id))
  if (!d) throw new HttpError(404, 'El dispositivo ya no existe en GenieACS (¿se eliminó del ACS?)')
  return d
}

const lista = (f: Fila, d?: NbiDevice) => ({
  id: f.id, genieacs_id: f.genieacs_id, serial: f.cpe_serial, oui: f.cpe_oui, product_class: f.cpe_product_class, notes: f.notes, contrato: f.contratos ?? null,
  fabricante: d?._deviceId?._Manufacturer ?? null,
  acs_id: f.acs_id, ultimo_inform: d?._lastInform ?? null,
  estado: d ? estadoInform(d._lastInform) : null, // null = sin datos en vivo (ACS caído)
  ip_wan: d ? [val(d, 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ExternalIPAddress'), val(d, 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ExternalIPAddress')].find((x) => x && x !== '0.0.0.0') ?? null : null,
  ssid: d ? val(d, 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID') ?? val(d, 'Device.WiFi.SSID.1.SSID') ?? null : null,
})

/** Lista: caché de Supabase + NBI en vivo. Si el ACS está caído, modo caché (acs_online=false) en vez de romperse. */
tr069Devices.get('/', async (c) => {
  const t = c.get('tenantId')
  const { data, error } = await db.from('tr069_devices').select(COLS).eq('tenant_id', t).order('updated_at', { ascending: false }).limit(5000)
  if (error) throw new HttpError(500, error.message)
  const filas = (data ?? []) as unknown as Fila[]
  // Consulta cada servidor ACS (el principal y los registrados): uno caído no tapa a los demás
  const servidores = (await listarServidores(t, true))
  const estados: { id: string | null; nombre: string; online: boolean }[] = []
  const todos = new Map<string, NbiDevice>()
  await Promise.all(servidores.map(async (s) => {
    try { for (const d of await enSrv(s, () => listAllDevices(PROYECCION_LISTA))) todos.set(d._id, d); estados.push({ id: s.id, nombre: s.nombre, online: true }) } catch { estados.push({ id: s.id, nombre: s.nombre, online: false }) }
  }))
  const vivos: Map<string, NbiDevice> | null = estados.some((e) => e.online) ? todos : null
  const conocidos = new Set(filas.map((f) => f.genieacs_id))
  return c.json({
    acs_online: vivos !== null, acs_estados: estados,
    sin_sincronizar: vivos ? [...vivos.keys()].filter((k) => !conocidos.has(k)).length : 0,
    dispositivos: filas.map((f) => lista(f, vivos?.get(f.genieacs_id))),
  })
})

/** Búsqueda por serial GPON (hex de la OLT o ya decodificado por el CPE). 404 limpio si no hay gestión TR-069. */
tr069Devices.get('/by-serial/:serial', async (c) => {
  const t = c.get('tenantId')
  const candidatos = candidatosSerialGpon(c.req.param('serial'))
  if (!candidatos.length) throw new HttpError(404, 'Sin gestión TR-069')
  const { data, error } = await db.from('tr069_devices').select(COLS).eq('tenant_id', t).in('cpe_serial', candidatos).limit(1)
  if (error) throw new HttpError(500, error.message)
  const f = (data?.[0] ?? null) as unknown as Fila | null
  if (!f) throw new HttpError(404, 'Sin gestión TR-069')
  return c.json(lista(f))
})

tr069Devices.get('/:id', async (c) => {
  const f = await fila(c.get('tenantId'), c.req.param('id'))
  try {
    const d = await enVivo(f)
    return c.json({ ...lista(f, d), en_vivo: true, detalle: resumir(d) })
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) throw e
    return c.json({ ...lista(f), en_vivo: false, aviso: (e as Error).message, detalle: null })
  }
})

tr069Devices.patch('/:id', async (c) => {
  const t = c.get('tenantId')
  await fila(t, c.req.param('id'))
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const cambios: Record<string, unknown> = {}
  if (b.notes !== undefined) cambios.notes = optStr(b.notes, 1000)
  if (b.contrato_id !== undefined) {
    const cid = optStr(b.contrato_id, 40)
    if (cid) {
      const { data } = await db.from('contratos').select('id').eq('tenant_id', t).eq('id', cid).maybeSingle()
      if (!data) throw new HttpError(404, 'Contrato no encontrado')
    }
    cambios.contrato_id = cid
  }
  if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('tr069_devices').update(cambios).eq('tenant_id', t).eq('id', c.req.param('id')).select(COLS).single()
  if (error) throw new HttpError(error.code === '23505' ? 409 : 500, error.code === '23505' ? 'Ese contrato ya tiene otro dispositivo TR-069 vinculado' : error.message)
  return c.json(lista(data as unknown as Fila))
})

// ---------------- Cambios remotos (SetParameterValues / Reboot vía la NBI) ----------------

tr069Devices.post('/:id/wifi', async (c) => {
  const f = await fila(c.get('tenantId'), c.req.param('id'))
  const b = (await c.req.json().catch(() => ({}))) as { ssid?: unknown; password?: unknown; radio?: unknown }
  const ssid = b.ssid === undefined || b.ssid === '' ? null : String(b.ssid)
  const password = b.password === undefined || b.password === '' ? null : String(b.password)
  return c.json(await enAcs(f, () => cambiarWifi(f.genieacs_id, ssid, password, b.radio === undefined || b.radio === '' ? undefined : Number(b.radio))))
})

tr069Devices.post('/:id/reboot', async (c) => { const f = await fila(c.get('tenantId'), c.req.param('id')); return c.json(await enAcs(f, () => rebootDevice(f.genieacs_id))) })

/** Fuerza una sesión TR-069 para refrescar todos los parámetros. */
tr069Devices.post('/:id/refresh', async (c) => { const f = await fila(c.get('tenantId'), c.req.param('id')); return c.json(await enAcs(f, () => refreshDevice(f.genieacs_id))) })

tr069Devices.post('/:id/firmware', async (c) => {
  const f = await fila(c.get('tenantId'), c.req.param('id'))
  const b = (await c.req.json().catch(() => ({}))) as { archivo?: unknown }
  const archivo = typeof b.archivo === 'string' ? b.archivo : ''
  if (!(await enAcs(f, () => listFiles())).some((x) => x._id === archivo && (x.metadata?.fileType ?? '').startsWith('1 '))) throw new HttpError(400, 'Firmware no encontrado en el ACS')
  return c.json(await enAcs(f, () => firmwareUpgrade(f.genieacs_id, archivo)))
})

/** Tareas aún en cola del dispositivo (el frontend hace polling cada 15 s hasta que desaparezca la suya). */
tr069Devices.get('/:id/pendientes', async (c) => { const f = await fila(c.get('tenantId'), c.req.param('id')); return c.json(await enAcs(f, () => listTasks(f.genieacs_id))) })
tr069Devices.get('/:id/faults', async (c) => { const f = await fila(c.get('tenantId'), c.req.param('id')); return c.json(await enAcs(f, () => listFaults(f.genieacs_id))) })

// ---------------- Ancho de banda (la tasa se calcula AL LEER) ----------------
tr069Devices.get('/:id/bandwidth-history', async (c) => {
  const f = await fila(c.get('tenantId'), c.req.param('id'))
  const rango = (c.req.query('rango') ?? '1h') as Rango
  if (!(rango in RANGOS)) throw new HttpError(400, 'Rango inválido (30m, 1h, 1d, 1w)')
  const desde = new Date(Date.now() - RANGOS[rango].ms).toISOString()
  const { data, error } = await db.from('tr069_performance_metrics').select('bytes_received, bytes_sent, collected_at')
    .eq('tr069_device_id', f.id).gte('collected_at', desde).order('collected_at').limit(20000)
  if (error) throw new HttpError(500, error.message)
  return c.json(calcularSerie(data ?? [], rango))
})

