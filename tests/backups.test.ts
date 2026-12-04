// Backups de configuración (OLT Huawei/V-SOL/ZTE por SSH, MikroTik por /export). E2E contra el backend :3000 + equipos simulados.
import 'dotenv/config'
import { generateKeyPairSync } from 'node:crypto'
import { createRequire } from 'node:module'
import { createClient } from '@supabase/supabase-js'
import { startFakeRouterOS } from './fake-routeros-server.ts'
const { Server } = createRequire(import.meta.url)('ssh2')

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } })
const CONFIG = (m: string) => `# configuracion de ${m}\n${'interface xyz\n description linea de prueba para superar el minimo\n'.repeat(3)}#fin`

interface Modo { prompts: string[]; enable: boolean; respuestas: Record<string, string>; usuarios: string[] }
function servidor(port: number, m: Modo): Promise<{ close: () => void }> {
  const srv = new Server({ hostKeys: [privateKey] }, (c: any) => {
    c.on('authentication', (ctx: any) => { m.usuarios.push(ctx.username); ctx.accept() })
    c.on('ready', () => c.on('session', (accept: any) => {
      const sess = accept()
      sess.on('pty', (a: any) => a())
      sess.on('shell', (a: any) => {
        const s = a(); let nivel = 0, linea = '', pass = false
        const p = () => s.write(m.prompts[nivel] + ' ')
        s.write('\r\nBienvenido\r\n'); p()
        s.on('data', (d: Buffer) => {
          for (const ch of d.toString()) {
            if (ch !== '\r') { linea += ch; if (!pass) s.write(ch); continue }
            const l = linea.trim(); linea = ''; s.write('\r\n')
            if (pass) { pass = false; nivel = 1; p(); continue }
            if (l === 'enable') { if (m.enable) { pass = true; s.write('Password: ') } else { nivel = 1; p() } }
            else if (l === 'config' || l === 'conf t') { nivel = 2; p() }
            else if (l === 'quit' || l === 'exit') { nivel = Math.max(0, nivel - 1); p() }
            else { s.write((m.respuestas[l] ?? '') + '\r\n'); p() }
          }
        })
      })
    }))
  })
  return new Promise((res) => srv.listen(port, '127.0.0.1', () => res(srv)))
}

const sb = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!)
const { data } = await sb.auth.signInWithPassword({ email: 'desarrollo@fibratec.mx', password: process.env.E2E_PASS! })
const H = { Authorization: `Bearer ${data.session!.access_token}`, 'Content-Type': 'application/json' }
const raw = (m: string, p: string, b?: unknown) => fetch('http://localhost:3000/api' + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })
const call = async (m: string, p: string, b?: unknown): Promise<[number, any]> => { const r = await raw(m, p, b); return [r.status, await r.json().catch(() => ({}))] }
let fallos = 0
const t = (n: string, ok: boolean, extra = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, extra); if (!ok) fallos++ }

const mkUsuarios: string[] = []
const sh = await servidor(2501, { prompts: ['MA5800>', 'MA5800#', 'MA5800(config)#'], enable: false, usuarios: [], respuestas: { 'display version': 'VERSION : V100R018', 'display current-configuration | no-more': CONFIG('huawei') } })
const sv = await servidor(2502, { prompts: ['OLT>', 'OLT#', 'OLT(config)#'], enable: true, usuarios: [], respuestas: { 'show version': 'V-SOL v1', 'show running-config': CONFIG('vsol') } })
const sz = await servidor(2503, { prompts: ['ZXAN>', 'ZXAN#', 'ZXAN(config)#'], enable: true, usuarios: [], respuestas: { 'show version': 'ZTE C300', 'show run': CONFIG('zte') } })
const sm = await servidor(2504, { prompts: ['[admin@RB-FAKE] >', '[admin@RB-FAKE] >', '[admin@RB-FAKE] >'], enable: false, usuarios: mkUsuarios, respuestas: { '/export hide-sensitive': '# jan/01/2026 by RouterOS 7\n/ip address\nadd address=192.168.88.1/24 interface=ether1\n/system identity\nset name=RB-FAKE\n# fin' } })
const fake = await startFakeRouterOS(28728, { user: 'admin', password: 'pw' })

