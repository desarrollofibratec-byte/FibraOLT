import { defineStore } from 'pinia'
import { api } from '@/lib/api'

export type Fila = Record<string, string>
export interface Bloqueo {
  id: string; ip: string; comentario: string | null; cliente_id: string | null
  created_at: string; desbloqueado_at: string | null; clientes?: { nombre_completo: string } | null
}

const json = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const base = (id: string) => `/mikrotik-network/${id}`

// Sin estado: cada pestaña consulta el router en vivo (puede tardar hasta ~10 s si el equipo no responde).
export const useMikrotikNetworkStore = defineStore('mikrotikNetwork', () => {
  const leer = (id: string, ruta: 'ip-address' | 'firewall' | 'ipv6-firewall' | 'ipv6-pool' | 'users' | 'ppp-secrets') => api<Fila[]>(`${base(id)}/${ruta}`)
  const bloqueos = (id: string) => api<Bloqueo[]>(`${base(id)}/bloqueos`)
  const bloquear = (id: string, d: { ip: string; comentario?: string; cliente_id?: string }) => api<Bloqueo>(`${base(id)}/bloquear`, json(d))
  const desbloquear = (id: string, ip: string) => api(`${base(id)}/desbloquear`, json({ ip }))
  const cambiarPassword = (id: string, userId: string, password: string) =>
    api<{ ok: boolean; actualizada_en_sistema: boolean }>(`${base(id)}/users/${encodeURIComponent(userId)}/password`, json({ password }))
  const estadoUsuario = (id: string, userId: string, disabled: boolean) => api(`${base(id)}/users/${encodeURIComponent(userId)}/estado`, json({ disabled }))
  const editarReglaV6 = (id: string, ruleId: string, d: { disabled?: boolean; comment?: string; action?: string }) =>
    api(`${base(id)}/ipv6-firewall/${encodeURIComponent(ruleId)}`, json(d, 'PATCH'))
  const borrarReglaV6 = (id: string, ruleId: string) => api(`${base(id)}/ipv6-firewall/${encodeURIComponent(ruleId)}`, { method: 'DELETE' })

  return { leer, bloqueos, bloquear, desbloquear, cambiarPassword, estadoUsuario, editarReglaV6, borrarReglaV6 }
})
