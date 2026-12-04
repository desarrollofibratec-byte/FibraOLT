<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { PlusIcon, ArrowPathIcon, MapPinIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import InfraTabs from '@/components/infra/InfraTabs.vue'
import TopoNodo from '@/components/infra/TopoNodo.vue'
import OcupacionBar from '@/components/infra/OcupacionBar.vue'
import { api } from '@/lib/api'
import { TIPOS_ELEMENTO, type Arbol, type Impacto, type MapaPuertos, type Nodo } from '@/lib/infra-tipos'

const router = useRouter()
const data = ref<Arbol | null>(null)
const error = ref(''); const cargando = ref(true)
const filtro = ref('')
const sel = ref<Nodo | null>(null)
const impacto = ref<Impacto | null>(null); const mapa = ref<MapaPuertos | null>(null)
const cargandoDetalle = ref(false); const errDetalle = ref('')
const filtroCli = ref(''); const soloProblemas = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

async function cargar(silencioso = false) {
  if (!silencioso) cargando.value = true
  try { data.value = await api<Arbol>('/infra/arbol'); error.value = '' } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}
const buscar = (ns: Nodo[], id: string): Nodo | null => { for (const n of ns) { if (n.id === id) return n; const h = buscar(n.hijos, id); if (h) return h } return null }

async function seleccionar(n: Nodo) {
  sel.value = n; impacto.value = null; mapa.value = null; errDetalle.value = ''; filtroCli.value = ''; soloProblemas.value = false
  if (n.tipo === 'sin_ubicar') return
  cargandoDetalle.value = true
  try {
    const [i, m] = await Promise.all([
      api<Impacto>(`/infra/impacto/${n.tipo}/${encodeURIComponent(n.id)}`),
      n.tipo === 'elemento' ? api<MapaPuertos>(`/infra/elementos/${n.id}/puertos`) : Promise.resolve(null),
    ])
    if (sel.value?.id === n.id) { impacto.value = i; mapa.value = m }
  } catch (e) { errDetalle.value = (e as Error).message } finally { cargandoDetalle.value = false }
}
onMounted(async () => { await cargar(); timer = setInterval(() => void cargar(true), 30_000) })
onBeforeUnmount(() => clearInterval(timer))
// al refrescar el árbol, el detalle sigue apuntando al nodo (con datos nuevos)
watch(data, (d) => { if (d && sel.value) { const n = buscar(d.arbol, sel.value.id); if (n) sel.value = n } })

const filas = computed(() => {
  const f = filtroCli.value.trim().toLowerCase()
  return (impacto.value?.clientes ?? []).filter((c) => (!soloProblemas.value || c.estado_onu === 'offline' || c.estado_contrato === 'suspendido') && (!f || [c.cliente, c.numero, c.serial, c.nap, c.telefono].some((x) => x?.toLowerCase().includes(f))))
})
const dbm = (v: number | null) => (v == null ? '—' : `${v.toFixed(1)} dBm`)
const R = computed(() => data.value?.resumen ?? {})
const nuevoElemento = () => router.push({ path: '/infraestructura/elementos/nuevo', query: sel.value?.tipo === 'elemento' ? { parent_id: sel.value.id } : sel.value?.tipo === 'pon' ? { olt_id: String(sel.value.id).split(':')[0], pon_frame: String(sel.value.meta?.frame ?? 0), pon_slot: String(sel.value.meta?.slot), pon_port: String(sel.value.meta?.port) } : sel.value?.tipo === 'sitio' ? { sitio_id: sel.value.id } : {} })
const verEnMapa = () => { const m = sel.value?.meta as { lat?: number; lng?: number } | undefined; if (m?.lat != null && m?.lng != null) void router.push({ path: '/infraestructura', query: { lat: String(m.lat), lng: String(m.lng), zoom: '17' } }) }
const tieneCoord = computed(() => sel.value?.meta?.lat != null && sel.value?.meta?.lng != null)
const puedeAgregar = computed(() => !!sel.value && ['sitio', 'pon', 'elemento'].includes(sel.value.tipo))
const etiquetaTipo = (n: Nodo) => ({ sitio: 'Sitio', olt: 'OLT', pon: 'Puerto PON', elemento: TIPOS_ELEMENTO[n.subtipo ?? '']?.label ?? 'Elemento', sin_ubicar: 'Sin ubicar' })[n.tipo]
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-2xl font-light text-slate-800">Infraestructura <small class="text-base text-slate-500">topología de red</small></h1>
      <div class="flex gap-2">
        <button class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50" @click="cargar()"><ArrowPathIcon :class="['size-4', cargando && 'animate-spin']" /> Actualizar</button>
        <button class="flex items-center gap-1 rounded bg-so-blue px-3 py-2 text-sm text-white" @click="router.push('/infraestructura/elementos/nuevo')"><PlusIcon class="size-4" /> Nuevo elemento</button>
      </div>
    </header>
    <InfraTabs />
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
      <div v-for="[l, v] in ([['Sitios', R.sitios], ['OLT', R.olts], ['Puertos PON', R.puertos_pon], ['ONUs', R.onus], ['Splitters', R.splitters], ['Cajas NAP', R.naps], ['Clientes en NAP', R.clientes_en_nap], ['Sin NAP asignada', R.clientes_sin_nap]] as const)" :key="l" class="rounded bg-white p-3 shadow-sm">
        <p class="text-xs text-slate-500">{{ l }}</p><p class="text-xl font-light">{{ v ?? '—' }}</p>
      </div>
    </div>

    <div v-if="data?.criticos.length" class="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
      <p class="mb-1 font-medium text-amber-800">{{ data.criticos.length }} punto(s) cerca de saturarse</p>
      <ul class="flex flex-wrap gap-x-5 gap-y-1">
        <li v-for="c in data.criticos.slice(0, 8)" :key="c.id" class="flex items-center gap-2"><button class="text-so-blue hover:underline" @click="(() => { const n = buscar(data!.arbol, c.id); if (n) void seleccionar(n) })()">{{ c.nombre }}</button><small class="text-slate-500">{{ c.padre }}</small><OcupacionBar :usados="c.ocupacion.usados" :capacidad="c.ocupacion.capacidad" :nivel="c.ocupacion.nivel" :pct="c.ocupacion.pct" compacta /></li>
      </ul>
    </div>

    <div class="grid gap-4 lg:grid-cols-[minmax(20rem,26rem)_1fr]">
      <Panel titulo="Red">
        <template #acciones><input v-model="filtro" placeholder="Buscar en la red…" class="w-44 rounded border border-slate-300 px-3 py-1.5 text-sm" /></template>
        <ul v-if="data?.arbol.length" class="max-h-[70vh] space-y-0.5 overflow-y-auto">
          <TopoNodo v-for="n in data.arbol" :key="n.id" :nodo="n" :nivel="0" :seleccionado="sel?.id ?? null" :filtro="filtro.trim().toLowerCase()" @select="seleccionar" />
        </ul>
        <p v-else class="py-8 text-center text-sm text-slate-500">{{ cargando ? 'Cargando…' : 'Aún no hay red registrada. Crea un sitio y asigna tus OLT en «Sitios y rutas» y «OLTs y puertos».' }}</p>
      </Panel>

      <Panel :titulo="sel ? `${etiquetaTipo(sel)} · ${sel.nombre}` : 'Detalle'">
        <template v-if="sel" #acciones>
          <button v-if="puedeAgregar" class="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" @click="nuevoElemento"><PlusIcon class="size-4" /> Agregar aquí</button>
          <button v-if="sel.tipo === 'elemento'" class="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" @click="router.push(`/infraestructura/elementos/${sel!.id}/editar`)">Editar</button>
          <button v-if="tieneCoord" class="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" @click="verEnMapa"><MapPinIcon class="size-4" /> Ver en el mapa</button>
          <button v-if="sel.tipo === 'olt'" class="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50" @click="router.push(`/olt/${sel!.id}`)">Abrir OLT</button>
        </template>
        <p v-if="!sel" class="py-10 text-center text-sm text-slate-500">Elige un sitio, OLT, puerto PON, splitter o caja para ver su capacidad y qué clientes dependen de él.</p>
        <template v-else>
          <p v-if="sel.tipo === 'sin_ubicar'" class="text-sm text-slate-600">Estos elementos aún no están conectados a un puerto PON ni a un elemento superior. Edítalos para ubicarlos en la red.</p>
          <div v-else class="space-y-4">
            <div class="flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
              <div v-if="sel.ocupacion"><p class="text-xs text-slate-500">Capacidad</p><OcupacionBar :usados="sel.ocupacion.usados" :capacidad="sel.ocupacion.capacidad" :nivel="sel.ocupacion.nivel" :pct="sel.ocupacion.pct" /></div>
              <div v-if="sel.ocupacion?.libres != null"><p class="text-xs text-slate-500">Libres</p><p class="font-medium">{{ sel.ocupacion.libres }}</p></div>
              <div v-if="sel.estado"><p class="text-xs text-slate-500">Estado</p><Badge :valor="sel.estado" /></div>
              <template v-for="[k, v] in Object.entries(sel.meta ?? {}).filter(([k, v]) => v != null && v !== '' && !['lat', 'lng', 'frame', 'slot', 'port', 'registrado'].includes(k))" :key="k"><div><p class="text-xs capitalize text-slate-500">{{ k.replace('_', ' ') }}</p><p>{{ v }}</p></div></template>
            </div>
            <p v-if="sel.ocupacion?.nivel === 'sin_dato' && sel.tipo === 'elemento'" class="rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">Este elemento no tiene capacidad definida: no se pueden asignar clientes hasta que indiques cuántos puertos tiene (Editar).</p>

            <!-- Mapa de puertos del splitter / NAP -->
            <div v-if="mapa && mapa.capacidad">
              <p class="mb-1 text-sm font-medium text-slate-700">Puertos <small class="font-normal text-slate-500">· {{ mapa.clientes }} cliente(s)<template v-if="mapa.hijos.length"> + {{ mapa.hijos.length }} elemento(s) conectados a sus salidas</template></small></p>
              <div class="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-1.5">
                <div v-for="p in mapa.puertos" :key="p.puerto" :class="['rounded border px-2 py-1 text-xs', p.contrato ? (p.contrato.estado === 'suspendido' ? 'border-red-300 bg-red-50' : 'border-sky-300 bg-sky-50') : 'border-dashed border-slate-300 text-slate-400']" :title="p.contrato ? `${p.contrato.cliente?.nombre_completo ?? ''} · ${p.contrato.numero}` : 'Libre'">
                  <b>{{ p.puerto }}</b> <span class="block truncate">{{ p.contrato ? (p.contrato.cliente?.nombre_completo ?? p.contrato.numero) : 'libre' }}</span>
                </div>
              </div>
            </div>

            <p v-if="errDetalle" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ errDetalle }}</p>
            <div v-if="impacto" class="space-y-2">
              <div class="flex flex-wrap items-center gap-3">
                <h3 class="text-sm font-semibold text-slate-700">Clientes que dependen de este punto</h3>
                <Badge tono="azul">{{ impacto.resumen.clientes }} cliente(s)</Badge><Badge tono="verde">{{ impacto.resumen.onus_en_linea }} ONU en línea</Badge><Badge :tono="impacto.resumen.onus_fuera_de_linea ? 'rojo' : 'gris'">{{ impacto.resumen.onus_fuera_de_linea }} fuera de línea</Badge>
                <label class="ml-auto flex items-center gap-1.5 text-xs"><input v-model="soloProblemas" type="checkbox" /> Solo con falla</label>
                <input v-model="filtroCli" placeholder="Filtrar…" class="w-40 rounded border border-slate-300 px-2 py-1 text-sm" />
              </div>
              <div class="max-h-96 overflow-auto">
                <table class="w-full text-sm">
                  <thead class="sticky top-0 bg-white"><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-1.5 pr-3">Cliente</th><th class="pr-3">Contrato</th><th class="pr-3">Caja · puerto</th><th class="pr-3">ONU</th><th class="pr-3">Estado</th><th>Rx</th></tr></thead>
                  <tbody>
                    <tr v-for="c in filas" :key="c.contrato_id ?? c.serial ?? ''" class="border-b border-slate-100">
                      <td class="py-1.5 pr-3"><RouterLink v-if="c.cliente_id" :to="`/clientes/${c.cliente_id}`" class="text-so-blue hover:underline">{{ c.cliente }}</RouterLink><template v-else>{{ c.cliente ?? '—' }}</template><small v-if="c.telefono" class="block text-slate-400">{{ c.telefono }}</small></td>
                      <td class="pr-3">{{ c.numero }}<small v-if="c.estado_contrato && c.estado_contrato !== 'activo'" class="ml-1 text-so-red">{{ c.estado_contrato }}</small></td>
                      <td class="pr-3">{{ c.nap ? `${c.nap} · ${c.nap_puerto}` : '—' }}</td>
                      <td class="pr-3 font-mono text-xs">{{ c.serial ?? '—' }}<small class="block font-sans text-slate-400">{{ c.posicion }}</small></td>
                      <td class="pr-3"><Badge v-if="c.estado_onu" :valor="c.estado_onu" /><span v-else class="text-slate-400">—</span></td>
                      <td class="whitespace-nowrap">{{ dbm(c.rx) }}</td>
                    </tr>
                    <tr v-if="!filas.length"><td colspan="6" class="py-4 text-center text-slate-500">{{ impacto.clientes.length ? 'Ningún cliente coincide.' : 'Ningún cliente asignado a este punto todavía.' }}</td></tr>
                  </tbody>
                </table>
              </div>
              <details v-if="impacto.onus_sin_contrato.length" class="text-sm">
                <summary class="cursor-pointer text-slate-600">{{ impacto.resumen.onus_sin_contrato }} ONU(s) en la OLT sin contrato vinculado (no se pueden ligar a una caja)</summary>
                <ul class="mt-1 max-h-40 overflow-y-auto text-xs"><li v-for="o in impacto.onus_sin_contrato" :key="o.serial ?? ''" class="flex gap-3 border-b border-slate-100 py-1"><span class="font-mono">{{ o.serial }}</span><span>{{ o.cliente ?? '' }}</span><span class="text-slate-500">{{ o.posicion }}</span><Badge v-if="o.estado_onu" :valor="o.estado_onu" /></li></ul>
              </details>
            </div>
            <p v-else-if="cargandoDetalle" class="text-sm text-slate-500">Calculando dependencias…</p>
          </div>
        </template>
      </Panel>
    </div>
  </div>
</template>
