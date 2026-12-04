// Lectura de parámetros TR-069 desde el árbol que devuelve la NBI. Soporta TR-098 (InternetGatewayDevice) y TR-181 (Device).
import type { NbiDevice } from './genieacs.ts'

type Arbol = Record<string, unknown>
const nodo = (o: unknown, path: string): unknown => path.split('.').filter(Boolean).reduce<unknown>((n, k) => (n && typeof n === 'object' ? (n as Arbol)[k] : undefined), o)
export const val = (dev: NbiDevice, path: string): unknown => {
  const n = nodo(dev, path)
  return n && typeof n === 'object' && '_value' in (n as Arbol) ? (n as Arbol)._value : undefined
}
export const stamp = (dev: NbiDevice, path: string): string | null => {
  const n = nodo(dev, path)
  return n && typeof n === 'object' && typeof (n as Arbol)._timestamp === 'string' ? ((n as Arbol)._timestamp as string) : null
}
/** Instancias (claves numéricas) bajo un objeto, en orden. */
const instancias = (dev: NbiDevice, path: string): string[] => {
  const n = nodo(dev, path)
  return n && typeof n === 'object' ? Object.keys(n as Arbol).filter((k) => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b)) : []
}
const txt = (v: unknown): string | null => (v === undefined || v === null || v === '' ? null : String(v))
const num = (v: unknown): number | null => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const bool = (v: unknown): boolean | null => (v === undefined || v === null ? null : v === true || v === 'true' || v === 1 || v === '1')
const primero = <T>(...f: (() => T | null | undefined)[]): T | null => { for (const x of f) { const r = x(); if (r !== null && r !== undefined) return r } return null }

export type ModeloDatos = 'TR-098' | 'TR-181'
export const modeloDe = (dev: NbiDevice): ModeloDatos | null => (dev.InternetGatewayDevice ? 'TR-098' : dev.Device ? 'TR-181' : null)

export interface Wan { tipo: 'PPPoE' | 'IP'; estado: string | null; ip: string | null; gateway: string | null; dns: string | null; mac: string | null; usuario: string | null }
export interface Radio { id: number; banda: '2.4 GHz' | '5 GHz' | null; ssid: string | null; canal: number | null; cifrado: string | null; habilitado: boolean | null; ssidPath: string; passPath: string }
export interface Resumen {
  id: string; oui: string | null; productClass: string | null; serial: string | null; fabricante: string | null; modelo: string | null
  firmware: string | null; hardware: string | null; uptime: number | null; ultimoInform: string | null; informInterval: number | null
  modeloDatos: ModeloDatos | null; wan: Wan | null; radios: Radio[]
}

const ipValida = (ip: string | null) => !!ip && ip !== '0.0.0.0'

function wan098(d: NbiDevice): Wan | null {
  const R = 'InternetGatewayDevice.WANDevice'
  const ppp: Wan[] = [], ip: Wan[] = []
  for (const w of instancias(d, R)) for (const c of instancias(d, `${R}.${w}.WANConnectionDevice`)) {
    const B = `${R}.${w}.WANConnectionDevice.${c}`
    for (const i of instancias(d, `${B}.WANPPPConnection`)) {
      const P = `${B}.WANPPPConnection.${i}`
      ppp.push({ tipo: 'PPPoE', estado: txt(val(d, `${P}.ConnectionStatus`)), ip: txt(val(d, `${P}.ExternalIPAddress`)), gateway: txt(val(d, `${P}.DefaultGateway`)), dns: txt(val(d, `${P}.DNSServers`)), mac: txt(val(d, `${P}.MACAddress`)), usuario: txt(val(d, `${P}.Username`)) })
    }
    for (const i of instancias(d, `${B}.WANIPConnection`)) {
      const P = `${B}.WANIPConnection.${i}`
      ip.push({ tipo: 'IP', estado: txt(val(d, `${P}.ConnectionStatus`)), ip: txt(val(d, `${P}.ExternalIPAddress`)), gateway: txt(val(d, `${P}.DefaultGateway`)), dns: txt(val(d, `${P}.DNSServers`)), mac: txt(val(d, `${P}.MACAddress`)), usuario: null })
    }
  }
  // PPPoE tiene prioridad: en FTTH la WANIPConnection suele ser solo la interfaz subyacente
  return ppp.find((x) => ipValida(x.ip)) ?? ppp[0] ?? ip.find((x) => ipValida(x.ip)) ?? ip[0] ?? null
}

function wan181(d: NbiDevice): Wan | null {
  const pppIfs = instancias(d, 'Device.PPP.Interface')
  const user = pppIfs.map((i) => txt(val(d, `Device.PPP.Interface.${i}.Username`))).find(Boolean) ?? null
  const cand: { n: string; ip: string | null }[] = []
  for (const i of instancias(d, 'Device.IP.Interface')) {
    const B = `Device.IP.Interface.${i}`
    const nombre = `${txt(val(d, `${B}.Name`)) ?? ''} ${txt(val(d, `${B}.LowerLayers`)) ?? ''}`
    if (/^lo\b|loopback|bridge|br\d|lan|guest/i.test(nombre)) continue
    const a = instancias(d, `${B}.IPv4Address`).map((x) => txt(val(d, `${B}.IPv4Address.${x}.IPAddress`))).find(ipValida) ?? null
    cand.push({ n: i, ip: a })
  }
  const elegido = cand.find((c) => ipValida(c.ip)) ?? cand[0]
  if (!elegido && !user) return null
  const B = elegido ? `Device.IP.Interface.${elegido.n}` : ''
  return { tipo: user ? 'PPPoE' : 'IP', estado: txt(val(d, `${B}.Status`)), ip: elegido?.ip ?? null, gateway: null, dns: null, mac: null, usuario: user }
}

