<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowPathIcon, MagnifyingGlassMinusIcon, MagnifyingGlassPlusIcon, PlusIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import InfraTabs from '@/components/infra/InfraTabs.vue'
import OcupacionBar from '@/components/infra/OcupacionBar.vue'
import { api } from '@/lib/api'
import { TIPOS_ELEMENTO, type Arbol, type Impacto, type Nodo } from '@/lib/infra-tipos'

// Diagrama de la red: Sitio → OLT → puerto PON → splitters → cajas, de izquierda a derecha, con color por saturación.
const router = useRouter()
const data = ref<Arbol | null>(null); const error = ref(''); const cargando = ref(true)
const vacios = ref(false); const zoom = ref(1)
const sel = ref<Nodo | null>(null); const impacto = ref<Impacto | null>(null); const cargandoDet = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

async function cargar(silencioso = false) {
  if (!silencioso) cargando.value = true
  try { data.value = await api<Arbol>('/infra/arbol'); error.value = '' } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}
onMounted(async () => { await cargar(); timer = setInterval(() => void cargar(true), 30_000) })
onBeforeUnmount(() => clearInterval(timer))

// ---------------- Diseño (árbol horizontal) ----------------
const W = 230, H = 62, BW = 190, BH = 46
interface P { n: Nodo; x: number; y: number; padre: P | null }
const diseno = computed(() => {
  const nodos: P[] = []; let fila = 0
  const visibles = (n: Nodo) => n.hijos.filter((h) => vacios.value || h.tipo !== 'pon' || (h.ocupacion?.usados ?? 0) > 0 || h.hijos.length > 0)
  const colocar = (n: Nodo, prof: number, padre: P | null): P => {
    const p: P = { n, x: prof * W + 20, y: 0, padre }
    nodos.push(p)
    const hs = visibles(n).map((h) => colocar(h, prof + 1, p))
    p.y = hs.length ? (hs[0]!.y + hs[hs.length - 1]!.y) / 2 : 20 + fila++ * H
    return p
  }
  for (const r of data.value?.arbol ?? []) colocar(r, 0, null)
  const ancho = Math.max(...nodos.map((p) => p.x), 0) + BW + 40
  const alto = Math.max(...nodos.map((p) => p.y), 0) + BH + 40
  return { nodos, ancho, alto }
})
const enlaces = computed(() => diseno.value.nodos.filter((p) => p.padre).map((p) => {
  const a = p.padre!, x1 = a.x + BW, y1 = a.y + BH / 2, x2 = p.x, y2 = p.y + BH / 2, m = (x1 + x2) / 2
  return { id: p.n.id, d: `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`, nivel: p.n.ocupacion?.nivel, activo: p.n.estado !== 'offline' && p.n.estado !== 'inactivo' }
}))

const COLOR: Record<string, string> = { ok: '#16a34a', alto: '#d97706', critico: '#dc2626', lleno: '#dc2626', sin_dato: '#94a3b8' }
const color = (n: Nodo) => COLOR[n.ocupacion?.nivel ?? 'sin_dato'] ?? '#94a3b8'
const ICONO: Record<string, string> = { sitio: '▣', olt: '▤', pon: '◉', sin_ubicar: '?' }
const letra = (n: Nodo) => (n.tipo === 'elemento' ? TIPOS_ELEMENTO[n.subtipo ?? '']?.letra ?? '·' : ICONO[n.tipo] ?? '·')
const caido = (n: Nodo) => n.estado === 'offline' || n.estado === 'inactivo'
const recorta = (s: string, n = 24) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const resumenOc = (n: Nodo) => (n.ocupacion ? (n.ocupacion.capacidad ? `${n.ocupacion.usados}/${n.ocupacion.capacidad}` : `${n.ocupacion.usados} en uso`) : '')

