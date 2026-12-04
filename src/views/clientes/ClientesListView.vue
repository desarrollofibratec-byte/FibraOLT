<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { PlusIcon, Squares2X2Icon, ListBulletIcon, SignalIcon, SignalSlashIcon } from '@heroicons/vue/24/outline'
import AppModal from '@/components/ui/AppModal.vue'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import { useClientesStore, type ClienteResumen, type ResultadoCorte } from '@/stores/clientes'
import { useCatalogosStore } from '@/stores/catalogos'

const store = useClientesStore()
const catalogos = useCatalogosStore()
const route = useRoute()
const router = useRouter()

const vista = ref<'lista' | 'kanban'>('lista')
const q = ref('')
const estado = ref((route.query.estado as string) ?? '')
const zona = ref('')
const error = ref('')

// ---- Selección y acciones masivas ----
const sel = ref<Set<string>>(new Set())
const masivo = ref<'cortar' | 'reconectar' | null>(null)
const motivo = ref('Mora de pago')
const enviando = ref(false)
const reporte = ref<{ ok: number; fallidos: number; resultados: ResultadoCorte[] } | null>(null)
const MOTIVOS = ['Mora de pago', 'A solicitud del cliente', 'Mantenimiento', 'Otro']
const alternar = (id: string) => { const n = new Set(sel.value); n.has(id) ? n.delete(id) : n.add(id); sel.value = n }
const todosMarcados = computed(() => store.lista.length > 0 && store.lista.every((c) => sel.value.has(c.id)))
const marcarTodos = () => { sel.value = todosMarcados.value ? new Set() : new Set(store.lista.map((c) => c.id)) }
/** Contratos de los clientes marcados que pueden recibir la acción (los demás se omiten) */
const contratosObjetivo = computed(() => {
  const quiere = masivo.value === 'cortar' ? 'activo' : 'suspendido'
  return store.lista.filter((c) => sel.value.has(c.id)).flatMap((c) => (c.contratos ?? []).filter((k) => k.estado === quiere).map((k) => ({ ...k, cliente: c.nombre_completo })))
})
const sinRed = computed(() => contratosObjetivo.value.filter((k) => !k.con_ont).length)
async function ejecutarMasivo() {
  if (!masivo.value) return
  enviando.value = true; error.value = ''
  try {
    reporte.value = await store.accionMasiva(masivo.value, contratosObjetivo.value.map((k) => k.id), motivo.value)
    masivo.value = null; sel.value = new Set(); await cargar()
  } catch (e) { error.value = (e as Error).message } finally { enviando.value = false }
}
const nombreDe = (id: string) => { for (const c of store.lista) { const k = c.contratos?.find((x) => x.id === id); if (k) return `${c.nombre_completo} (${k.numero})` } return id }
/** Resumen del servicio de un cliente en la lista */
function servicio(c: ClienteResumen): { texto: string; tono: 'verde' | 'rojo' | 'amarillo' | 'gris' } {
  const ks = (c.contratos ?? []).filter((k) => k.estado !== 'finalizado')
  if (!ks.length) return { texto: 'Sin contrato', tono: 'gris' }
  if (ks.every((k) => k.estado === 'suspendido')) return { texto: 'Cortado', tono: 'rojo' }
  const conOnt = ks.filter((k) => k.con_ont)
  if (!conOnt.length) return { texto: 'Sin ONU', tono: 'amarillo' }
  const caidas = conOnt.filter((k) => (k.ont_estado ?? '').toLowerCase() !== 'online').length
  return caidas ? { texto: `ONU offline (${caidas})`, tono: 'amarillo' } : { texto: 'ONU online', tono: 'verde' }
}

const columnasKanban = ['activo', 'suspendido', 'cortado', 'retirado']
const porEstado = computed(() => Object.fromEntries(columnasKanban.map((e) => [e, store.lista.filter((c) => c.estado === e)])))

async function cargar() {
  error.value = ''
  try { await store.fetchLista({ q: q.value, estado: vista.value === 'kanban' ? '' : estado.value, zona_id: zona.value }) }
  catch (e) { error.value = (e as Error).message }
}

// Buscador con debounce de 300 ms
let timer: ReturnType<typeof setTimeout> | undefined
watch(q, () => { clearTimeout(timer); timer = setTimeout(cargar, 300) })
watch([estado, zona, vista], () => { sel.value = new Set(); void cargar() })
onMounted(async () => { await catalogos.ensureLoaded().catch(() => undefined); await cargar() })

