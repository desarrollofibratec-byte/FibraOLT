import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/lib/api'

// El navegador nunca recibe la contraseña del router: solo el id y datos de presentación.
export interface MikrotikDevice {
  id: string; nombre: string; host: string; port: number; ssh_port: number; username: string; use_tls: boolean
  lat: number | null; lng: number | null; last_test_ok: boolean | null; last_test_at: string | null; created_at: string
}
export interface PruebaResultado { ok: boolean; mensaje: string; ms: number }

const json = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const useMikrotikDevicesStore = defineStore('mikrotikDevices', () => {
  const lista = ref<MikrotikDevice[]>([])
  const loading = ref(false)

  async function fetchLista() {
    loading.value = true
    try { lista.value = await api<MikrotikDevice[]>('/mikrotik-devices') } finally { loading.value = false }
  }
  const obtener = (id: string) => api<MikrotikDevice>(`/mikrotik-devices/${id}`)
  const probarDatos = (datos: Record<string, unknown>) => api<PruebaResultado>('/mikrotik-devices/probar', json(datos))
  const crear = (datos: Record<string, unknown>) => api<MikrotikDevice>('/mikrotik-devices', json(datos))
  const actualizar = (id: string, datos: Record<string, unknown>) => api<MikrotikDevice>(`/mikrotik-devices/${id}`, json(datos, 'PATCH'))
  const probar = (id: string) => api<PruebaResultado>(`/mikrotik-devices/${id}/test`, { method: 'POST' })
  const eliminar = (id: string) => api(`/mikrotik-devices/${id}`, { method: 'DELETE' })

  return { lista, loading, fetchLista, obtener, probarDatos, crear, actualizar, probar, eliminar }
})
