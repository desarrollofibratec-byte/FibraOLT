import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { env } from './env.ts'
import { HttpError } from './lib/errors.ts'
import { dashboard } from './routes/dashboard.ts'
import { clientes } from './routes/clientes.ts'
import { facturacion } from './routes/facturacion.ts'
import { contratos } from './routes/contratos.ts'
import { catalogos } from './routes/catalogos.ts'
import { oltDevices } from './routes/olt-devices.ts'
import { mikrotikDevices } from './routes/mikrotik-devices.ts'
import { mikrotikNetwork } from './routes/mikrotik-network.ts'
import { mikrotikWireguard } from './routes/mikrotik-wireguard.ts'
import { oltNetwork } from './routes/olt-network.ts'
import { oltOnts } from './routes/olt-onts.ts'
import { oltBackups } from './routes/olt-backups.ts'
import { oltVlans, oltSpeedProfiles, oltLineProfiles } from './routes/olt-catalogos.ts'
import { vsolDba, vsolOnuProfiles, vsolSrvProfiles, vsolLineProfiles, vsolVlans, vsolOnts, vsolSync } from './routes/vsol.ts'
import { zteVlans, zteTcont, zteOnuTypes, zteOnts, zteSync } from './routes/zte.ts'
import { correrHealthCheck } from './jobs/olt-health-check.ts'
import { pollVsol } from './jobs/vsol-bandwidth-poll.ts'
import { monitorearRed, MONITOR_INTERVAL_MS } from './jobs/red-monitor.ts'
import { red } from './routes/red.ts'
import { mikrotikBackups } from './routes/mikrotik-backups.ts'
import { genieacs } from './routes/genieacs.ts'
import { tr069Sync } from './routes/tr069-sync.ts'
import { tr069Devices } from './routes/tr069-devices.ts'
import { pollTr069 } from './jobs/tr069-bandwidth-poll.ts'
import { mantenerUrlAcs } from './jobs/acs-url-sync.ts'
import { sondearOnts, sondearEstados, ESTADO_TICK_MS, TICK_MS as ONT_TICK_MS } from './jobs/ont-live-sync.ts'
import { oltLive } from './routes/olt-live.ts'
import { infra } from './routes/infra.ts'
import { infraTopologia } from './routes/infra-topologia.ts'
import { inventario } from './routes/inventario.ts'
import { soporte } from './routes/soporte.ts'
import { whatsapp } from './routes/whatsapp.ts'
import { autoIniciarWhatsapp } from './lib/whatsapp.ts'
import { contabilidad } from './routes/contabilidad.ts'
import { compras } from './routes/compras.ts'
import { ventas } from './routes/ventas.ts'
import { usuarios } from './routes/usuarios.ts'
import { permisos } from './routes/permisos.ts'
import { me } from './routes/me.ts'
import { streaming } from './routes/streaming.ts'
import { xtream } from './routes/xtream.ts'
import { reconciliarEstadoAlArrancar } from './services/streamingCanalVivo.ts'

const app = new Hono()

app.use('*', logger())
app.use('/api/*', cors())

app.get('/api/health', (c) => c.json({ status: 'ok', env: env.nodeEnv }))
app.route('/api/dashboard', dashboard)

// Clientes y contratos (Fase 2)
app.route('/api/clientes', clientes)
app.route('/api/contratos', contratos)
app.route('/api/catalogos', catalogos)
app.route('/api/facturacion', facturacion)
app.route('/api/contabilidad', contabilidad)
app.route('/api/compras', compras)
app.route('/api/ventas', ventas)
app.route('/api/usuarios', usuarios)
app.route('/api/permisos', permisos)
app.route('/api/me', me)

// OLT — dispositivos compartidos por las 3 marcas
app.route('/api/olt-devices', oltDevices)
app.route('/api/red', red)
app.route('/api/mikrotik-devices', mikrotikDevices)
app.route('/api/mikrotik-backups', mikrotikBackups)
app.route('/api/mikrotik-network', mikrotikNetwork)
app.route('/api/mikrotik-wireguard', mikrotikWireguard)

