// Dirección del backend, resuelta en tiempo de ejecución (nada de IP fija dentro del APK).
//  · Web: mismo origen (proxy de Vite / Hono) → base vacía, funciona en cualquier IP/dominio donde se sirva.
//  · APK (Capacitor): se guarda en el teléfono; si no hay ninguna, se busca sola en la red WiFi (puerto 3000).
import { Capacitor } from '@capacitor/core'

const CLAVE = 'fsmk_api_base'
const PUERTO = 3000
export const esApp = () => Capacitor.isNativePlatform()
const limpiar = (u: string) => u.trim().replace(/\/+$/, '')

export function apiBase(): string {
  if (!esApp()) return ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
  return localStorage.getItem(CLAVE) ?? ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '')
}
export const servidorConfigurado = () => !esApp() || !!apiBase()
export const guardarServidor = (url: string) => localStorage.setItem(CLAVE, limpiar(url))
export const olvidarServidor = () => localStorage.removeItem(CLAVE)

/** ¿Responde un backend fosmikro en esa URL? */
export async function probar(base: string, ms = 1500): Promise<boolean> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(`${limpiar(base)}/api/health`, { signal: ctl.signal })
    return r.ok && (await r.json() as { status?: string }).status === 'ok'
  } catch { return false } finally { clearTimeout(t) }
}

/** IP local del teléfono (vía WebRTC) para saber qué subred recorrer. */
function ipLocal(): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const pc = new RTCPeerConnection({ iceServers: [] }); pc.createDataChannel('x')
      const fin = (v: string | null) => { try { pc.close() } catch { /* nada */ } resolve(v) }
      const t = setTimeout(() => fin(null), 2500)
      pc.onicecandidate = (e) => {
        const m = e.candidate && /(\d{1,3}(?:\.\d{1,3}){3})/.exec(e.candidate.candidate)
        if (m && !m[1]!.startsWith('127.') && !m[1]!.startsWith('0.')) { clearTimeout(t); fin(m[1]!) }
      }
      void pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => fin(null))
    } catch { resolve(null) }
  })
}

/** Recorre la subred /24 del teléfono buscando el backend. Devuelve la URL o null. */
export async function buscarServidor(progreso?: (n: number) => void): Promise<string | null> {
  const guardada = localStorage.getItem(CLAVE)
  if (guardada && await probar(guardada)) return guardada
  const ip = await ipLocal(); if (!ip) return null
  const pref = ip.split('.').slice(0, 3).join('.')
  const hosts = Array.from({ length: 254 }, (_, i) => i + 1).sort((a, b) => Math.abs(a - Number(ip.split('.')[3])) - Math.abs(b - Number(ip.split('.')[3])))
  let hallado: string | null = null; let hecho = 0; let i = 0
  const worker = async () => {
    while (!hallado && i < hosts.length) {
      const h = hosts[i++]!; const url = `http://${pref}.${h}:${PUERTO}`
      if (await probar(url, 700)) hallado = url
      progreso?.(++hecho)
    }
  }
  await Promise.all(Array.from({ length: 40 }, worker))
  return hallado
}
