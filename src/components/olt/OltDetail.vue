<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import OntsTab from './OntsTab.vue'
import CatalogTab from './CatalogTab.vue'
import ReadTab from './ReadTab.vue'
import BackupsTab from './BackupsTab.vue'
import { api } from '@/lib/api'
import { BRANDS, type Brand } from '@/config/olt-brands'
import { hace } from '@/lib/tiempo'

// Detalle de una OLT con pestañas — compartido por las tres marcas (04 §4.0, 05 §5.0, 06 §6.9)
const props = defineProps<{ brand: Brand }>()
const cfg = BRANDS[props.brand]
const route = useRoute()
const oltId = route.params.oltId as string

const olt = ref<Record<string, unknown> | null>(null)
const error = ref('')
const tabId = ref(cfg.tabs[0]!.id)
const tab = computed(() => cfg.tabs.find((t) => t.id === tabId.value)!)

onMounted(async () => {
  try {
    const d = await api<Record<string, unknown>>(`/olt-devices/${oltId}`)
    olt.value = d
    if (d.brand !== props.brand) error.value = `Esta OLT es ${d.brand}, no ${props.brand}.`
  } catch (e) { error.value = (e as Error).message }
})

// V-SOL/ZTE no exponen CPU/memoria/temperatura (05 §5.6): se muestra "—" explícito, nunca un valor inventado.
// Umbrales orientativos (ámbar / rojo)
const color = (n: number | null | undefined, ambar: number, rojo: number) => (n == null ? '' : n >= rojo ? 'font-bold text-so-red' : n >= ambar ? 'font-semibold text-so-amber' : 'text-emerald-700')
const salud = computed(() => {
  const o = olt.value ?? {}
  const num = (x: unknown) => (x == null ? null : Number(x))
  const v = (x: unknown, s: string) => (cfg.muestraSalud && x != null ? `${x}${s}` : '—')
  return [
    { l: 'CPU', v: v(o.cpu_percent, ' %'), c: cfg.muestraSalud ? color(num(o.cpu_percent), 60, 80) : '' },
    { l: 'Memoria', v: v(o.memoria_percent, ' %'), c: cfg.muestraSalud ? color(num(o.memoria_percent), 70, 85) : '' },
    { l: 'Temperatura', v: v(o.temperatura_c, ' °C'), c: cfg.muestraSalud ? color(num(o.temperatura_c), 55, 65) : '' },
    { l: 'Uptime', v: o.uptime_texto ? String(o.uptime_texto) : '—', c: '' }, { l: 'Firmware', v: o.firmware_version ? String(o.firmware_version) : '—', c: '' },
  ]
})
interface Tarjeta { slot: number; tarjeta: string; estado: string; cpu: number | null; mem: number | null; temp: number | null }
const tarjetas = computed(() => ((olt.value?.salud_boards as Tarjeta[] | null) ?? []))
const celda = (n: number | null, s: string) => (n == null ? '—' : `${n}${s}`)
</script>

<template>
  <div class="space-y-4">
    <header>
      <h1 class="text-2xl font-light text-slate-800">{{ olt?.nombre ?? 'OLT' }} <small class="text-base text-slate-500">{{ cfg.label }}</small></h1>
      <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/olt" class="text-so-blue">OLT</RouterLink> / {{ olt?.nombre }}</p>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <template v-if="olt && !error">
      <section class="grid grid-cols-2 gap-3 rounded border-t-2 border-so-blue bg-white p-4 shadow-sm sm:grid-cols-4 lg:grid-cols-7">
        <div><p class="text-xs text-slate-500">Host</p><p class="font-mono text-sm">{{ olt.host }}</p></div>
        <div><p class="text-xs text-slate-500">Conectividad</p><Badge :valor="olt.last_test_ok == null ? 'sin probar' : olt.last_test_ok ? 'online' : 'offline'" /></div>
        <div v-for="s in salud" :key="s.l" :title="!cfg.muestraSalud && ['CPU','Memoria','Temperatura'].includes(s.l) ? 'Este hardware no expone este dato' : ''">
          <p class="text-xs text-slate-500">{{ s.l }}</p><p :class="['text-sm', s.c]">{{ s.v }}</p>
        </div>
      </section>

      <details v-if="tarjetas.length" class="rounded bg-white p-3 text-sm shadow-sm">
        <summary class="cursor-pointer font-medium text-slate-700">Salud por tarjeta <span class="font-normal text-slate-400">· medido {{ hace(String(olt.salud_at ?? '')) }}</span></summary>
        <table class="mt-2 w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-1 pr-4">Slot</th><th class="pr-4">Tarjeta</th><th class="pr-4">Estado</th><th class="pr-4">CPU</th><th class="pr-4">Memoria</th><th>Temperatura</th></tr></thead>
          <tbody>
            <tr v-for="t in tarjetas" :key="t.slot" class="border-b border-slate-100">
              <td class="py-1 pr-4">{{ t.slot }}</td><td class="pr-4 font-mono text-xs">{{ t.tarjeta }}</td><td class="pr-4">{{ t.estado }}</td>
              <td :class="['pr-4', color(t.cpu, 60, 80)]">{{ celda(t.cpu, ' %') }}</td><td :class="['pr-4', color(t.mem, 70, 85)]">{{ celda(t.mem, ' %') }}</td><td :class="color(t.temp, 55, 65)">{{ celda(t.temp, ' °C') }}</td>
            </tr>
          </tbody>
        </table>
        <p class="mt-1 text-xs text-slate-400">CPU y memoria del equipo = tarjeta de control principal; temperatura = la más alta. «—» = esa tarjeta no soporta el dato.</p>
      </details>

      <nav class="flex flex-wrap gap-1 border-b border-slate-300">
        <button v-for="t in cfg.tabs" :key="t.id" :class="['-mb-px border-b-2 px-4 py-2 text-sm', tabId === t.id ? 'border-so-blue font-semibold text-so-blue' : 'border-transparent text-slate-500 hover:text-slate-800']" @click="tabId = t.id">{{ t.label }}</button>
      </nav>

      <OntsTab v-if="tab.kind === 'onts'" :key="tab.id" :olt-id="oltId" :brand="brand" />
      <CatalogTab v-else-if="tab.kind === 'catalog'" :key="tab.id" :olt-id="oltId" :def="tab" />
      <ReadTab v-else-if="tab.kind === 'read'" :key="tab.id" :olt-id="oltId" :def="tab" />
      <BackupsTab v-else-if="tab.kind === 'backups'" :key="tab.id" :olt-id="oltId" />
    </template>
  </div>
</template>