async function elegir(n: Nodo) {
  sel.value = n; impacto.value = null
  if (n.tipo === 'sin_ubicar') return
  cargandoDet.value = true
  try { const i = await api<Impacto>(`/infra/impacto/${n.tipo}/${encodeURIComponent(n.id)}`); if (sel.value?.id === n.id) impacto.value = i } catch { impacto.value = null } finally { cargandoDet.value = false }
}
const agregar = () => {
  const n = sel.value; if (!n) return
  const q = n.tipo === 'elemento' ? { parent_id: n.id } : n.tipo === 'pon' ? { olt_id: String(n.id).split(':')[0], pon_frame: String(n.meta?.frame ?? 0), pon_slot: String(n.meta?.slot), pon_port: String(n.meta?.port) } : n.tipo === 'sitio' ? { sitio_id: n.id } : {}
  void router.push({ path: '/infraestructura/elementos/nuevo', query: q })
}
const puedeAgregar = computed(() => !!sel.value && ['sitio', 'pon', 'elemento'].includes(sel.value.tipo))
const zoomar = (d: number) => { zoom.value = Math.min(1.6, Math.max(0.4, Math.round((zoom.value + d) * 10) / 10)) }
const R = computed(() => data.value?.resumen ?? {})
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-2xl font-light text-slate-800">Infraestructura <small class="text-base text-slate-500">diagrama de red</small></h1>
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <label class="flex items-center gap-1.5"><input v-model="vacios" type="checkbox" /> Mostrar puertos PON vacíos</label>
        <button class="rounded border border-slate-300 bg-white p-2 hover:bg-slate-50" aria-label="Alejar" @click="zoomar(-0.1)"><MagnifyingGlassMinusIcon class="size-4" /></button>
        <span class="w-10 text-center text-xs">{{ Math.round(zoom * 100) }}%</span>
        <button class="rounded border border-slate-300 bg-white p-2 hover:bg-slate-50" aria-label="Acercar" @click="zoomar(0.1)"><MagnifyingGlassPlusIcon class="size-4" /></button>
        <button class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 hover:bg-slate-50" @click="cargar()"><ArrowPathIcon :class="['size-4', cargando && 'animate-spin']" /> Actualizar</button>
      </div>
    </header>
    <InfraTabs />
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <div class="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
      <span class="flex items-center gap-1.5"><i class="inline-block size-3 rounded-sm bg-so-green" /> Menos de 70 %</span>
      <span class="flex items-center gap-1.5"><i class="inline-block size-3 rounded-sm bg-so-amber" /> 70–90 %</span>
      <span class="flex items-center gap-1.5"><i class="inline-block size-3 rounded-sm bg-so-red" /> Más de 90 % / lleno</span>
      <span class="flex items-center gap-1.5"><i class="inline-block size-3 rounded-sm bg-slate-400" /> Sin capacidad definida</span>
      <span class="ml-auto">{{ R.olts ?? 0 }} OLT · {{ R.splitters ?? 0 }} splitters · {{ R.naps ?? 0 }} cajas · {{ R.onus ?? 0 }} ONUs</span>
    </div>

    <div class="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <section class="overflow-auto rounded border-t-2 border-so-blue bg-white shadow-sm" style="max-height: 72vh">
        <p v-if="!diseno.nodos.length" class="py-16 text-center text-sm text-slate-500">{{ cargando ? 'Cargando…' : 'Aún no hay red para dibujar. Crea un sitio, asigna tu OLT y agrega splitters y cajas.' }}</p>
        <svg v-else :width="diseno.ancho * zoom" :height="diseno.alto * zoom" :viewBox="`0 0 ${diseno.ancho} ${diseno.alto}`" role="img" aria-label="Diagrama de la red">
          <g fill="none" stroke-linecap="round">
            <path v-for="e in enlaces" :key="e.id" :d="e.d" :stroke="e.activo ? (COLOR[e.nivel ?? 'sin_dato'] ?? '#94a3b8') : '#cbd5e1'" :stroke-width="e.nivel === 'lleno' || e.nivel === 'critico' ? 3 : 2" :stroke-dasharray="e.activo ? undefined : '5 5'" opacity="0.75" />
          </g>
          <g v-for="p in diseno.nodos" :key="p.n.id" class="cursor-pointer" @click="elegir(p.n)">
            <rect :x="p.x" :y="p.y" :width="BW" :height="BH" rx="8" :fill="sel?.id === p.n.id ? '#eff6ff' : '#fff'" :stroke="caido(p.n) ? '#dc2626' : sel?.id === p.n.id ? '#2563eb' : '#cbd5e1'" :stroke-width="sel?.id === p.n.id ? 2.5 : 1.5" />
            <rect :x="p.x" :y="p.y" width="34" :height="BH" rx="8" :fill="color(p.n)" />
            <rect :x="p.x + 20" :y="p.y" width="14" :height="BH" :fill="color(p.n)" />
            <text :x="p.x + 17" :y="p.y + BH / 2 + 6" text-anchor="middle" font-size="16" font-weight="700" fill="#fff">{{ letra(p.n) }}</text>
            <text :x="p.x + 42" :y="p.y + 19" font-size="12" font-weight="600" fill="#1e293b">{{ recorta(p.n.nombre) }}</text>
            <text :x="p.x + 42" :y="p.y + 35" font-size="10.5" fill="#64748b">{{ resumenOc(p.n) }}<tspan v-if="p.n.ocupacion?.clientes != null && p.n.tipo === 'elemento'"> · {{ p.n.ocupacion.clientes }} cli.</tspan><tspan v-if="caido(p.n)" fill="#dc2626"> · {{ p.n.estado }}</tspan></text>
            <title>{{ p.n.nombre }}{{ p.n.ocupacion?.capacidad ? ` — ${p.n.ocupacion.usados}/${p.n.ocupacion.capacidad} (${p.n.ocupacion.pct} %)` : '' }}</title>
          </g>
        </svg>
      </section>

      <Panel :titulo="sel ? sel.nombre : 'Detalle'">
        <p v-if="!sel" class="py-6 text-center text-sm text-slate-500">Haz clic en un elemento del diagrama para ver su capacidad y los clientes que dependen de él.</p>
        <div v-else class="space-y-3 text-sm">
          <div v-if="sel.ocupacion"><p class="text-xs text-slate-500">Capacidad</p><OcupacionBar :usados="sel.ocupacion.usados" :capacidad="sel.ocupacion.capacidad" :nivel="sel.ocupacion.nivel" :pct="sel.ocupacion.pct" /></div>
          <div v-if="sel.estado"><p class="text-xs text-slate-500">Estado</p><Badge :valor="sel.estado" /></div>
          <div class="flex flex-wrap gap-2">
            <button v-if="puedeAgregar" class="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50" @click="agregar"><PlusIcon class="size-3.5" /> Agregar aquí</button>
            <button v-if="sel.tipo === 'elemento'" class="rounded border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50" @click="router.push(`/infraestructura/elementos/${sel!.id}/editar`)">Editar</button>
            <button v-if="sel.tipo === 'olt'" class="rounded border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50" @click="router.push(`/olt/${sel!.id}`)">Abrir OLT</button>
            <button class="rounded border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50" @click="router.push('/infraestructura/topologia')">Ver en Topología</button>
          </div>
          <template v-if="impacto">
            <div class="flex flex-wrap gap-1.5"><Badge tono="azul">{{ impacto.resumen.clientes }} cliente(s)</Badge><Badge tono="verde">{{ impacto.resumen.onus_en_linea }} en línea</Badge><Badge :tono="impacto.resumen.onus_fuera_de_linea ? 'rojo' : 'gris'">{{ impacto.resumen.onus_fuera_de_linea }} fuera</Badge></div>
            <ul class="max-h-64 divide-y divide-slate-100 overflow-auto text-xs">
              <li v-for="c in impacto.clientes" :key="c.contrato_id ?? c.serial ?? ''" class="flex items-center gap-2 py-1.5">
                <span :class="['size-2 shrink-0 rounded-full', c.estado_onu === 'online' ? 'bg-so-green' : c.estado_onu === 'offline' ? 'bg-so-red' : 'bg-slate-300']" />
                <RouterLink v-if="c.cliente_id" :to="`/clientes/${c.cliente_id}`" class="truncate text-so-blue hover:underline">{{ c.cliente }}</RouterLink><span v-else class="truncate">{{ c.cliente ?? '—' }}</span>
                <span v-if="c.nap" class="ml-auto whitespace-nowrap text-slate-400">{{ c.nap }} · {{ c.nap_puerto }}</span>
              </li>
              <li v-if="!impacto.clientes.length" class="py-3 text-center text-slate-500">Sin clientes asignados todavía.</li>
            </ul>
          </template>
          <p v-else-if="cargandoDet" class="text-slate-500">Calculando dependencias…</p>
        </div>
      </Panel>
    </div>
  </div>
</template>
