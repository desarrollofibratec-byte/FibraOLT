import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/lib/api'

export interface DashboardData {
  generado_en: string
  clientes: {
    activos: number; suspendidos: number; cortados: number
    recientes: { id: string; nombre_completo: string; estado: string; created_at: string }[]
  }
  contratos: { activos: number; por_instalar: number }
  red: {
    olts: {
      ok: number; caidas: number; sin_probar: number
      con_problemas: { id: string; nombre: string; host: string }[]
    }
    onts: { online: number; offline: number; senal_baja: number }
    mikrotiks: { disponible: boolean }
  }
  soporte: { disponible: boolean }
  facturacion: { disponible: boolean }
}

export const REFRESH_MS = 60_000

export const useDashboardStore = defineStore('dashboard', () => {
  const data = ref<DashboardData | null>(null)
  const loading = ref(false)
  const error = ref('')
  const secondsLeft = ref(REFRESH_MS / 1000)
  let refreshTimer: ReturnType<typeof setInterval> | null = null
  let tickTimer: ReturnType<typeof setInterval> | null = null

  async function fetchDashboard() {
    loading.value = true
    error.value = ''
    try {
      data.value = await api<DashboardData>('/dashboard')
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
      secondsLeft.value = REFRESH_MS / 1000
    }
  }

  function startAutoRefresh() {
    stopAutoRefresh()
    void fetchDashboard()
    refreshTimer = setInterval(() => void fetchDashboard(), REFRESH_MS)
    tickTimer = setInterval(() => { if (secondsLeft.value > 0) secondsLeft.value-- }, 1000)
  }

  function stopAutoRefresh() {
    if (refreshTimer) clearInterval(refreshTimer)
    if (tickTimer) clearInterval(tickTimer)
    refreshTimer = tickTimer = null
  }

  return { data, loading, error, secondsLeft, fetchDashboard, startAutoRefresh, stopAutoRefresh }
})
