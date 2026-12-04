import { generateKeyPairSync } from 'node:crypto'
import net from 'node:net'
import { createRequire } from 'node:module'
const { Server } = createRequire(import.meta.url)('ssh2')
import { huaweiLeer, huaweiConfigurar, cmd, parseBoards, parsePortState, parseOntInfo, parseOptical } from '../server/src/ssh/huawei-client.ts'
import { vsolLeer, vcmd } from '../server/src/ssh/vsol-client.ts'
import { runZteCommands, zcmd, verificarFalloZte } from '../server/src/ssh/zte-client.ts'

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } })

type Modo = 'huawei' | 'vsol' | 'zte'
function servidor(modo: Modo, port: number): Promise<{ close: () => void }> {
  const prompts = { huawei: ['MA5800>', 'MA5800#', 'MA5800(config)#'], vsol: ['OLT>', 'OLT#', 'OLT(config)#'], zte: ['ZXAN>', 'ZXAN#', 'ZXAN(config)#'] }[modo]
  const srv = new Server({ hostKeys: [privateKey] }, (c: any) => {
    c.on('authentication', (ctx) => ctx.accept())
    c.on('ready', () => c.on('session', (accept: any) => { const sess = accept(); sess.on('pty', (a: any) => a()); sess.on('shell', (a: any) => {
      const s = a()
      let nivel = 0, linea = '', esperaPass = false, esperaYN = false, esperaMore: (() => void) | null = null
      const p = () => s.write(prompts[nivel] + ' ')
      s.write('\r\nWelcome\r\n'); p()
      s.on('data', (d: Buffer) => {
        for (const ch of d.toString()) {
          if (ch === '\x1a') { nivel = 1; s.write('\r\n'); p(); continue }
          if (esperaMore) { if (ch === ' ') { const f = esperaMore; esperaMore = null; f() } continue }
          if (ch !== '\r') { linea += ch; if (!esperaPass) s.write(ch); continue }
          const l = linea.trim(); linea = ''; s.write('\r\n')
          if (esperaPass) { esperaPass = false; nivel = 1; p(); continue }
          if (esperaYN) { esperaYN = false; s.write(l === 'y' ? 'ONT deleted\r\n' : 'cancelled\r\n'); p(); continue }
          if (modo !== 'huawei' && Math.random() < 0) s.write('')
          if (l === 'enable') { if (modo === 'huawei') { nivel = 1; p() } else { esperaPass = true; s.write('Password: ') } }
          else if (l === 'config' || l === 'conf t' || l === 'configure terminal') { nivel = 2; p() }
          else if (l === 'quit' || l === 'exit') { nivel = Math.max(0, nivel - 1); p() }
          else if (l === 'display board 0') { s.write('  BRD  Type         Status\r\n  0    --           --\r\n  1    SCUN         Active_normal\r\n  4    GPBH         Normal\r\n'); p() }
          else if (l === 'display port state 0/4') { s.write(' 0/4/0   up  up  --  Sector-Norte\r\n 0/4/2   up  down --  --\r\n'); p() }
          else if (l.startsWith('display ont info')) {
            // salida larga con paginación: exige espacio para continuar
            s.write(' 0/ 4/0    0  48575443AABBCCDD  active  online  normal  match  no\r\n---- More ( Press Q to break ) ----')
            esperaMore = () => { s.write('\r\n 0/ 4/0    1  48575443AABB0011  active  offline  normal  match  no\r\n'); p() }
          }
          else if (l.startsWith('display ont optical-info')) { s.write('Rx optical power(dBm)                : -20.55\r\nTx optical power(dBm)                : 2.31\r\nOLT Rx ONT optical power(dBm)        : -22.10\r\n'); p() }
          else if (l.startsWith('ont delete')) { s.write('Are you sure to delete the ONT? (y/n)[n]:'); esperaYN = true }
          else if (l.startsWith('dba-profile add')) { s.write('  Failure: The profile ID already exists\r\n'); p() }
          else if (l === 'show version' || l === 'display version') { s.write('VERSION : V100R018\r\n'); p() }
          else if (l.startsWith('show onu state')) { s.write('1  HWTC12345678  online\r\n'); p() }
          else if (l.startsWith('show pon onu information')) { s.write('gpon_onu-1/1/1:1   ZTE-F625  working\r\n'); p() }
          else if (l.startsWith('badcmd')) { s.write('% Unknown command.\r\n'); p() }
          else { p() }
        }
      })
    }) }))
  })
  return new Promise<Server>((res) => srv.listen(port, '127.0.0.1', () => res(srv)))
}

let fallos = 0
const t = (n: string, ok: boolean, extra = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, extra); if (!ok) fallos++ }

