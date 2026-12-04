// Módulo TR-069: serial GPON, tasas de ancho de banda, lectura de parámetros y cliente NBI (contra un NBI falso).
import { iniciarFakeNbi, DISPOSITIVO_098, DISPOSITIVO_181 } from './fake-genieacs.ts'

const fake = await iniciarFakeNbi()
process.env.GENIEACS_NBI = `http://127.0.0.1:${fake.port}`
const { candidatosSerialGpon, mismoSerialGpon } = await import('../server/src/lib/ont-serial.ts')
const { calcularSerie } = await import('../server/src/lib/bandwidth.ts')
const { resumir, estadoInform, leerMetricas, PROYECCION_METRICAS } = await import('../server/src/lib/tr069-params.ts')
const nbi = await import('../server/src/lib/genieacs.ts')

let fallos = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, x); if (!ok) fallos++ }

// ---- Serial GPON ----
const c1 = candidatosSerialGpon('5A4B5858C32BEAD8')
t('hex → incluye crudo y decodificado (ZKXXC32BEAD8)', c1.includes('5A4B5858C32BEAD8') && c1.includes('ZKXXC32BEAD8'))
t('decodificado → incluye el hex crudo', candidatosSerialGpon('ZKXXC32BEAD8').includes('5A4B5858C32BEAD8'))
t('Huawei HWTC', candidatosSerialGpon('48575443AABBCCDD').includes('HWTCAABBCCDD'))
t('prefijo no imprimible → solo variantes de mayúsculas/minúsculas', candidatosSerialGpon('00112233AABBCCDD').every((x) => x.toUpperCase() === '00112233AABBCCDD'))
t('mismoSerialGpon OLT↔CPE en ambos sentidos', mismoSerialGpon('5A4B5858C32BEAD8', 'ZKXXC32BEAD8') && mismoSerialGpon('ZKXXC32BEAD8', '5A4B5858C32BEAD8'))
t('seriales distintos no coinciden', !mismoSerialGpon('5A4B5858C32BEAD8', 'ZKXXC32BEAD9'))
t('serial vacío → sin candidatos', candidatosSerialGpon('  ').length === 0)

// ---- Tasas ----
const m = (seg: number, rx: number, tx: number) => ({ collected_at: new Date(Date.UTC(2026, 11, 4, 10, 0, seg)).toISOString(), bytes_received: rx, bytes_sent: tx })
const normal = calcularSerie([m(0, 0, 0), m(60, 7_500_000, 750_000)], '1h')
t('Mbps = bytes*8/seg/1e6 (7.5 MB en 60 s = 1 Mbps)', normal.length === 1 && Math.abs(normal[0]!.in_mbps - 1) < 1e-9 && Math.abs(normal[0]!.out_mbps - 0.1) < 1e-9)
const reinicio = calcularSerie([m(0, 9_000_000, 900_000), m(60, 16_500_000, 1_650_000), m(120, 0, 0), m(180, 7_500_000, 750_000)], '1h')
t('reinicio del contador: se descarta el intervalo, sin picos negativos', reinicio.length === 2 && reinicio.every((p) => p.in_mbps >= 0 && p.out_mbps >= 0), JSON.stringify(reinicio.map((p) => +p.in_mbps.toFixed(2))))
t('intervalo con tiempo 0 o negativo se ignora', calcularSerie([m(60, 0, 0), m(60, 100, 100), m(30, 200, 200)], '1h').length === 0)
const muchas = Array.from({ length: 31 }, (_, i) => m(i * 60, i * 600_000, i * 60_000))
t('1d agrupa en buckets de 15 min', calcularSerie(muchas, '1d').length <= 3, String(calcularSerie(muchas, '1d').length))
t('muestras con bytes nulos no rompen', calcularSerie([{ ...m(0, 0, 0), bytes_received: null }, m(60, 10, 10)], '1h').length === 0)

