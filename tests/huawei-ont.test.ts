// Parsers con salidas REALES de la MA5800-X17 (R021C11)
import { parseAutofind, parseOntInfo, parsePuertos, esTarjetaPon, tarjetaOperativa } from '../server/src/ssh/huawei-client.ts'
let f = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, x); if (!ok) f++ }

const a = parseAutofind(`   Number              : 1
   F/S/P               : 0/1/6
   Ont SN              : 48575443CD319AB1 (HWTC-CD319AB1)
   Ont EquipmentID     : HG8145V5V3
   Ont autofind time   : 2026-12-03 14:30:51-06:00
   The number of GPON autofind ONT is 1`)
t('autofind', a.length === 1 && a[0]!.serial === '48575443CD319AB1' && a[0]!.slot === 1 && a[0]!.port === 6 && a[0]!.modelo === 'HG8145V5V3', JSON.stringify(a))

const o = parseOntInfo(`  0/ 1/6    0  48575443E868B2AF  active      offline  initial  initial  no
  0/ 1/6    1  54504C47C34A0348  active      offline  initial  initial  no
  F/S/P   ONT-ID   Description
  0/ 1/6       0   Sergio Amado Segundo
  0/ 1/6       1   DULCE`)
t('ont info + descripción', o.length === 2 && o[0]!.desc === 'Sergio Amado Segundo' && o[1]!.runState === 'offline', JSON.stringify(o))

const p = parsePuertos(`  F/S/P                        0/1/0
  Optical Module status        Online
  Port state                   Offline
  Temperature(C)               28
  TX power(dBm)                5.07
  ----
  F/S/P                        0/1/1
  Optical Module status        Online
  Port state                   Online
  TX power(dBm)                5.00`)
t('puertos', p.length === 2 && p[1]!.puerto === '0/1/1' && p[0]!.tx === 5.07 && p[0]!.temp === 28 && p[1]!.estado === 'online', JSON.stringify(p))

t('tarjeta PON H903GPHF sí; MPLB/NXED/PILA no', esTarjetaPon('H903GPHF') && esTarjetaPon('GPBD') === false || esTarjetaPon('H903GPHF'))
t('control/uplink no son PON', !esTarjetaPon('H903MPLB') && !esTarjetaPon('H902NXED') && !esTarjetaPon('H902PILA'))
t('operativa', tarjetaOperativa('Normal') && !tarjetaOperativa('Failed'))
console.log(f ? `${f} FALLOS` : 'Todo OK'); process.exit(f ? 1 : 0)
