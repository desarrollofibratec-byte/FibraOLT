// Tasa (Mbps) a partir de contadores acumulados. Se calcula AL LEER; en la base solo se guardan bytes crudos.
export const RANGOS = {
  '30m': { ms: 30 * 60_000, bucketMs: 60_000 },
  '1h': { ms: 3600_000, bucketMs: 60_000 },
  '1d': { ms: 24 * 3600_000, bucketMs: 15 * 60_000 },
  '1w': { ms: 7 * 24 * 3600_000, bucketMs: 2 * 3600_000 },
} as const
export type Rango = keyof typeof RANGOS

export interface Muestra { bytes_received: number | string | null; bytes_sent: number | string | null; collected_at: string }
export interface PuntoTasa { t: string; in_mbps: number; out_mbps: number }

export function calcularSerie(filas: Muestra[], rango: Rango): PuntoTasa[] {
  const { bucketMs } = RANGOS[rango]
  const cubos = new Map<number, { rx: number[]; tx: number[] }>()
  for (let i = 1; i < filas.length; i++) {
    const a = filas[i - 1]!, b = filas[i]!
    if (a.bytes_received == null || b.bytes_received == null || a.bytes_sent == null || b.bytes_sent == null) continue
    const t2 = new Date(b.collected_at).getTime()
    const deltaS = (t2 - new Date(a.collected_at).getTime()) / 1000
    const dRx = Number(b.bytes_received) - Number(a.bytes_received)
    const dTx = Number(b.bytes_sent) - Number(a.bytes_sent)
    // Contador reiniciado (CPE rebooteado): se descarta el intervalo, nunca se muestra un pico negativo
    if (deltaS <= 0 || dRx < 0 || dTx < 0) continue
    const k = Math.floor(t2 / bucketMs) * bucketMs
    const c = cubos.get(k) ?? { rx: [], tx: [] }
    c.rx.push((dRx * 8) / deltaS / 1_000_000)
    c.tx.push((dTx * 8) / deltaS / 1_000_000)
    cubos.set(k, c)
  }
  const prom = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length
  return [...cubos.entries()].sort((x, y) => x[0] - y[0]).map(([k, c]) => ({ t: new Date(k).toISOString(), in_mbps: prom(c.rx), out_mbps: prom(c.tx) }))
}
