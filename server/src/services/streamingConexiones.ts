// "Dispositivo conectado" = IP distinta que pidió segmentos/playlist de la credencial en los últimos 20 s.
const VENTANA_MS = 20_000
const vistos = new Map<string, Map<string, number>>() // credencialId → ip → último pedido

function limpiar(m: Map<string, number>, ahora: number) {
  for (const [ip, t] of m) if (ahora - t > VENTANA_MS) m.delete(ip)
}

export function conexionesActivas(credencialId: string): number {
  const m = vistos.get(credencialId); if (!m) return 0
  limpiar(m, Date.now()); return m.size
}

/** Registra el pedido. Devuelve false si es una IP nueva y ya se llegó al máximo. */
export function registrarPedido(credencialId: string, ip: string, max: number): boolean {
  const ahora = Date.now()
  let m = vistos.get(credencialId)
  if (!m) { m = new Map(); vistos.set(credencialId, m) }
  limpiar(m, ahora)
  if (!m.has(ip) && m.size >= max) return false
  m.set(ip, ahora); return true
}

setInterval(() => { const a = Date.now(); for (const [k, m] of vistos) { limpiar(m, a); if (!m.size) vistos.delete(k) } }, 60_000).unref()
