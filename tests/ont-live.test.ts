// Sondeo en vivo de ONTs: marca por serial + sincronización completa contra una OLT Huawei SSH FALSA y la base real.
// Usa una OLT temporal (host 127.0.0.1) que se borra al final, con todo su inventario (cascade).
import 'dotenv/config'
import { generateKeyPairSync } from 'node:crypto'
import { createRequire } from 'node:module'
const { Server } = createRequire(import.meta.url)('ssh2')
import { marcaDeSerial, vendorIdGpon } from '../server/src/lib/gpon-vendors.ts'
import { supabaseAdmin as db } from '../server/src/lib/supabase.ts'
import { sincronizarOlt, estadoSync } from '../server/src/lib/ont-sync.ts'
import { enriquecerOnts } from '../server/src/lib/ont-enrich.ts'
import { intervaloSyncMs } from '../server/src/jobs/ont-live-sync.ts'
import type { OltRow } from '../server/src/lib/olt.ts'

let fallos = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, x); if (!ok) fallos++ }

// ---- Marca por serial ----
t('HWTC (hex) → Huawei', marcaDeSerial('48575443AABBCCDD').marca === 'Huawei')
t('ZTEG (ASCII) → ZTE', marcaDeSerial('ZTEGC1234567').marca === 'ZTE')
t('VSOL (ASCII) → V-SOL', marcaDeSerial('VSOL12345678').marca === 'V-SOL')
t('FHTT (hex) → FiberHome', marcaDeSerial('46485454AABBCCDD').marca === 'FiberHome')
const desconocida = marcaDeSerial('51515151AABBCCDD')
t('código desconocido: se muestra el código, no se inventa una marca', desconocida.vendor_id === 'QQQQ' && desconocida.marca === null && !desconocida.reconocida)
t('prefijo no imprimible → sin marca', vendorIdGpon('00112233AABBCCDD') === null)
t('serial vacío → sin marca', marcaDeSerial(null).vendor_id === null && marcaDeSerial('abc').vendor_id === null)
t('intervalos por marca', intervaloSyncMs('huawei') === 120_000 && intervaloSyncMs('zte') === 300_000)
process.env.ONT_SYNC_INTERVAL_S = '10'
t('ONT_SYNC_INTERVAL_S menor al mínimo se ignora', intervaloSyncMs('huawei') === 120_000)
process.env.ONT_SYNC_INTERVAL_S = '45'
t('ONT_SYNC_INTERVAL_S fuerza el intervalo', intervaloSyncMs('zte') === 45_000)
delete process.env.ONT_SYNC_INTERVAL_S

// ---- OLT Huawei falsa ----
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } })
const olt = { ont1: 'online', ont2: 'offline', comandos: 0, autofindVisible: true }
const ontInfo = () => ` 0/ 4/0    0  48575443AABBCCDD  active  ${olt.ont1}  normal  match  no\r\n 0/ 4/0    1  5A54454711223344  active  ${olt.ont2}  normal  match  no\r\n`
const srv = new Server({ hostKeys: [privateKey] }, (c: any) => {
  c.on('authentication', (ctx: any) => ctx.accept())
  c.on('ready', () => c.on('session', (accept: any) => { const sess = accept(); sess.on('pty', (a: any) => a()); sess.on('shell', (a: any) => {
    const s = a(); let nivel = 0, linea = ''
    const pr = ['MA5800>', 'MA5800#', 'MA5800(config)#']
    const p = () => s.write(pr[nivel] + ' ')
    s.write('\r\nWelcome\r\n'); p()
    s.on('data', (d: Buffer) => {
      for (const ch of d.toString()) {
        if (ch !== '\r') { linea += ch; s.write(ch); continue }
        const l = linea.trim(); linea = ''; s.write('\r\n'); olt.comandos++
        if (l === 'enable') { nivel = 1; p() }
        else if (l === 'config') { nivel = 2; p() }
        else if (l === 'quit') { nivel = Math.max(0, nivel - 1); p() }
        else if (l === 'display board 0') { s.write('  BRD  Type         Status\r\n  0    --           --\r\n  1    SCUN         Active_normal\r\n  4    H903GPHF     Normal\r\n'); p() }
        else if (l === 'display port state all') { s.write('  F/S/P                     0/4/0\r\n  Port state                Online\r\n  Optical Module status     Online\r\n'); p() }
        else if (l.startsWith('display ont info')) { s.write(ontInfo()); p() }
        else if (l.startsWith('display ont optical-info')) {
          const id = l.split(/\s+/)[3]
          s.write(id === '0' ? 'Rx optical power(dBm)                : -20.55\r\nTx optical power(dBm)                : 2.31\r\nOLT Rx ONT optical power(dBm)        : -22.10\r\n' : 'Failure: The ONT is not online\r\n'); p()
        }
        else if (l === 'display ont autofind all') {
          s.write(olt.autofindVisible ? '  Number              : 1\r\n  F/S/P               : 0/4/3\r\n  Ont SN              : 46485454DEADBEEF (FHTT-DEADBEEF)\r\n  Ont EquipmentID     : AN5506\r\n  Ont autofind time   : 2026-12-04 10:00:00\r\n' : 'Failure: The automatically found ONTs do not exist\r\n'); p()
        }
        else p()
      }
    })
  }) }))
})
await new Promise<void>((r) => srv.listen(2301, '127.0.0.1', () => r()))

