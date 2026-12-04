import { conMikrotik, leer, HARD_TIMEOUT_MS } from '../server/src/mikrotik/client.ts'
import { startFakeRouterOS, startAgujeroNegro } from './fake-routeros-server.ts'

let fallos = 0
const t = (n: string, ok: boolean, extra = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, extra); if (!ok) fallos++ }
const cred = (puerto: number, password = 'pw', tls = false) => ({ host: '127.0.0.1', port: puerto, username: 'admin', password, use_tls: tls })

const fake = await startFakeRouterOS(28728, { user: 'admin', password: 'pw' })

const id = await conMikrotik(cred(28728), async (api) => (await leer(api, '/system/identity/print'))[0]?.name)
t('login + /system/identity/print por API binaria', id === 'RB-FAKE', String(id))

let msg = ''
try { await conMikrotik(cred(28728, 'mala'), (api) => leer(api, '/system/identity/print')) } catch (e) { msg = (e as Error).message }
t('credenciales malas → error legible', /MikroTik:/.test(msg), msg)

let rechazo = ''
const t0 = Date.now()
try { await conMikrotik(cred(28799), (api) => leer(api, '/system/identity/print')) } catch (e) { rechazo = (e as Error).message }
t('puerto cerrado falla rápido', /MikroTik:/.test(rechazo) && Date.now() - t0 < 5000, `${rechazo} (${Date.now() - t0} ms)`)

// Bug real: el puerto acepta y no contesta → connect() nunca resuelve. Debe cortar en ≤ HARD_TIMEOUT_MS (+ cierre 3 s)
const ag = await startAgujeroNegro(28730)
for (const tls of [false, true]) {
  const ti = Date.now(); let m = ''
  try { await conMikrotik(cred(28730, 'pw', tls), (api) => leer(api, '/system/identity/print')) } catch (e) { m = (e as Error).message }
  const ms = Date.now() - ti
  t(`agujero negro (${tls ? 'TLS' : 'plano'}) NO cuelga: corta en ≤ ${(HARD_TIMEOUT_MS + 3500) / 1000} s`, /Timeout|MikroTik/.test(m) && ms <= HARD_TIMEOUT_MS + 3500, `${m} (${ms} ms)`)
}
ag.close(); fake.close()
console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo OK')
process.exit(fallos ? 1 : 0)