const nuevo = () => router.push('/clientes/nuevo')
const editar = (c: ClienteResumen) => router.push(`/clientes/${c.id}/editar`)
async function mover(c: ClienteResumen, nuevoEstado: string) {
  if (c.estado === nuevoEstado) return
  try { await store.cambiarEstado(c.id, nuevoEstado); await cargar() } catch (e) { error.value = (e as Error).message }
}
const abrir = (c: ClienteResumen) => router.push(`/clientes/${c.id}`)
const input = 'rounded border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-so-blue focus:outline-none'
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">Clientes <small class="text-base text-slate-500">y contratos</small></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <span class="text-so-blue">Clientes</span></p>
      </div>
      <div class="flex gap-2">
        <RouterLink to="/clientes/catalogos" class="rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">Zonas y planes</RouterLink>
        <button class="rounded border border-slate-300 bg-white px-4 py-2 text-sm hover:bg-slate-50" @click="router.push('/alta-servicio')">Alta de servicio</button>
        <button data-tour="nuevo-cliente" class="flex items-center gap-1 rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110" @click="nuevo">
          <PlusIcon class="size-4" /> Nuevo cliente
        </button>
      </div>
    </header>

    <Panel>
      <div class="flex flex-wrap items-center gap-2">
        <input v-model="q" :class="[input, 'w-64']" placeholder="Buscar nombre, RFC, teléfono…" />
        <select v-if="vista === 'lista'" v-model="estado" :class="input">
          <option value="">Todos los estados</option>
          <option v-for="e in columnasKanban" :key="e" :value="e">{{ e }}</option>
        </select>
        <select v-model="zona" :class="input">
          <option value="">Todas las zonas</option>
          <option v-for="z in catalogos.zonas" :key="z.id" :value="z.id">{{ z.nombre }}</option>
        </select>
        <div class="ml-auto flex overflow-hidden rounded border border-slate-300">
          <button :class="['px-3 py-1.5', vista === 'lista' ? 'bg-so-blue text-white' : 'bg-white']" aria-label="Lista" @click="vista = 'lista'"><ListBulletIcon class="size-5" /></button>
          <button :class="['px-3 py-1.5', vista === 'kanban' ? 'bg-so-blue text-white' : 'bg-white']" aria-label="Kanban" @click="vista = 'kanban'"><Squares2X2Icon class="size-5" /></button>
        </div>
      </div>
    </Panel>

    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <div v-if="sel.size && vista === 'lista'" class="flex flex-wrap items-center gap-3 rounded border border-so-blue/30 bg-so-blue/10 px-4 py-2.5 text-sm">
      <b>{{ sel.size }}</b> cliente{{ sel.size === 1 ? '' : 's' }} seleccionado{{ sel.size === 1 ? '' : 's' }}
      <button class="ml-auto flex items-center gap-1 rounded bg-so-red px-3 py-1.5 text-xs font-medium text-white" @click="masivo = 'cortar'"><SignalSlashIcon class="size-4" /> Cortar servicio</button>
      <button class="flex items-center gap-1 rounded bg-so-green px-3 py-1.5 text-xs font-medium text-white" @click="masivo = 'reconectar'"><SignalIcon class="size-4" /> Reconectar</button>
      <button class="text-xs text-slate-500 hover:underline" @click="sel = new Set()">Limpiar</button>
    </div>

    <Panel v-if="vista === 'lista'">
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500">
            <th class="w-8 py-2 pr-2"><input type="checkbox" :checked="todosMarcados" aria-label="Seleccionar todos" @change="marcarTodos" /></th><th class="py-2 pr-3">Nombre</th><th class="pr-3">RFC / Documento</th><th class="pr-3">Teléfono</th><th class="pr-3">Zona</th><th class="pr-3">Servicio</th><th class="pr-3">Estado</th><th />
          </tr></thead>
          <tbody>
            <tr v-for="c in store.lista" :key="c.id" class="cursor-pointer border-b border-slate-100 hover:bg-slate-50" @click="abrir(c)">
              <td class="w-8 py-2 pr-2" @click.stop><input type="checkbox" :checked="sel.has(c.id)" :aria-label="`Seleccionar ${c.nombre_completo}`" @change="alternar(c.id)" /></td>
              <td class="py-2 pr-3 font-medium text-so-blue">{{ c.nombre_completo }}</td>
              <td class="pr-3">{{ c.documento ?? '—' }}</td><td class="pr-3">{{ c.telefono ?? '—' }}</td>
              <td class="pr-3">{{ c.zonas?.nombre ?? '—' }}</td><td class="pr-3"><Badge :tono="servicio(c).tono">{{ servicio(c).texto }}</Badge></td><td class="pr-3"><Badge :valor="c.estado" /></td>
              <td class="text-right"><button class="text-xs text-slate-500 hover:text-so-blue" @click.stop="editar(c)">Editar</button></td>
            </tr>
            <tr v-if="!store.lista.length"><td colspan="8" class="py-6 text-center text-slate-500">{{ store.loading ? 'Cargando…' : 'Sin clientes.' }}</td></tr>
          </tbody>
        </table>
      </div>
    </Panel>

    <div v-else class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <section v-for="e in columnasKanban" :key="e" class="rounded bg-slate-200/60 p-3">
        <h3 class="mb-2 flex items-center justify-between text-sm font-semibold capitalize text-slate-700">{{ e }} <Badge :valor="e">{{ porEstado[e]?.length ?? 0 }}</Badge></h3>
        <div class="space-y-2">
          <article v-for="c in porEstado[e]" :key="c.id" class="rounded border-l-4 bg-white p-3 text-sm shadow-sm" :class="{ 'border-so-green': e === 'activo', 'border-so-amber': e === 'suspendido', 'border-so-red': e === 'cortado' || e === 'retirado' }">
            <button class="block w-full text-left font-medium text-so-blue" @click="abrir(c)">{{ c.nombre_completo }}</button>
            <p class="text-xs text-slate-500">{{ c.telefono ?? '—' }} · {{ c.zonas?.nombre ?? 'Sin zona' }}</p>
            <select class="mt-2 w-full rounded border border-slate-200 text-xs" :value="c.estado" @change="mover(c, ($event.target as HTMLSelectElement).value)">
              <option v-for="x in columnasKanban" :key="x" :value="x">{{ x }}</option>
            </select>
          </article>
          <p v-if="!porEstado[e]?.length" class="py-3 text-center text-xs text-slate-400">Vacío</p>
        </div>
      </section>
    </div>

    <AppModal v-if="masivo" :titulo="masivo === 'cortar' ? 'Cortar servicio a varios clientes' : 'Reconectar varios clientes'" @close="masivo = null">
      <div class="space-y-3 text-sm">
        <p v-if="!contratosObjetivo.length" class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800">Ningún cliente seleccionado tiene contratos {{ masivo === 'cortar' ? 'activos para cortar' : 'cortados para reconectar' }}.</p>
        <template v-else>
          <p>Se aplicará a <b>{{ contratosObjetivo.length }}</b> contrato{{ contratosObjetivo.length === 1 ? '' : 's' }}. Se procesan uno por uno; si alguno falla, los demás continúan.</p>
          <p v-if="sinRed" class="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">{{ sinRed }} de ellos no tienen ONU vinculada: se cortarán solo si tienen IP y router configurados; si no, saldrán como fallidos y no se tocan.</p>
          <label v-if="masivo === 'cortar'" class="block text-xs font-medium uppercase text-slate-500">Motivo
            <select v-model="motivo" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm normal-case"><option v-for="m in MOTIVOS" :key="m">{{ m }}</option></select>
          </label>
          <ul class="max-h-40 overflow-auto rounded border border-slate-200 p-2 text-xs text-slate-600"><li v-for="k in contratosObjetivo" :key="k.id">{{ k.cliente }} · {{ k.numero }}</li></ul>
        </template>
        <div class="flex justify-end gap-2"><button class="rounded border px-4 py-2" @click="masivo = null">Cancelar</button>
          <button :class="['rounded px-4 py-2 font-medium text-white disabled:opacity-50', masivo === 'cortar' ? 'bg-so-red' : 'bg-so-green']" :disabled="enviando || !contratosObjetivo.length" @click="ejecutarMasivo">
            {{ enviando ? 'Aplicando en la red…' : masivo === 'cortar' ? `Cortar ${contratosObjetivo.length}` : `Reconectar ${contratosObjetivo.length}` }}</button></div>
      </div>
    </AppModal>

    <AppModal v-if="reporte" titulo="Resultado" ancho="max-w-xl" @close="reporte = null">
      <p class="mb-2 text-sm"><b class="text-so-green">{{ reporte.ok }}</b> correcto{{ reporte.ok === 1 ? '' : 's' }} · <b :class="reporte.fallidos ? 'text-so-red' : 'text-slate-500'">{{ reporte.fallidos }}</b> con error</p>
      <ul class="max-h-72 space-y-1 overflow-auto text-xs">
        <li v-for="r in reporte.resultados" :key="r.contrato_id" :class="r.ok ? 'text-slate-600' : 'text-so-red'">{{ r.ok ? '✓' : '✗' }} {{ nombreDe(r.contrato_id) }} — {{ r.mensaje }}</li>
      </ul>
      <div class="mt-3 text-right"><button class="rounded bg-so-blue px-4 py-2 text-sm text-white" @click="reporte = null">Cerrar</button></div>
    </AppModal>
  </div>
</template>
