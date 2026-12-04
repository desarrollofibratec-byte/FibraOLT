import net from 'node:net'

/**
 * Comprueba que host:puerto acepta conexiones TCP. Lanza un Error con un motivo legible si no
 * (apagado, cable/ruta caída, puerto cerrado, firewall). No envía datos ni abre sesión.
 */
export function puertoAbierto(host: string, port: number, ms = 4000): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host, port })
    const fin = (err?: Error) => { s.destroy(); if (err) reject(err); else resolve() }
    s.setTimeout(ms, () => fin(new Error(`sin respuesta de ${host}:${port} tras ${ms / 1000} s (equipo apagado, sin ruta o firewall)`)))
    s.once('error', (e: NodeJS.ErrnoException) => fin(new Error(`no se pudo abrir ${host}:${port} (${e.code ?? e.message})`)))
    s.once('connect', () => fin())
  })
}
