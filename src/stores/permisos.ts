import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '@/lib/api'

type Nivel = 'ninguno' | 'lectura' | 'escritura'

export const usePermisosStore = defineStore('permisos', () => {
  const rol = ref<string | null>(null)
  const permisos = ref<Record<string, Nivel>>({})
  const cargado = ref(false)
  const esAdmin = computed(() => rol.value === 'admin')

  async function cargar() {
    try { const r = await api<{ rol: string; permisos: Record<string, Nivel> }>('/permisos/mios'); rol.value = r.rol; permisos.value = r.permisos }
    catch { rol.value = null; permisos.value = {} }
    cargado.value = true
  }
  function limpiar() { rol.value = null; permisos.value = {}; cargado.value = false }

  const puedeVer = (m: string) => esAdmin.value || (permisos.value[m] ?? 'ninguno') !== 'ninguno'
  const puedeEscribir = (m: string) => esAdmin.value || permisos.value[m] === 'escritura'
  /** Para menú y router: sin módulo = libre; 'admin' = solo administradores. */
  const puedeVerRuta = (m?: string) => !m ? true : m === 'admin' ? esAdmin.value : puedeVer(m)
  return { rol, permisos, cargado, esAdmin, cargar, limpiar, puedeVer, puedeEscribir, puedeVerRuta }
})
