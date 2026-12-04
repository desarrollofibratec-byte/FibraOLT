// Varios servidores TR-069: CRUD, prueba de conexión (con Basic auth), sincronización por servidor y borrado protegido.
import 'dotenv/config'
import http from 'node:http'
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../server/src/lib/supabase.ts'
import { env } from '../server/src/env.ts'
import { genieacs } from '../server/src/routes/genieacs.ts'
import { tr069Sync } from '../server/src/routes/tr069-sync.ts'

;(db.auth as unknown as { getUser: unknown }).getUser = async () => ({ data: { user: { id: '00000000-0000-0000-0000-0000000000aa', factors: [] } }, error: null })
const app = new Hono(); app.route('/genieacs', genieacs); app.route('/tr069-sync', tr069Sync)
app.onError((e, c) => c.json({ error: (e as Error).message }, ((e as { status?: number }).status ?? 500) as 400))
const call = async (m: string, p: string, b?: unknown) => { const r = await app.request(p, { method: m, headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) }); return { status: r.status, body: (await r.json().catch(() => null)) as any } }
let fallos = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, ok ? '' : x); if (!ok) fallos++ }
const T = env.defaultTenantId

const vistas: string[] = []
const fake = (serial: string, auth?: string) => http.createServer((req, res) => {
  vistas.push(`${serial}:${req.headers.authorization ?? ''}`)
  if (auth && req.headers.authorization !== `Basic ${Buffer.from(auth).toString('base64')}`) { res.statusCode = 401; return res.end('no') }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify([{ _id: `AAAAAA-ACSTEST-${serial}`, _deviceId: { _OUI: 'AAAAAA', _ProductClass: 'ACSTEST', _SerialNumber: serial } }]))
})
const s1 = fake('ZZTEST0001', 'admin:secreto'); const s2 = fake('ZZTEST0002')
await Promise.all([new Promise<void>((r) => s1.listen(0, '127.0.0.1', r)), new Promise<void>((r) => s2.listen(0, '127.0.0.1', r))])
const u1 = `http://127.0.0.1:${(s1.address() as { port: number }).port}`, u2 = `http://127.0.0.1:${(s2.address() as { port: number }).port}`
const ids: string[] = []
try {
  t('URL inválida se rechaza', (await call('POST', '/genieacs/servidores', { nombre: '__x', nbi_url: 'ftp://a' })).status === 400)
  t('credenciales dentro de la URL se rechazan', (await call('POST', '/genieacs/servidores', { nombre: '__x', nbi_url: 'http://u:p@a:7557' })).status === 400)
  let r = await call('POST', '/genieacs/servidores', { nombre: '__ACS A', nbi_url: u1, usuario: 'admin', password: 'secreto' })
  t('agregar servidor con usuario y contraseña', r.status === 201 && r.body.tiene_password === true && r.body.password === undefined, JSON.stringify(r.body)); ids.push(r.body.id); const a = r.body.id
  r = await call('POST', '/genieacs/servidores', { nombre: '__ACS B', nbi_url: u2 + '/' }); ids.push(r.body.id); const b = r.body.id
  t('segundo servidor; la barra final se normaliza', r.status === 201 && r.body.nbi_url === u2, JSON.stringify(r.body))
  t('nombre repetido → 409', (await call('POST', '/genieacs/servidores', { nombre: '__ACS A', nbi_url: u1 })).status === 409)
  r = await call('GET', '/genieacs/servidores')
  t('lista: principal + 2, sin contraseñas', r.body.length >= 3 && r.body[0].principal && r.body.every((x: any) => x.password === undefined))
  t('probar servidor con credenciales: OK', (await call('POST', '/genieacs/servidores/probar', { id: a })).body.ok === true)
  t('probar con contraseña equivocada: falla', (await call('POST', '/genieacs/servidores/probar', { id: a, password: 'mala' })).body.ok === false)
  t('probar datos sin guardar', (await call('POST', '/genieacs/servidores/probar', { nbi_url: u2 })).body.ok === true)
  t('el servidor llegó con Basic auth', vistas.some((v) => v.startsWith('ZZTEST0001:Basic ')))
  r = await call('POST', `/tr069-sync?acs=${a}`)
  t('sincronizar solo el servidor A', r.status === 200 && r.body.total === 1 && r.body.nuevos === 1, JSON.stringify(r.body))
  r = await call('POST', `/tr069-sync?acs=${b}`)
  t('sincronizar el servidor B', r.body.total === 1)
  const { data: devs } = await db.from('tr069_devices').select('id, acs_id, genieacs_id').eq('tenant_id', T).like('genieacs_id', 'AAAAAA-ACSTEST-%')
  t('cada dispositivo quedó ligado a su servidor', devs?.length === 2 && devs.find((d) => d.genieacs_id.endsWith('0001'))?.acs_id === a && devs.find((d) => d.genieacs_id.endsWith('0002'))?.acs_id === b, JSON.stringify(devs))
  t('no se elimina un servidor con dispositivos (409)', (await call('DELETE', `/genieacs/servidores/${a}`)).status === 409)
  r = await call('PATCH', `/genieacs/servidores/${a}`, { activo: false })
  t('desactivar', r.body.activo === false && r.body.tiene_password === true)
  t('sincronizar un servidor inactivo → 404', (await call('POST', `/tr069-sync?acs=${a}`)).status === 404)
  r = await call('PATCH', `/genieacs/servidores/${a}`, { nombre: '__ACS A2', password: '' })
  t('editar sin contraseña conserva la guardada', r.status === 200 && r.body.tiene_password === true)
  t('el principal no se edita ni se borra', (await call('PATCH', '/genieacs/servidores/principal', { nombre: 'x' })).status === 400 && (await call('DELETE', '/genieacs/servidores/principal')).status === 400)
  if (devs) await db.from('tr069_devices').delete().in('id', devs.map((d) => d.id))
  t('sin dispositivos, ya se puede eliminar', (await call('DELETE', `/genieacs/servidores/${b}`)).status === 200)
} finally {
  await db.from('tr069_devices').delete().eq('tenant_id', T).like('genieacs_id', 'AAAAAA-ACSTEST-%')
  if (ids.length) await db.from('acs_servidores').delete().in('id', ids)
  s1.close(); s2.close()
}
process.exitCode = fallos ? 1 : 0