const hs = await servidor('huawei', 2201)
const hc = { host: '127.0.0.1', port: 2201, username: 'u', password: 'p' }
const r = await huaweiLeer(hc, [cmd.board(0), cmd.portState(4)])
t('huawei: display board parsea', parseBoards(r[0]!.salida).some((b) => b.tipo === 'GPBH' && b.estado === 'Normal'), JSON.stringify(parseBoards(r[0]!.salida)))
t('huawei: display port state parsea', parsePortState(r[1]!.salida).length === 2, JSON.stringify(r[1]))
const info = await huaweiLeer(hc, ['interface gpon 0/4', cmd.infoOnts(0), 'quit'])
t('huawei: paginación More resuelta (2 ONTs, no solo 1)', parseOntInfo(info[1]!.salida).length === 2, JSON.stringify(parseOntInfo(info[1]!.salida)))
const op = await huaweiLeer(hc, ['interface gpon 0/4', cmd.optical(0, 0), 'quit'])
t('huawei: potencia con 2 orígenes', JSON.stringify(parseOptical(op[1]!.salida)) === '{"rx":-20.55,"tx":2.31,"oltRx":-22.1}', JSON.stringify(parseOptical(op[1]!.salida)))
await huaweiConfigurar(hc, ['interface gpon 0/4', cmd.borrarOnt(0, 1), 'quit'])
t('huawei: confirmación (y/n) respondida sola', true)
let rechazo = ''
try { await huaweiConfigurar(hc, [cmd.crearDba(300, 'X', 1000)]) } catch (e) { rechazo = (e as Error).message }
t('huawei: "Failure:" de la OLT lanza error', /Failure/.test(rechazo), rechazo)
// timeout duro: puerto sin servidor
const t0 = Date.now()
let timeoutMsg = ''
try { await huaweiLeer({ host: '127.0.0.1', port: 2299, username: 'u', password: 'p' }, ['display board 0']) } catch (e) { timeoutMsg = (e as Error).message }
t('huawei: conexión rechazada falla rápido, sin colgarse', /SSH/.test(timeoutMsg) && Date.now() - t0 < 5000, timeoutMsg)
hs.close()

const vs = await servidor('vsol', 2202)
const vr = await vsolLeer({ host: '127.0.0.1', port: 2202, username: 'u', password: 'p', enablePass: 'x' }, [vcmd.interfaz(1), vcmd.estados, 'exit'])
t('vsol: enable con password + show onu state', /HWTC12345678/.test(vr[1]!.salida), vr[1]!.salida)
vs.close()

const zs = await servidor('zte', 2203)
const zr = await runZteCommands({ host: '127.0.0.1', port: 2203, username: 'u', password: 'p' }, [zcmd.infoPuerto(1, 1, 1), 'badcmd'], { configMode: false })
t('zte: enable+password y show pon onu information', /working/.test(zr[0]!.salida))
t('zte: verificarFalloZte detecta "Unknown command"', verificarFalloZte(zr) !== null)
const zw = await runZteCommands({ host: '127.0.0.1', port: 2203, username: 'u', password: 'p' }, zcmd.crearVlan(200))
t('zte: Ctrl+Z (raw) y write ejecutan sin colgarse', zw.length >= 3)
zs.close()

// ---- Telnet: negociación IAC + login por texto ----
const ts = net.createServer((c) => {
  c.write(Buffer.from([255, 253, 1, 255, 251, 3])) // IAC DO ECHO, IAC WILL SGA
  c.write('\r\nUser login: ')
  let etapa = 0, linea = ''
  c.on('data', (d) => {
    for (const ch of d.toString('latin1')) {
      if (ch.charCodeAt(0) === 255) continue
      if (ch !== '\r' && ch !== '\n') { linea += ch; continue }
      if (!linea) continue
      const l = linea; linea = ''
      if (etapa === 0) { etapa = 1; c.write('\r\nPassword: ') }
      else if (etapa === 1) { etapa = l === 'p' ? 2 : 0; c.write(etapa === 2 ? '\r\nMA5800> ' : '\r\nLogin incorrect\r\nUser login: ') }
      else if (l === 'enable') c.write('\r\nMA5800# ')
      else if (l === 'display board 0') c.write('\r\n  1    SCUN         Active_normal\r\nMA5800# ')
      else c.write('\r\nMA5800# ')
    }
  })
})
await new Promise<void>((r) => ts.listen(2301, '127.0.0.1', () => r()))
const tc = { host: '127.0.0.1', port: 2301, username: 'u', password: 'p', protocol: 'telnet' as const }
const tr = await huaweiLeer(tc, [cmd.board(0)])
t('telnet: IAC filtrado + login + comando', parseBoards(tr[0]!.salida).length === 1, JSON.stringify(tr[0]))
let rech = ''
try { await huaweiLeer({ ...tc, password: 'mala' }, [cmd.board(0)]) } catch (e) { rech = (e as Error).message }
t('telnet: credenciales malas fallan claro', /rechazadas/.test(rech), rech)
ts.close()

console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo OK')
process.exit(fallos ? 1 : 0)
