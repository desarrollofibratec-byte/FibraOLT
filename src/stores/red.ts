import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { api } from '@/lib/api'
import { BRAND } from '@/config/brand'

export interface EquipoRed {
  tipo: 'olt' | 'mikrotik'; id: string; nombre: string; host: string; marca: string | null
  estado: 'online' | 'offline' | 'desconocido'; desde: string | null; ultimo_chequeo: string | null; error: string | null
}
export interface EventoRed { id: string; tipo: 'olt' | 'mikrotik'; equipo_id: string; nombre: string; host: string | null; evento: 'caida' | 'recuperado'; detalle: string | null; created_at: string }
export interface EstadoRed {
  generado_en: string
  resumen: { total: number; online: number; offline: number; desconocido: number }
  equipos: EquipoRed[]; eventos: EventoRed[]
}

export const RED_REFRESH_MS = 30_000 // = intervalo del monitor del backend

function pitido() {
  try {
    const ctx = new AudioContext()
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = 'square'; o.frequency.value = 660; g.gain.value = 0.05
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.35)
    setTimeout(() => void ctx.close(), 600)
  } catch { /* el navegador puede bloquear el audio hasta que el usuario interactúe */ }
}

export const useRedStore = defineStore('red', () => {
  const data = ref<EstadoRed | null>(null)
  const error = ref('')
  const loading = ref(false)
  const permiso = ref<NotificationPermission | 'no-soportado'>('Notification' in window ? Notification.permission : 'no-soportado')
  let timer: ReturnType<typeof setInterval> | null = null
  let vistos: Set<string> | null = null // null = aún no se cargó nada (no avisar del historial viejo)
  const tituloOriginal = document.title

  const caidos = computed(() => data.value?.equipos.filter((e) => e.estado === 'offline') ?? [])

  async function fetchEstado() {
    loading.value = true
    try {
      const d = await api<EstadoRed>('/red/estado')
      avisarNuevos(d.eventos)
      data.value = d
      error.value = ''
    } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
  }

  // Solo se avisa de eventos NUEVOS de caída/recuperación mientras la página está abierta
  function avisarNuevos(eventos: EventoRed[]) {
    const ids = new Set(eventos.map((e) => e.id))
    if (vistos) {
      for (const ev of eventos.filter((e) => !vistos!.has(e.id))) {
        if (ev.evento === 'caida') pitido()
        if (permiso.value === 'granted') {
          new Notification(ev.evento === 'caida' ? `⚠ ${ev.nombre} está caído` : `✔ ${ev.nombre} se recuperó`, { body: `${ev.tipo.toUpperCase()} ${ev.host ?? ''}${ev.detalle ? ` — ${ev.detalle}` : ''}`, tag: ev.id })
        }
      }
    }
    vistos = ids
  }

  async function pedirPermiso() {
    if (!('Notification' in window)) return
    permiso.value = await Notification.requestPermission()
  }

  // Pestaña del navegador: "(2) ⚠ FibraOLT" mientras haya equipos caídos
  watch(() => caidos.value.length, (n) => { document.title = n ? `(${n}) ⚠ ${BRAND.name}` : tituloOriginal })

  function start() {
    stop()
    void fetchEstado()
    timer = setInterval(() => void fetchEstado(), RED_REFRESH_MS)
  }
  function stop() {
    if (timer) clearInterval(timer)
    timer = null
    document.title = tituloOriginal
  }

  return { data, error, loading, permiso, caidos, fetchEstado, pedirPermiso, start, stop }
})
