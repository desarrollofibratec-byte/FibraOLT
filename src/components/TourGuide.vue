<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useTour } from '@/composables/useTour'

const tour = useTour()
const router = useRouter()
const caja = ref<{ top: number; left: number; width: number; height: number } | null>(null)
const tarjeta = ref<HTMLElement | null>(null)
const pos = ref({ top: 0, left: 0 })
let intento = 0

const buscar = (id?: string) => (id ? document.querySelector<HTMLElement>(`[data-tour="${id}"]`) : null)

/** Lleva a la pantalla del paso, espera a que aparezca el elemento y lo resalta (si no aparece, el paso se muestra centrado). */
async function colocar() {
  if (!tour.activo.value) return
  const p = tour.paso.value
  if (p.ruta && router.currentRoute.value.path !== p.ruta) await router.push(p.ruta)
  intento = 0
  let el = buscar(p.objetivo)
  while (p.objetivo && !el && intento++ < 25) { await new Promise((r) => setTimeout(r, 80)); el = buscar(p.objetivo) }
  if (el) { el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior }); await nextTick() }
  medir()
}

function medir() {
  const el = buscar(tour.paso.value.objetivo)
  const vis = el?.getBoundingClientRect()
  // Elemento ausente u oculto (p. ej. el menú de escritorio en móvil): el paso se muestra centrado
  if (!el || !vis || vis.width === 0 || vis.height === 0) { caja.value = null } else {
    const r = vis, m = 6
    caja.value = { top: r.top - m, left: r.left - m, width: r.width + m * 2, height: r.height + m * 2 }
  }
  void nextTick(() => {
    const w = tarjeta.value?.offsetWidth ?? 360, h = tarjeta.value?.offsetHeight ?? 220
    const vw = window.innerWidth, vh = window.innerHeight
    if (!caja.value) { pos.value = { top: Math.max(16, (vh - h) / 2), left: Math.max(16, (vw - w) / 2) }; return }
    const c = caja.value
    const abajo = c.top + c.height + 14, arriba = c.top - h - 14
    const top = abajo + h < vh ? abajo : arriba > 8 ? arriba : Math.max(16, vh - h - 16)
    pos.value = { top, left: Math.min(Math.max(16, c.left), Math.max(16, vw - w - 16)) }
  })
}

watch(() => [tour.activo.value, tour.indice.value], colocar, { flush: 'post' })
const alRedimensionar = () => tour.activo.value && medir()
function tecla(e: KeyboardEvent) {
  if (!tour.activo.value) return
  if (e.key === 'Escape') tour.terminar()
  else if (e.key === 'ArrowRight' || e.key === 'Enter') tour.siguiente()
  else if (e.key === 'ArrowLeft') tour.anterior()
}
onMounted(() => { window.addEventListener('resize', alRedimensionar); window.addEventListener('scroll', alRedimensionar, true); window.addEventListener('keydown', tecla) })
onUnmounted(() => { window.removeEventListener('resize', alRedimensionar); window.removeEventListener('scroll', alRedimensionar, true); window.removeEventListener('keydown', tecla) })

const foco = computed(() => caja.value ? { top: `${caja.value.top}px`, left: `${caja.value.left}px`, width: `${caja.value.width}px`, height: `${caja.value.height}px` } : null)
</script>

<template>
  <div v-if="tour.activo.value" class="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Guía del sistema">
    <!-- Bloquea los clics del fondo durante el recorrido -->
    <div class="absolute inset-0" :class="!foco && 'bg-slate-900/65'" />
    <div v-if="foco" class="pointer-events-none absolute rounded-md ring-2 ring-so-blue transition-all duration-200" :style="{ ...foco, boxShadow: '0 0 0 9999px rgba(15,23,42,.65)' }" />

    <div ref="tarjeta" class="absolute w-[min(380px,calc(100vw-2rem))] rounded-lg bg-white p-5 shadow-2xl" :style="{ top: `${pos.top}px`, left: `${pos.left}px` }">
      <p class="mb-1 text-xs font-medium uppercase tracking-wide text-so-blue">Paso {{ tour.indice.value + 1 }} de {{ tour.total }}</p>
      <h3 class="text-lg font-semibold text-slate-800">{{ tour.paso.value.titulo }}</h3>
      <p class="mt-2 text-sm leading-relaxed text-slate-600">{{ tour.paso.value.texto }}</p>
      <ul v-if="tour.paso.value.puntos?.length" class="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
        <li v-for="p in tour.paso.value.puntos" :key="p">{{ p }}</li>
      </ul>
      <div class="mt-3 h-1 overflow-hidden rounded bg-slate-200"><div class="h-full bg-so-blue transition-all" :style="{ width: `${((tour.indice.value + 1) / tour.total) * 100}%` }" /></div>
      <div class="mt-4 flex items-center justify-between">
        <button class="text-sm text-slate-500 hover:text-slate-800" @click="tour.terminar()">Salir</button>
        <div class="flex gap-2">
          <button v-if="tour.indice.value > 0" class="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" @click="tour.anterior()">Anterior</button>
          <button class="rounded bg-so-blue px-4 py-1.5 text-sm font-medium text-white hover:brightness-110" @click="tour.siguiente()">{{ tour.esUltimo.value ? 'Terminar' : 'Siguiente' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
