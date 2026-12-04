// Cliente de la API BINARIA de RouterOS (paquete `routeros`, puerto 8728 / 8729 TLS). NO es la REST API.
// Toda operación contra el router pasa por conMikrotik → conTimeout: `api.connect()` de esta librería a veces
// nunca resuelve ni rechaza (bug confirmado, plano y TLS); sin timeout propio la petición quedaría colgada.
import { RouterOSAPI } from 'routeros'
import { HttpError } from '../lib/errors.ts'
// Comprobación TCP previa: la librería no rechaza la promesa cuando el puerto está cerrado, así que se falla rápido y claro aquí.
import { puertoAbierto } from '../lib/net.ts'

export const HARD_TIMEOUT_MS = (8 + 2) * 1000 // 8 s propios de la librería + 2 s de margen
export const CLOSE_TIMEOUT_MS = 3000

export interface MkCreds {
  host: string
  port: number
  username: string
  password: string
  use_tls: boolean
}

export function conTimeout<T>(promise: Promise<T>, ms: number, mensaje: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(mensaje)), ms)
    promise.then(
      (v) => { clearTimeout(timer); resolve(v) },
      (e) => { clearTimeout(timer); reject(e) },
    )
  })
}

/** Cierra con su propio timeout: close() también puede colgarse. Nunca lanza. */
export async function closeMikrotik(api: RouterOSAPI): Promise<void> {
  try { await conTimeout(api.close(), CLOSE_TIMEOUT_MS, 'Timeout cerrando la conexión') } catch { /* noop */ }
}

/**
 * Abre la conexión, ejecuta `fn` y cierra. Tope duro HARD_TIMEOUT_MS para conectar + operar.
 * Cualquier fallo del router sale como HttpError 502 con un mensaje legible.
 */
export async function conMikrotik<T>(c: MkCreds, fn: (api: RouterOSAPI) => Promise<T>): Promise<T> {
  const api = new RouterOSAPI({
    host: c.host,
    port: c.port,
    user: c.username,
    password: c.password,
    timeout: 8,
    // RouterOS suele usar certificados autofirmados; el tráfico va dentro de la red de gestión
    tls: c.use_tls ? { rejectUnauthorized: false } : undefined,
  })
  api.on('error', () => { /* los errores llegan por las promesas; evita 'unhandled error' */ })
  try {
    return await conTimeout(
      (async () => { await puertoAbierto(c.host, c.port); await api.connect(); return fn(api) })(),
      HARD_TIMEOUT_MS,
      `Timeout (${HARD_TIMEOUT_MS / 1000} s): el MikroTik no respondió`,
    )
  } catch (e) {
    if (e instanceof HttpError) throw e
    const msg = e instanceof Error ? e.message : String(e)
    throw new HttpError(502, `MikroTik: ${msg}`)
  } finally {
    await closeMikrotik(api)
  }
}

export type Fila = Record<string, string>

/** Ejecuta un comando y devuelve las filas (la API binaria responde con objetos planos de strings). */
export async function leer(api: RouterOSAPI, ...palabras: string[]): Promise<Fila[]> {
  return (await api.write(palabras)) as unknown as Fila[]
}
