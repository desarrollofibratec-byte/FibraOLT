import { supabase } from './supabase'

// En la web el backend va por el mismo origen (proxy de Vite / Hono). En el APK (Capacitor) no hay mismo origen:
// VITE_API_URL debe apuntar al backend, p. ej. http://192.168.1.10:3000
export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/+$/, '')

// fetch hacia el backend Hono con el JWT de Supabase
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const headers = new Headers(init.headers)
  if (data.session) headers.set('Authorization', `Bearer ${data.session.access_token}`)
  const res = await fetch(`${API_BASE}/api${path}`, { ...init, headers })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Error ${res.status}`)
  return body as T
}