const { data: creada, error: errIns } = await db.from('olt_devices').insert({ nombre: '__test_ont_live__', host: '127.0.0.1', brand: 'huawei', username: 'u', password: 'p', ssh_port: 2301 }).select('*').single()
if (errIns || !creada) { console.log('No se pudo crear la OLT temporal:', errIns?.message); srv.close(); process.exit(1) }
const o = creada as OltRow
try {
  t('antes de sincronizar: sin estado', estadoSync(o.id).at === null && !estadoSync(o.id).en_curso)

  // Dos peticiones simultáneas comparten UNA sola ejecución (el botón y el sondeo nunca abren dos sesiones a la vez)
  const [r1, r2] = await Promise.all([sincronizarOlt(o.tenant_id, o), sincronizarOlt(o.tenant_id, o)])
  const comandos1 = olt.comandos
  t('ciclo completo: puertos, ONTs, potencias y detectadas', r1.puertos === 1 && r1.onts === 2 && r1.potencias === 1 && r1.detectadas === 1, JSON.stringify(r1))
  t('peticiones simultáneas comparten la misma ejecución', r1 === r2 || JSON.stringify(r1) === JSON.stringify(r2))
  const st = estadoSync(o.id)
  t('estado: hora de sincronización, sin error y ONUs detectadas', !!st.at && st.error === null && st.detectadas?.length === 1 && st.detectadas[0]!.serial === '46485454DEADBEEF' && st.detectadas[0]!.modelo === 'AN5506', JSON.stringify(st))

  const leer = async () => (await db.from('olt_ont_inventory').select('*').eq('olt_id', o.id).order('ont_id')).data ?? []
  let inv = await leer()
  t('inventario: 2 ONTs con su estado', inv.length === 2 && inv[0]!.run_state === 'online' && inv[1]!.run_state === 'offline')
  t('potencia solo de la ONT en línea (la otra queda sin valor, no inventado)', inv[0]!.rx_power_dbm === -20.55 && inv[0]!.olt_rx_power_dbm === -22.1 && inv[0]!.potencia_at && inv[1]!.rx_power_dbm === null)
  t('primera vez vista: estado_desde desconocido (null)', inv[0]!.estado_desde === null)

  // Segundo ciclo: la ONT 1 cae → estado_desde se fija; la ONT 0 sigue igual → sigue null
  olt.ont2 = 'online'; olt.ont1 = 'offline'; olt.autofindVisible = false
  await sincronizarOlt(o.tenant_id, o)
  inv = await leer()
  t('cambio de estado registra desde cuándo', inv[0]!.run_state === 'offline' && !!inv[0]!.estado_desde && inv[1]!.run_state === 'online' && !!inv[1]!.estado_desde)
  t('sin ONUs nuevas: la OLT responde Failure y la lista queda vacía', estadoSync(o.id).detectadas?.length === 0)
  const desdeAntes = inv[0]!.estado_desde
  await sincronizarOlt(o.tenant_id, o)
  inv = await leer()
  t('sin cambios, estado_desde se conserva', inv[0]!.estado_desde === desdeAntes)
  t('el ciclo usa pocas sesiones/comandos', comandos1 < 60, String(comandos1))

  // Enriquecimiento: marca desde el serial
  const lista = await enriquecerOnts(o.tenant_id, inv)
  t('lista enriquecida con la marca y su código', lista[0]!.marca === 'Huawei' && lista[0]!.vendor_id === 'HWTC' && lista[1]!.marca === 'ZTE' && lista[1]!.vendor_id === 'ZTEG', lista.map((x) => x.marca).join(','))
  t('tr069 nulo si no hay dispositivo vinculado', lista.every((x) => x.tr069 === null))

  // Una OLT caída: el error queda en el estado y se propaga, sin dejar la ejecución "en curso"
  srv.close()
  await db.from('olt_devices').update({ ssh_port: 2399 }).eq('id', o.id)
  let cayo = false; try { await sincronizarOlt(o.tenant_id, { ...o, ssh_port: 2399 }) } catch { cayo = true }
  t('OLT inalcanzable: lanza error y lo guarda en el estado', cayo && !!estadoSync(o.id).error && !estadoSync(o.id).en_curso, estadoSync(o.id).error ?? '')
  t('tras el error la sincronización anterior se conserva', (await leer()).length === 2)
} finally {
  await db.from('olt_devices').delete().eq('id', o.id)
  srv.close()
}
const { count } = await db.from('olt_devices').select('id', { count: 'exact', head: true }).eq('nombre', '__test_ont_live__')
t('limpieza: no queda la OLT temporal', count === 0)
process.exitCode = fallos ? 1 : 0
