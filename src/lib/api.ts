import { supabase } from './supabase'

import { apiBase } from './servidor'

// La base se resuelve en cada llamada (web: mismo origen; APK: servidor guardado/descubierto en la red, ver servidor.ts)

// fetch hacia el backend Hono con el JWT de Supabase
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const headers = new Headers(init.headers)
  if (data.session) headers.set('Authorization', `Bearer ${data.session.access_token}`)
  const res = await fetch(`${apiBase()}/api${path}`, { ...init, headers })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Error ${res.status}`)
  return body as T
}
