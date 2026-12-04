import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/lib/api'

export interface Zona { id: string; nombre: string; descripcion: string | null }
export interface Plan {
  id: string; nombre: string; velocidad_bajada_mbps: number; velocidad_subida_mbps: number
  precio_mensual: number; activo: boolean; olt_speed_profile_id: string | null
}

// Zonas y planes se cargan UNA vez por sesión y se reutilizan en toda la app (03 §3.2)
export const useCatalogosStore = defineStore('catalogos', () => {
  const zonas = ref<Zona[]>([])
  const planes = ref<Plan[]>([])
  const loaded = ref(false)
  let promesa: Promise<void> | null = null

  async function cargar() {
    const [z, p] = await Promise.all([api<Zona[]>('/catalogos/zonas'), api<Plan[]>('/catalogos/planes')])
    zonas.value = z
    planes.value = p
    loaded.value = true
  }
  function ensureLoaded() {
    if (loaded.value) return Promise.resolve()
    promesa ??= cargar().finally(() => { promesa = null })
    return promesa
  }
  const recargar = () => { loaded.value = false; return ensureLoaded() }

  return { zonas, planes, loaded, ensureLoaded, recargar }
})
