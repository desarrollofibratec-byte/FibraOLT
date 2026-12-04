// Monitor de red: caída (tras 2 fallos), recuperación y endpoint /api/red/estado. Requiere backend en :3000 y E2E_PASS.
import 'dotenv/config'
import { createClient } from '@supabase/supabase-js'
import { monitorearRed } from '../server/src/jobs/red-monitor.ts'
import { startFakeRouterOS } from './fake-routeros-server.ts'

const sb = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!)
const adm = createClient(process.env.VITE_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!)
const { data } = await sb.auth.signInWithPassword({ email: 'desarrollo@fibratec.mx', password: process.env.E2E_PASS! })
const H = { Authorization: `Bearer ${data.session!.access_token}`, 'Content-Type': 'application/json' }
const call = async (m: string, p: string, b?: unknown): Promise<[number, any]> => {
  const r = await fetch('http://localhost:3000/api' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })
  return [r.status, await r.json().catch(() => ({}))]
}
let fallos = 0
const t = (n: string, ok: boolean, extra = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, extra); if (!ok) fallos++ }

let fake = await startFakeRouterOS(28728, { user: 'admin', password: 'pw' })
const [, mk] = await call('POST', '/mikrotik-devices', { nombre: 'MK-MONITOR-TEST', host: '127.0.0.1', port: 28728, username: 'admin', password: 'pw' })
const estado = async () => {
  const [, r] = await call('GET', '/red/estado')
  return r.equipos.find((e: any) => e.id === mk.id)
}
const eventos = async () => (await adm.from('alertas_red').select('evento').eq('equipo_id', mk.id).order('created_at')).data!.map((e) => e.evento)

await monitorearRed()
t('equipo arriba → online, sin alerta', (await estado()).estado === 'online' && (await eventos()).length === 0)

fake.close(); await new Promise((r) => setTimeout(r, 200))
await monitorearRed()
const e1 = await estado()
t('1er fallo NO declara caída (evita falsas alarmas)', e1.estado === 'online' && (await eventos()).length === 0, e1.estado)
await monitorearRed()
const e2 = await estado()
t('2º fallo seguido → offline', e2.estado === 'offline', `${e2.estado} · ${e2.error}`)
t('se registró UNA alerta de caída con motivo', JSON.stringify(await eventos()) === '["caida"]')
await monitorearRed()
t('sigue caído sin duplicar alertas', JSON.stringify(await eventos()) === '["caida"]')

const [, rs] = await call('GET', '/red/estado')
t('resumen cuenta el equipo caído', rs.resumen.offline >= 1 && rs.eventos.some((x: any) => x.equipo_id === mk.id && x.evento === 'caida'))
t('estado NO expone credenciales', !JSON.stringify(rs).match(/password|"pw"/))

fake = await startFakeRouterOS(28728, { user: 'admin', password: 'pw' })
await monitorearRed()
t('al volver a responder → online + alerta de recuperación', (await estado()).estado === 'online' && JSON.stringify(await eventos()) === '["caida","recuperado"]', JSON.stringify(await eventos()))

await call('DELETE', `/mikrotik-devices/${mk.id}`)
await adm.from('alertas_red').delete().eq('equipo_id', mk.id)
fake.close()
console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo OK')
process.exit(fallos ? 1 : 0)