function radios098(d: NbiDevice): Radio[] {
  const out: Radio[] = []
  for (const l of instancias(d, 'InternetGatewayDevice.LANDevice')) for (const i of instancias(d, `InternetGatewayDevice.LANDevice.${l}.WLANConfiguration`)) {
    const B = `InternetGatewayDevice.LANDevice.${l}.WLANConfiguration.${i}`
    const ssid = txt(val(d, `${B}.SSID`))
    if (ssid === null && val(d, `${B}.Enable`) === undefined) continue
    const std = String(val(d, `${B}.Standard`) ?? '').toLowerCase()
    const cinco = /(^|,)(a|ac|ax)(,|$)/.test(std) && !/(^|,)(b|g)(,|$)/.test(std)
    out.push({
      id: Number(i), banda: std ? (cinco ? '5 GHz' : '2.4 GHz') : Number(i) >= 5 ? '5 GHz' : '2.4 GHz',
      ssid, canal: num(val(d, `${B}.Channel`)),
      cifrado: primero(() => txt(val(d, `${B}.IEEE11iEncryptionModes`)), () => txt(val(d, `${B}.WPAEncryptionModes`)), () => txt(val(d, `${B}.BasicEncryptionModes`)), () => txt(val(d, `${B}.BeaconType`))),
      habilitado: bool(val(d, `${B}.Enable`)), ssidPath: `${B}.SSID`, passPath: `${B}.PreSharedKey.1.KeyPassphrase`,
    })
  }
  return out
}

function radios181(d: NbiDevice): Radio[] {
  const out: Radio[] = []
  for (const i of instancias(d, 'Device.WiFi.SSID')) {
    const B = `Device.WiFi.SSID.${i}`
    const lower = txt(val(d, `${B}.LowerLayers`)) ?? ''
    const r = /Radio\.(\d+)/.exec(lower)?.[1]
    const banda = txt(val(d, `Device.WiFi.Radio.${r}.OperatingFrequencyBand`))
    out.push({
      id: Number(i), banda: banda ? (banda.startsWith('5') ? '5 GHz' : '2.4 GHz') : null,
      ssid: txt(val(d, `${B}.SSID`)), canal: num(val(d, `Device.WiFi.Radio.${r}.Channel`)),
      cifrado: txt(val(d, `Device.WiFi.AccessPoint.${i}.Security.ModeEnabled`)), habilitado: bool(val(d, `${B}.Enable`)),
      ssidPath: `${B}.SSID`, passPath: `Device.WiFi.AccessPoint.${i}.Security.KeyPassphrase`,
    })
  }
  return out
}

export function resumir(d: NbiDevice): Resumen {
  const m = modeloDe(d)
  const R = m === 'TR-181' ? 'Device' : 'InternetGatewayDevice'
  const id = d._deviceId ?? {}
  return {
    id: d._id, oui: txt(id._OUI), productClass: txt(id._ProductClass), serial: primero(() => txt(id._SerialNumber), () => txt(val(d, `${R}.DeviceInfo.SerialNumber`))),
    fabricante: primero(() => txt(id._Manufacturer), () => txt(val(d, `${R}.DeviceInfo.Manufacturer`))),
    modelo: primero(() => txt(val(d, `${R}.DeviceInfo.ModelName`)), () => txt(id._ProductClass)),
    firmware: txt(val(d, `${R}.DeviceInfo.SoftwareVersion`)), hardware: txt(val(d, `${R}.DeviceInfo.HardwareVersion`)),
    uptime: num(val(d, `${R}.DeviceInfo.UpTime`)), ultimoInform: txt(d._lastInform),
    informInterval: num(val(d, `${R}.ManagementServer.PeriodicInformInterval`)),
    modeloDatos: m, wan: m === 'TR-181' ? wan181(d) : m === 'TR-098' ? wan098(d) : null,
    radios: m === 'TR-181' ? radios181(d) : m === 'TR-098' ? radios098(d) : [],
  }
}

// ---- Estado por antigüedad del último inform (08 §8.5) ----
export type EstadoInform = 'online' | 'sin_inform' | 'offline'
export function estadoInform(ultimo: string | null | undefined, ahora = Date.now()): EstadoInform {
  if (!ultimo) return 'offline'
  const h = (ahora - new Date(ultimo).getTime()) / 3600_000
  return h < 48 ? 'online' : h < 24 * 30 ? 'sin_inform' : 'offline'
}

