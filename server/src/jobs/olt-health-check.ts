// Salud del equipo — SOLO brand='huawei' (filtro obligatorio: mandar estos comandos a V-SOL/ZTE rompe la conexión).
// V-SOL/ZTE no exponen CPU/memoria/temperatura (05 §5.6): ahí el panel muestra "—".
//
// Comandos de salud verificados contra una MA5800-X17 real (R021C11), todos de SOLO LECTURA:
//   display cpu 0/<slot>          → "CPU occupancy: 9%"
//   display mem 0/<slot>          → "Memory occupancy: 49%"
//   display temperature 0/<slot>  → "The temperature of the board:  34C(  93F)"
// (sin <slot>, `display cpu` / `display mem` se quedan esperando; las tarjetas con falla responden "Failure: Board fault")
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { huaweiLeer, parseBoards, parseCpu, parseMem, parseTemp, cmd } from '../ssh/huawei-client.ts'
import type { OltRow } from '../lib/olt.ts'
import { conexion } from '../lib/olt.ts'

const SALUD_CADA_MS = 5 * 60_000 // CPU/mem/temperatura por tarjeta cada 5 min (son decenas de comandos); versión/uptime cada minuto
const SALUDABLE = /^(Normal|Active_normal|Standby_normal)$/i

export interface SaludTarjeta { slot: number; tarjeta: string; estado: string; cpu: number | null; mem: number | null; temp: number | null }

/** Mide cada tarjeta en buen estado. Las que fallan o no soportan un dato quedan en null (nunca se inventa un valor). */
export async function medirTarjetas(o: OltRow): Promise<SaludTarjeta[]> {
  const [b] = await huaweiLeer(conexion(o), [cmd.board(0)], 25_000)
  const tarjetas = parseBoards(b?.salida ?? '').filter((x) => SALUDABLE.test(x.estado))
  if (!tarjetas.length) return []
  const r = await huaweiLeer(conexion(o), tarjetas.flatMap((x) => [cmd.cpu(x.slot), cmd.mem(x.slot), cmd.temp(x.slot)]), 20_000)
  return tarjetas.map((x, i) => ({
    slot: x.slot, tarjeta: x.tipo, estado: x.estado,
    cpu: parseCpu(r[i * 3]?.salida ?? ''), mem: parseMem(r[i * 3 + 1]?.salida ?? ''), temp: parseTemp(r[i * 3 + 2]?.salida ?? ''),
  }))
}

/** CPU/memoria del sistema = tarjeta de control principal (Active_normal); temperatura = la MÁS alta de todas las tarjetas. */
export function resumirSalud(t: SaludTarjeta[]) {
  const principal = t.find((x) => /^Active_normal$/i.test(x.estado)) ?? t[0]
  const temps = t.map((x) => x.temp).filter((x): x is number => x != null)
  return {
    cpu_percent: principal?.cpu ?? null,
    memoria_percent: principal?.mem ?? null,
    temperatura_c: temps.length ? Math.max(...temps) : null,
  }
}

export async function chequearHuawei(o: OltRow) {
  try {
    const r = await huaweiLeer(conexion(o), ['display version', 'display sysuptime'], 25_000)
    const [ver, up] = r.map((x) => x.salida)
    await db.from('olt_devices').update({
      last_test_ok: true, last_test_at: new Date().toISOString(),
      firmware_version: ver?.match(/VERSION\s*:\s*(\S+)/i)?.[1] ?? null,
      uptime_texto: up?.match(/(\d+\s*day.*)/i)?.[1]?.trim() ?? up?.split('\n').find((l) => /uptime|run/i.test(l))?.trim() ?? null,
    }).eq('id', o.id).eq('tenant_id', o.tenant_id)
  } catch {
    await db.from('olt_devices').update({ last_test_ok: false, last_test_at: new Date().toISOString() }).eq('id', o.id).eq('tenant_id', o.tenant_id)
    return // sin conexión no se intenta medir
  }

  const ultima = o.salud_at ? new Date(String(o.salud_at)).getTime() : 0
  if (Date.now() - ultima < SALUD_CADA_MS) return
  try {
    const tarjetas = await medirTarjetas(o)
    if (!tarjetas.length) return
    await db.from('olt_devices').update({
      ...resumirSalud(tarjetas), salud_boards: tarjetas, salud_at: new Date().toISOString(),
    }).eq('id', o.id).eq('tenant_id', o.tenant_id)
  } catch (e) {
    // Si la medición falla se conservan los últimos valores buenos
    console.error('[salud]', o.nombre, (e as Error).message)
  }
}

export async function correrHealthCheck() {
  const { data } = await db.from('olt_devices').select('*').eq('brand', 'huawei') // ← filtro obligatorio
  await Promise.allSettled((data ?? []).map((o) => chequearHuawei(o as OltRow)))
}