// ---- Parámetros ----
const r = resumir(DISPOSITIVO_098 as never)
t('TR-098: serial, modelo, firmware, uptime', r.serial === 'ZKXXC32BEAD8' && r.modelo === 'HG8145V5' && r.firmware === 'V5R020' && r.uptime === 3600 && r.modeloDatos === 'TR-098')
t('WAN: PPPoE tiene prioridad sobre WANIPConnection', r.wan?.tipo === 'PPPoE' && r.wan.ip === '190.10.20.30' && r.wan.usuario === 'cliente001' && r.wan.gateway === '190.10.20.1')
t('WiFi: detecta 2 radios y su banda', r.radios.length === 2 && r.radios[0]!.banda === '2.4 GHz' && r.radios[1]!.banda === '5 GHz' && r.radios[1]!.canal === 36)
t('WiFi: rutas de escritura', r.radios[0]!.ssidPath.endsWith('WLANConfiguration.1.SSID') && r.radios[0]!.passPath.endsWith('PreSharedKey.1.KeyPassphrase'))
const r2 = resumir(DISPOSITIVO_181 as never)
t('TR-181: WAN PPPoE e IP de la interfaz WAN (no la LAN)', r2.modeloDatos === 'TR-181' && r2.wan?.tipo === 'PPPoE' && r2.wan.ip === '200.1.2.3' && r2.wan.usuario === 'pppuser')
t('TR-181: radio 2.4 GHz', r2.radios.length === 1 && r2.radios[0]!.banda === '2.4 GHz' && r2.radios[0]!.canal === 11 && r2.radios[0]!.cifrado === 'WPA2-Personal')
const ahora = Date.parse('2026-12-04T12:00:00Z')
t('estado: <48 h online', estadoInform('2026-12-03T12:00:00Z', ahora) === 'online')
t('estado: 48 h–30 d sin_inform', estadoInform('2026-11-20T12:00:00Z', ahora) === 'sin_inform')
t('estado: >30 d offline', estadoInform('2026-10-01T12:00:00Z', ahora) === 'offline')
t('estado: sin inform → offline', estadoInform(null, ahora) === 'offline')
const mt = leerMetricas(DISPOSITIVO_098 as never)
t('métricas: contadores, potencias y marca de tiempo real', mt.bytes_received === 5_000_000 && mt.bytes_sent === 1_000_000 && mt.rx_power === -19.5 && mt.collected_at === '2026-12-04T10:00:00.000Z')
t('métricas TR-181: contador PPP', leerMetricas(DISPOSITIVO_181 as never).bytes_received === 900)
t('la proyección incluye _lastInform y los contadores', PROYECCION_METRICAS.includes('_lastInform') && PROYECCION_METRICAS.includes('TotalBytesReceived'))

// ---- Cliente NBI contra el NBI falso ----
t('ACS disponible', await nbi.acsDisponible())
t('listAllDevices', (await nbi.listAllDevices('_id')).length === 2)
t('getDevice', (await nbi.getDevice(DISPOSITIVO_181._id))?._id === DISPOSITIVO_181._id && (await nbi.getDevice('nada')) === null)
const ok = await nbi.rebootDevice(DISPOSITIVO_098._id)
t('CPE conectado: la tarea se aplica enseguida', ok.aplicada && !ok.pendiente)
const cola = await nbi.rebootDevice(DISPOSITIVO_181._id)
t('CPE no alcanzable: 202 → pendiente con taskId', !cola.aplicada && cola.pendiente && !!cola.taskId)
t('la tarea pendiente se ve con isTaskPending', await nbi.isTaskPending(cola.taskId!))
await nbi.deleteTask(cola.taskId!)
t('deleteTask la quita', !(await nbi.isTaskPending(cola.taskId!)) && fake.borradas.includes(cola.taskId!))
const sw = await nbi.setParameterValues(DISPOSITIVO_098._id, [['InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID', 'Nuevo', 'xsd:string']])
const enviada = fake.tareas.at(-1)!.body as { name: string; parameterValues: unknown[][] }
t('setParameterValues envía [ruta, valor, tipo]', sw.aplicada && enviada.name === 'setParameterValues' && enviada.parameterValues[0]![1] === 'Nuevo')
let e404 = false; try { await nbi.rebootDevice('no-existe') } catch (e) { e404 = (e as { status?: number }).status === 404 }
t('dispositivo inexistente → 404', e404)
t('archivos de firmware', (await nbi.listFiles()).length === 2)
await nbi.putProvision('auto-monitor', 'x'); await nbi.putPreset('auto-monitor', {})
t('provision y preset se instalan', true)
await fake.cerrar()
t('ACS caído → acsDisponible=false (sin lanzar)', !(await nbi.acsDisponible()))
let e502 = false; try { await nbi.listDevices() } catch (e) { e502 = (e as { status?: number }).status === 502 }
t('ACS caído → error 502 claro', e502)

process.exitCode = fallos ? 1 : 0