// ---- Métricas para el job de ancho de banda ----
/** Rutas candidatas de contadores acumulados WAN: gana la primera que tenga valor. */
const CONTADORES: { rx: string; tx: string }[] = [
  { rx: 'InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.TotalBytesReceived', tx: 'InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.TotalBytesSent' },
  { rx: 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Stats.EthernetBytesReceived', tx: 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.Stats.EthernetBytesSent' },
  { rx: 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.Stats.EthernetBytesReceived', tx: 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.Stats.EthernetBytesSent' },
  { rx: 'Device.PPP.Interface.1.Stats.BytesReceived', tx: 'Device.PPP.Interface.1.Stats.BytesSent' },
  { rx: 'Device.IP.Interface.2.Stats.BytesReceived', tx: 'Device.IP.Interface.2.Stats.BytesSent' },
]
// Potencia óptica: Huawei (TR-098, así está escrito en el equipo) y TR-181 (unidad 0.001 dBm)
const RX_POWER = ['InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.RXPower', 'Device.Optical.Interface.1.Stats.OpticalSignalLevel']
const TX_POWER = ['InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.TXPower', 'Device.Optical.Interface.1.Stats.TransmitOpticalLevel']

export const PROYECCION_METRICAS = [
  '_id', '_lastInform', 'InternetGatewayDevice.DeviceInfo.UpTime', 'Device.DeviceInfo.UpTime',
  ...CONTADORES.flatMap((c) => [c.rx, c.tx]), ...RX_POWER, ...TX_POWER,
  'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ConnectionStatus',
  'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ConnectionStatus',
].join(',')

export interface Metricas { bytes_received: number | null; bytes_sent: number | null; rx_power: number | null; tx_power: number | null; uptime: number | null; connection_status: string | null; collected_at: string | null }

export function leerMetricas(d: NbiDevice): Metricas {
  const c = CONTADORES.find((x) => num(val(d, x.rx)) !== null && num(val(d, x.tx)) !== null)
  const m = modeloDe(d)
  const potencia = (rutas: string[]) => {
    const p = rutas.find((r) => num(val(d, r)) !== null)
    if (!p) return null
    const v = num(val(d, p))!
    return p.startsWith('Device.') ? v / 1000 : v
  }
  const R = m === 'TR-181' ? 'Device' : 'InternetGatewayDevice'
  return {
    bytes_received: c ? num(val(d, c.rx)) : null, bytes_sent: c ? num(val(d, c.tx)) : null,
    rx_power: potencia(RX_POWER), tx_power: potencia(TX_POWER), uptime: num(val(d, `${R}.DeviceInfo.UpTime`)),
    connection_status: primero(
      () => txt(val(d, 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.ConnectionStatus')),
      () => txt(val(d, 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.ConnectionStatus')),
    ),
    // El instante real en que el CPE reportó el contador (no "ahora"): así un valor viejo no se cuenta como muestra nueva
    collected_at: c ? stamp(d, c.rx) : null,
  }
}

// ---- Auto-monitoreo en GenieACS (panel "Configurar ACS") ----
export const PROVISION_NOMBRE = 'auto-monitor'
const PARAMS_MONITOR = [
  'DeviceInfo.Manufacturer', 'DeviceInfo.ModelName', 'DeviceInfo.SerialNumber', 'DeviceInfo.SoftwareVersion', 'DeviceInfo.HardwareVersion', 'DeviceInfo.UpTime',
  'ManagementServer.PeriodicInformInterval', 'ManagementServer.ConnectionRequestURL',
]
const PARAMS_098 = [
  'WANDevice.*.WANConnectionDevice.*.WANPPPConnection.*.ExternalIPAddress', 'WANDevice.*.WANConnectionDevice.*.WANPPPConnection.*.ConnectionStatus',
  'WANDevice.*.WANConnectionDevice.*.WANPPPConnection.*.Username', 'WANDevice.*.WANConnectionDevice.*.WANIPConnection.*.ExternalIPAddress',
  'WANDevice.*.WANConnectionDevice.*.WANIPConnection.*.ConnectionStatus', 'LANDevice.*.WLANConfiguration.*.SSID',
  'LANDevice.*.WLANConfiguration.*.Channel', 'LANDevice.*.WLANConfiguration.*.Enable', 'LANDevice.*.WLANConfiguration.*.Standard',
]
export const PROVISION_SCRIPT = `// Auto-monitoreo FibraOLT: refresca en cada inform los parámetros que usa el panel
const now = Date.now();
// Comunes a TR-098 y TR-181
for (const r of ${JSON.stringify(PARAMS_MONITOR)}) {
  declare("InternetGatewayDevice." + r, { path: now, value: now });
  declare("Device." + r, { path: now, value: now });
}
// Solo TR-098 (WAN y WiFi); en TR-181 los nombres son otros
for (const r of ${JSON.stringify(PARAMS_098)}) declare("InternetGatewayDevice." + r, { path: now, value: now });
`
export const PRESET_MONITOR = {
  weight: 0, channel: 'default', events: { '0 BOOTSTRAP': true, '1 BOOT': true, '2 PERIODIC': true }, precondition: '',
  configurations: [{ type: 'provision', name: PROVISION_NOMBRE }],
}
