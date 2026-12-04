// NBI de GenieACS falso (solo lo que usa el backend) para probar sin Docker.
import { createServer, type Server } from 'node:http'

export interface FakeNbi { server: Server; port: number; tareas: { device: string; body: Record<string, unknown> }[]; borradas: string[]; cerrar: () => Promise<void> }
const v = (x: unknown) => ({ _value: x, _timestamp: '2026-12-04T10:00:00.000Z' })

export const DISPOSITIVO_098 = {
  _id: '48575443-HG8145V5-ZKXXC32BEAD8', _lastInform: '2026-12-04T09:59:00.000Z',
  _deviceId: { _Manufacturer: 'Huawei', _OUI: '48575443', _ProductClass: 'HG8145V5', _SerialNumber: 'ZKXXC32BEAD8' },
  InternetGatewayDevice: {
    DeviceInfo: { ModelName: v('HG8145V5'), SoftwareVersion: v('V5R020'), HardwareVersion: v('15AC.A'), UpTime: v(3600) },
    ManagementServer: { PeriodicInformInterval: v(300) },
    WANDevice: { 1: {
      WANCommonInterfaceConfig: { TotalBytesReceived: v(5_000_000), TotalBytesSent: v(1_000_000) },
      X_GponInterafceConfig: { RXPower: v(-19.5), TXPower: v(2.1) },
      WANConnectionDevice: { 1: {
        WANIPConnection: { 1: { ConnectionStatus: v('Connected'), ExternalIPAddress: v('10.0.0.5') } },
        WANPPPConnection: { 1: { ConnectionStatus: v('Connected'), ExternalIPAddress: v('190.10.20.30'), Username: v('cliente001'), DefaultGateway: v('190.10.20.1'), DNSServers: v('8.8.8.8,8.8.4.4'), MACAddress: v('AA:BB:CC:00:11:22') } },
      } },
    } },
    LANDevice: { 1: { WLANConfiguration: {
      1: { SSID: v('MiCasa'), Channel: v(6), Enable: v(true), Standard: v('b,g,n'), IEEE11iEncryptionModes: v('AESEncryption') },
      5: { SSID: v('MiCasa_5G'), Channel: v(36), Enable: v(true), Standard: v('a,n,ac'), IEEE11iEncryptionModes: v('AESEncryption') },
    } } },
  },
}

export const DISPOSITIVO_181 = {
  _id: 'AABBCC-RouterX-SN123', _lastInform: '2026-12-04T09:00:00.000Z',
  _deviceId: { _Manufacturer: 'ZTE', _OUI: 'AABBCC', _ProductClass: 'RouterX', _SerialNumber: 'SN123' },
  Device: {
    DeviceInfo: { SoftwareVersion: v('1.0'), UpTime: v(100) },
    PPP: { Interface: { 1: { Username: v('pppuser'), Status: v('Up'), Stats: { BytesReceived: v(900), BytesSent: v(100) } } } },
    IP: { Interface: {
      1: { Name: v('br-lan'), IPv4Address: { 1: { IPAddress: v('192.168.1.1') } } },
      2: { Name: v('wan'), Status: v('Up'), IPv4Address: { 1: { IPAddress: v('200.1.2.3') } } },
    } },
    WiFi: { Radio: { 1: { Channel: v(11), OperatingFrequencyBand: v('2.4GHz') } }, SSID: { 1: { SSID: v('Casa181'), LowerLayers: v('Device.WiFi.Radio.1.'), Enable: v(true) } }, AccessPoint: { 1: { Security: { ModeEnabled: v('WPA2-Personal') } } } },
  },
}

export async function iniciarFakeNbi(opts: { conectados?: string[] } = {}): Promise<FakeNbi> {
  const conectados = new Set(opts.conectados ?? [DISPOSITIVO_098._id])
  const todos = [DISPOSITIVO_098, DISPOSITIVO_181]
  const tareas: FakeNbi['tareas'] = []
  const borradas: string[] = []
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const out = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
    let cuerpo = ''
    req.on('data', (c) => { cuerpo += c })
    req.on('end', () => {
      const m = /^\/devices\/([^/]+)\/tasks$/.exec(u.pathname)
      if (req.method === 'GET' && u.pathname === '/devices') {
        const q = JSON.parse(u.searchParams.get('query') ?? '{}') as { _id?: string | { $in: string[] } }
        const lista = todos.filter((d) => !q._id || (typeof q._id === 'string' ? d._id === q._id : q._id.$in.includes(d._id)))
        const skip = Number(u.searchParams.get('skip') ?? 0), limit = Number(u.searchParams.get('limit') ?? 1000)
        return out(200, lista.slice(skip, skip + limit))
      }
      if (req.method === 'POST' && m) {
        const id = decodeURIComponent(m[1]!)
        if (!todos.some((d) => d._id === id)) return out(404, {})
        tareas.push({ device: id, body: JSON.parse(cuerpo) as Record<string, unknown> })
        return conectados.has(id) ? out(200, { _id: 'ok' }) : out(202, { _id: `tarea-${tareas.length}` })
      }
      if (req.method === 'GET' && u.pathname === '/tasks') {
        const q = JSON.parse(u.searchParams.get('query') ?? '{}') as { _id?: string; device?: string }
        return out(200, q._id ? tareas.map((t, i) => ({ _id: `tarea-${i + 1}`, device: t.device, name: t.body.name })).filter((t) => t._id === q._id && !borradas.includes(t._id)) : [])
      }
      if (req.method === 'DELETE' && u.pathname.startsWith('/tasks/')) { borradas.push(decodeURIComponent(u.pathname.slice(7))); return out(200, {}) }
      if (req.method === 'GET' && u.pathname === '/faults') return out(200, [])
      if (req.method === 'GET' && u.pathname === '/files') return out(200, [{ _id: 'fw-v2.bin', metadata: { fileType: '1 Firmware Upgrade Image', version: 'V2' }, length: 1000 }, { _id: 'config.xml', metadata: { fileType: '3 Vendor Configuration File' } }])
      if (req.method === 'PUT' && (u.pathname.startsWith('/provisions/') || u.pathname.startsWith('/presets/'))) return out(200, {})
      out(404, { error: 'no encontrado' })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as { port: number }).port
  return { server, port, tareas, borradas, cerrar: () => new Promise((r) => server.close(() => r())) }
}
