// Parsers de salud con salidas REALES capturadas de una MA5800-X17 (R021C11).
import { parseCpu, parseMem, parseTemp, parseBoards } from '../server/src/ssh/huawei-client.ts'
import { resumirSalud } from '../server/src/jobs/olt-health-check.ts'

let fallos = 0
const t = (n: string, ok: boolean, extra = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, extra); if (!ok) fallos++ }

t('CPU con línea previa de "board executing"', parseCpu('  Send message for inquiring board cpu occupancy successfully, board executing...\n  CPU occupancy: 9%') === 9)
t('CPU simple', parseCpu('  CPU occupancy: 7%') === 7)
t('Memoria', parseMem('  Memory occupancy: 49%') === 49)
t('Temperatura', parseTemp('  The temperature of the board:  34C(  93F) ') === 34)
t('Tarjeta con falla → null (no se inventa)', parseCpu('  Failure: Board fault') === null && parseTemp('  Failure: Board fault') === null)
t('Tarjeta sin soporte de temperatura → null', parseTemp("  Failure: This kind of board doesn't support querying board temperature") === null)

const boards = parseBoards(`  0
  1       H903GPHF   Normal
  2       H903GPHF   Failed                               Offline
  9       H903MPLB   Standby_normal
  10      H903MPLB   Active_normal
                                       20      H902PILA   Normal`)
t('parseBoards lee tarjetas (incluida la línea pegada) y estados', boards.length === 5 && boards.find((b) => b.slot === 20)?.estado === 'Normal', JSON.stringify(boards.map((b) => `${b.slot}:${b.estado}`)))

const r = resumirSalud([
  { slot: 1, tarjeta: 'H903GPHF', estado: 'Normal', cpu: 5, mem: 30, temp: 38 },
  { slot: 9, tarjeta: 'H903MPLB', estado: 'Standby_normal', cpu: 9, mem: 49, temp: 34 },
  { slot: 10, tarjeta: 'H903MPLB', estado: 'Active_normal', cpu: 7, mem: 50, temp: 45 },
  { slot: 20, tarjeta: 'H902PILA', estado: 'Normal', cpu: null, mem: null, temp: null },
])
t('resumen: CPU/mem de la control ACTIVA, temperatura = máxima', r.cpu_percent === 7 && r.memoria_percent === 50 && r.temperatura_c === 45, JSON.stringify(r))
t('resumen sin datos → todo null', JSON.stringify(resumirSalud([])) === '{"cpu_percent":null,"memoria_percent":null,"temperatura_c":null}')

console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo OK')
process.exit(fallos ? 1 : 0)