// Huawei
app.route('/api/olt-network', oltNetwork)
app.route('/api/olt-vlans', oltVlans)
app.route('/api/olt-speed-profiles', oltSpeedProfiles)
app.route('/api/olt-line-profiles', oltLineProfiles)
app.route('/api/olt-backups', oltBackups)
app.route('/api/olt', oltOnts)

// V-SOL
app.route('/api/vsol-olt/dba-profiles', vsolDba)
app.route('/api/vsol-olt/onu-profiles', vsolOnuProfiles)
app.route('/api/vsol-olt/srv-profiles', vsolSrvProfiles)
app.route('/api/vsol-olt/line-profiles', vsolLineProfiles)
app.route('/api/vsol-olt/vlans', vsolVlans)
app.route('/api/vsol-olt', vsolOnts)
app.route('/api/vsol-olt', vsolSync)

// ZTE
app.route('/api/zte-olt/vlans', zteVlans)
app.route('/api/zte-olt/tcont-profiles', zteTcont)
app.route('/api/zte-olt/onu-types', zteOnuTypes)
app.route('/api/zte-olt', zteOnts)
app.route('/api/zte-olt', zteSync)

app.route('/api/infra', infra)
app.route('/api/infra', infraTopologia)
app.route('/api/inventario', inventario)
app.route('/api/soporte', soporte)
app.route('/api/whatsapp', whatsapp)
app.route('/api/streaming', streaming)

// Sondeo en vivo de ONTs
app.route('/api/olt-live', oltLive)

// TR-069 / GenieACS
app.route('/api/genieacs', genieacs)
app.route('/api/tr069-sync', tr069Sync)
app.route('/api/tr069-devices', tr069Devices)

app.all('/api/*', (c) => c.json({ error: 'Ruta no encontrada' }, 404))

// Xtream Codes en la raíz (las apps IPTV esperan estas rutas exactas) y SIEMPRE al final de los app.route()
app.route('/', xtream)

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status)
  // Errores de SSH/OLT (Timeout, rechazo de comando, conexión) → 502, nunca cuelgan la petición
  const msg = err instanceof Error ? err.message : 'Error interno'
  const gateway = /SSH|Timeout|Failure|OLT|ECONN|ETIMEDOUT|ENOTFOUND|rechaz/i.test(msg)
  console.error('[error]', msg)
  return c.json({ error: msg }, gateway ? 502 : 500)
})

// Producción: Hono sirve el build de Vue (dist/) con fallback SPA
const dist = join(process.cwd(), 'dist')
if (existsSync(dist)) {
  // index.html nunca se cachea (si no, el navegador sigue pidiendo los .js de una versión anterior);
  // los archivos de /assets llevan el hash en el nombre, así que pueden cachearse para siempre.
  const cabeceras = (path: string, c: { header: (k: string, v: string) => void }) =>
    c.header('Cache-Control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  app.use('/*', serveStatic({ root: './dist', onFound: cabeceras }))
  app.get('*', serveStatic({ path: './dist/index.html', onFound: cabeceras }))
}

serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`FibraOLT backend en http://localhost:${info.port}`)
})

// Jobs (cada minuto). DISABLE_JOBS=1 los desactiva. Un solo proceso backend a la vez (02 §2.10).
if (process.env.DISABLE_JOBS !== '1') {
  const seguro = (f: () => Promise<void>) => () => { f().catch((e) => console.error('[job]', (e as Error).message)) }
  setInterval(seguro(correrHealthCheck), 60_000)
  setInterval(seguro(pollVsol), 60_000)
  setInterval(seguro(pollTr069), 60_000)
  setInterval(seguro(sondearOnts), ONT_TICK_MS)
  setInterval(seguro(sondearEstados), ESTADO_TICK_MS)
  setInterval(seguro(mantenerUrlAcs), 60_000)
  setTimeout(seguro(mantenerUrlAcs), 8_000)
  void reconciliarEstadoAlArrancar() // canales 'transmitiendo' de un proceso anterior son fantasmas
  autoIniciarWhatsapp() // solo si ya hay una sesión vinculada
  setTimeout(seguro(sondearOnts), 5_000) // primera pasada poco después de arrancar
  setInterval(seguro(monitorearRed), MONITOR_INTERVAL_MS)
  seguro(monitorearRed)() // primer chequeo al arrancar
}