const ids: { tipo: 'olt' | 'mk'; id: string }[] = []
const mkOlt = async (brand: string, port: number) => {
  const [s, j] = await call('POST', '/olt-devices', { nombre: `BK-${brand}`, brand, host: '127.0.0.1', ssh_port: port, username: 'u', password: 'p', enable_pass: 'e' })
  if (s !== 201) throw new Error(`no se pudo crear OLT ${brand}: ${JSON.stringify(j)}`)
  ids.push({ tipo: 'olt', id: j.id }); return j.id as string
}

try {
  for (const [brand, port, marca] of [['huawei', 2501, 'huawei'], ['vsol', 2502, 'vsol'], ['zte', 2503, 'zte']] as const) {
    const id = await mkOlt(brand, port)
    const [s, b] = await call('POST', `/olt-backups/${id}`)
    t(`backup OLT ${marca} → 201`, s === 201 && b.tamano_kb > 0, JSON.stringify(b).slice(0, 90))
    const [, lst] = await call('GET', `/olt-backups/${id}`)
    t(`  listado sin contenido`, lst.length === 1 && lst[0].contenido === undefined)
    const r = await raw('GET', `/olt-backups/${id}/${b.id}/download`)
    const txt = await r.text()
    t(`  descarga con la config y nombre de archivo`, txt.includes(`configuracion de ${marca}`) && /filename="BK-.*-config-.*\.txt"/.test(r.headers.get('content-disposition') ?? ''), r.headers.get('content-disposition') ?? '')
  }

  const [sm1, mk] = await call('POST', '/mikrotik-devices', { nombre: 'BK-MK', host: '127.0.0.1', port: 28728, ssh_port: 2504, username: 'admin', password: 'pw' })
  t('MikroTik creado con ssh_port', sm1 === 201 && mk.ssh_port === 2504, JSON.stringify(mk).slice(0, 80))
  ids.push({ tipo: 'mk', id: mk.id })
  const [sb1, bk] = await call('POST', `/mikrotik-backups/${mk.id}`)
  t('backup MikroTik por SSH /export → 201', sb1 === 201 && bk.tamano_kb > 0, JSON.stringify(bk).slice(0, 90))
  t('  el login SSH usa sufijos +ct512w (sin colores/paginación)', mkUsuarios.includes('admin+ct512w'), mkUsuarios.join(','))
  const r = await raw('GET', `/mikrotik-backups/${mk.id}/${bk.id}/download`)
  const txt = await r.text()
  t('  descarga .rsc con la config, sin la línea de prompt', txt.includes('add address=192.168.88.1/24') && !txt.includes('[admin@RB-FAKE] >') && /\.rsc"/.test(r.headers.get('content-disposition') ?? ''), txt.slice(0, 60))
  const [, lst] = await call('GET', `/mikrotik-backups/${mk.id}`)
  t('  listado sin contenido', lst.length === 1 && lst[0].contenido === undefined)
  const [sd] = await call('DELETE', `/mikrotik-backups/${mk.id}/${bk.id}`)
  t('  borrar backup', sd === 200)

  // SSH inalcanzable → error claro, nada guardado
  await call('PATCH', `/mikrotik-devices/${mk.id}`, { ssh_port: 2599 })
  const [se, ej] = await call('POST', `/mikrotik-backups/${mk.id}`)
  t('SSH cerrado → 502 con explicación (no se guarda nada)', se === 502 && /SSH/.test(ej.error), ej.error)
  const [, vacio] = await call('GET', `/mikrotik-backups/${mk.id}`)
  t('  sin backups guardados', vacio.length === 0)
} finally {
  for (const e of ids) await call('DELETE', e.tipo === 'olt' ? `/olt-devices/${e.id}` : `/mikrotik-devices/${e.id}`)
  for (const s of [sh, sv, sz, sm]) s.close()
  fake.close()
}
console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo OK')
process.exit(fallos ? 1 : 0)
