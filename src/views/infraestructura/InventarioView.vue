<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PlusIcon, TrashIcon, PencilSquareIcon, LinkIcon, XMarkIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import AppModal from '@/components/ui/AppModal.vue'
import FormField from '@/components/ui/FormField.vue'
import InfraTabs from '@/components/infra/InfraTabs.vue'
import { api } from '@/lib/api'

interface Item { id: string; nombre: string; categoria: string; marca: string | null; modelo: string | null; serial: string | null; cantidad: number; unidad: string; estado: string; cliente_id: string | null; contrato_id: string | null; zona_id: string | null; bodega_id: string | null; costo_unitario: number | null; fecha_inicio_depreciacion: string | null; instalado_por: string | null; notas: string | null; clientes: { id: string; nombre_completo: string } | null; contratos: { numero: string } | null; zonas: { nombre: string } | null; bodegas: { nombre: string } | null }
interface Cli { id: string; nombre_completo: string; contratos: { id: string; numero: string; estado: string }[] }
interface Hist { id: number; serial: string; ok: boolean; texto: string }

const CATS = ['ont', 'router', 'antena', 'cable', 'conector', 'herramienta', 'otro']
const ESTADOS = ['disponible', 'asignado', 'instalado', 'dañado', 'baja', 'vendido']
const TONO: Record<string, 'verde' | 'azul' | 'rojo' | 'gris' | 'amarillo'> = { disponible: 'verde', asignado: 'azul', instalado: 'azul', 'dañado': 'rojo', baja: 'gris', vendido: 'gris' }
const route = useRoute(); const router = useRouter()

const items = ref<Item[]>([]); const clientes = ref<Cli[]>([]); const zonas = ref<{ id: string; nombre: string }[]>([]); const bodegas = ref<{ id: string; nombre: string }[]>([])
const sug = reactive({ marcas: [] as string[], modelos: [] as string[], unidades: [] as string[] })
const tecnicos = ref<{ id: string; nombre: string }[]>([])
const error = ref(''); const cargando = ref(true)
const filtroCat = ref(''); const q = ref('')
const resaltado = ref<string | null>(null)

async function cargar() {
  cargando.value = true
  try {
    const p = new URLSearchParams(); if (filtroCat.value) p.set('categoria', filtroCat.value); if (q.value.trim()) p.set('q', q.value.trim())
    items.value = await api<Item[]>(`/inventario/items?${p}`); error.value = ''
  } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}
let tq: ReturnType<typeof setTimeout> | undefined
watch([filtroCat, q], () => { clearTimeout(tq); tq = setTimeout(cargar, 250) })

// ---------------- Escáner (la pistola es un teclado: escribe rápido y termina con Enter) ----------------
const inputEscaner = ref<HTMLInputElement | null>(null)
const codigo = ref(''); const hist = ref<Hist[]>([]); let hid = 0
const enfocar = () => { void nextTick(() => inputEscaner.value?.focus()) }
async function escanear() {
  const serial = codigo.value.trim(); codigo.value = ''
  if (!serial) return
  try {
    const r = await api<{ existe: boolean; item?: Item }>('/inventario/escanear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ serial }) })
    hist.value.unshift({ id: ++hid, serial, ok: r.existe, texto: r.existe ? `${r.item!.nombre} → cantidad ${r.item!.cantidad}` : 'No existe en el inventario' })
    if (r.existe) await cargar()
  } catch (e) { hist.value.unshift({ id: ++hid, serial, ok: false, texto: (e as Error).message }) }
  enfocar()
}

// ---------------- Formulario de ítem ----------------
const form = ref<(Partial<Item> & { cliente_id?: string | null; contrato_id?: string | null }) | null>(null)
const errForm = ref(''); const guardando = ref(false)
const aviso = ref(''); const deteccion = ref<{ clienteId: string; contratoId: string; numero: string; clienteNombre: string } | null>(null)
const motivoSinContrato = ref('')
const nuevoItem = (serial = '') => { errForm.value = ''; aviso.value = ''; deteccion.value = null; motivoSinContrato.value = ''; form.value = { nombre: '', categoria: serial ? 'ont' : 'otro', marca: '', modelo: '', serial, cantidad: 1, unidad: 'unidad', estado: 'disponible', cliente_id: null, contrato_id: null, zona_id: null, bodega_id: bodegas.value[0]?.id ?? null, costo_unitario: null, fecha_inicio_depreciacion: null, instalado_por: null, notas: '' }; void cargarSug(); if (serial) void buscarSerial() }
const editar = (it: Item) => { errForm.value = ''; aviso.value = ''; deteccion.value = null; form.value = { ...it }; void cargarSug() }
async function cargarSug() { try { Object.assign(sug, await api(`/inventario/sugerencias?categoria=${form.value?.categoria ?? ''}`)) } catch { /* opcional */ } }
watch(() => form.value?.categoria, () => { if (form.value) void cargarSug() })

async function buscarSerial() {
  const f = form.value; const s = f?.serial?.trim(); if (!f || !s) return
  aviso.value = ''; deteccion.value = null; motivoSinContrato.value = ''
  try {
    const r = await api<{ encontrado: boolean; origen?: string; marca?: string | null; modelo?: string | null; nombre?: string | null; categoria?: string | null; vendor_id?: string | null; coincidenciaExacta?: boolean }>(`/inventario/lookup-serial/${encodeURIComponent(s)}`)
    if (r.encontrado) {
      if (!f.marca && r.marca) f.marca = r.marca
      if (!f.modelo && r.modelo) f.modelo = r.modelo
      if (!f.nombre && (r.nombre || r.modelo)) f.nombre = r.nombre ?? [r.marca, r.modelo].filter(Boolean).join(' ')
      if (r.categoria) f.categoria = r.categoria
      aviso.value = r.origen === 'serial' ? `Fabricante deducido del serial (${r.vendor_id}): ${r.marca ?? 'no reconocido'}.` : `Encontrado en ${({ olt_huawei: 'OLT Huawei', olt_vsol: 'OLT V-SOL', olt_zte: 'OLT ZTE', tr069: 'TR-069' } as Record<string, string>)[r.origen ?? ''] ?? r.origen}${r.coincidenciaExacta ? '' : ' (coincidencia por los últimos 8 caracteres)'}.`
    } else aviso.value = 'No se encontró en ningún sistema; completa los datos a mano.'
    if (f.categoria === 'ont') {
      await cargarClientes()
      const c = await api<{ encontrado: boolean; contratoId?: string; numero?: string; clienteId?: string; clienteNombre?: string; motivo?: string }>(`/inventario/lookup-contrato-por-serial/${encodeURIComponent(s)}`)
      if (c.encontrado) deteccion.value = { clienteId: c.clienteId!, contratoId: c.contratoId!, numero: c.numero!, clienteNombre: c.clienteNombre ?? '' }
      else motivoSinContrato.value = c.motivo ?? ''
    }
  } catch (e) { errForm.value = (e as Error).message }
}
function usarDeteccion() { const d = deteccion.value; if (d && form.value) { form.value.cliente_id = d.clienteId; form.value.contrato_id = d.contratoId; deteccion.value = null } }
async function cargarClientes() { if (!clientes.value.length) { try { clientes.value = await api<Cli[]>('/clientes') } catch { /* opcional */ } } }
const contratosDe = (id: string | null | undefined) => clientes.value.find((c) => c.id === id)?.contratos.filter((k) => k.estado !== 'finalizado') ?? []

async function guardar() {
  const f = form.value; if (!f) return
  if (!f.nombre?.trim()) { errForm.value = 'El nombre es obligatorio'; return }
  guardando.value = true; errForm.value = ''
  try {
    const cuerpo: Record<string, unknown> = { nombre: f.nombre, categoria: f.categoria, marca: f.marca, modelo: f.modelo, serial: f.serial, cantidad: Number(f.cantidad), unidad: f.unidad, estado: f.estado, zona_id: f.zona_id || null, bodega_id: f.bodega_id || null, costo_unitario: f.costo_unitario === null || (f.costo_unitario as unknown) === '' ? null : Number(f.costo_unitario), fecha_inicio_depreciacion: f.fecha_inicio_depreciacion || null, instalado_por: f.estado === 'instalado' ? f.instalado_por || null : null, notas: f.notas }
    if (!f.id && f.cliente_id) { cuerpo.cliente_id = f.cliente_id; cuerpo.contrato_id = f.contrato_id || null }
    const it = await api<Item>(f.id ? `/inventario/items/${f.id}` : '/inventario/items', { method: f.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    if (f.id && f.categoria === 'ont' && f.cliente_id && f.cliente_id !== it.cliente_id) await api(`/inventario/items/${f.id}/asignar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clienteId: f.cliente_id, contratoId: f.contrato_id || null }) })
    form.value = null; await cargar(); enfocar()
  } catch (e) { errForm.value = (e as Error).message } finally { guardando.value = false }
}
async function eliminar(it: Item) {
  if (!confirm(`¿Eliminar "${it.nombre}"?`)) return
  try { await api(`/inventario/items/${it.id}`, { method: 'DELETE' }); await cargar() } catch (e) { error.value = (e as Error).message }
}

// ---------------- Asignar / desasignar ----------------
const asignar = ref<{ it: Item; cliente: string; contrato: string } | null>(null); const errAsig = ref('')
async function abrirAsignar(it: Item) { await cargarClientes(); errAsig.value = ''; asignar.value = { it, cliente: it.cliente_id ?? '', contrato: it.contrato_id ?? '' } }
watch(() => asignar.value?.cliente, () => { const a = asignar.value; if (a && !contratosDe(a.cliente).some((k) => k.id === a.contrato)) a.contrato = '' })
async function confirmarAsignar() {
  const a = asignar.value; if (!a?.cliente) { errAsig.value = 'Elige un cliente'; return }
  try { await api(`/inventario/items/${a.it.id}/asignar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clienteId: a.cliente, contratoId: a.contrato || null }) }); asignar.value = null; await cargar(); enfocar() } catch (e) { errAsig.value = (e as Error).message }
}
async function quitarVinculo(it: Item) {
  if (!confirm(`¿Quitar el vínculo de "${it.nombre}" y devolverlo a bodega?`)) return
  try { await api(`/inventario/items/${it.id}/desasignar`, { method: 'POST' }); await cargar() } catch (e) { error.value = (e as Error).message }
}

const resumen = computed(() => ({ total: items.value.length, bodega: items.value.filter((i) => !i.cliente_id).length, asignados: items.value.filter((i) => i.cliente_id).length }))
const inp = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm'

onMounted(async () => {
  void api<{ id: string; nombre: string }[]>('/catalogos/zonas').then((z) => { zonas.value = z }).catch(() => undefined)
  void api<{ id: string; nombre: string }[]>('/inventario/bodegas').then((b) => { bodegas.value = b }).catch(() => undefined)
  await cargar(); enfocar()
  const id = route.query.item as string | undefined
  if (id) {
    await nextTick(); document.getElementById(`item-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    resaltado.value = id; setTimeout(() => { resaltado.value = null }, 3500)
    await router.replace({ query: { ...route.query, item: undefined } }) // un refresh no repite el scroll
  }
})
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-2xl font-light text-slate-800">Infraestructura <small class="text-base text-slate-500">inventario</small></h1>
      <button class="flex items-center gap-1 rounded bg-so-blue px-3 py-2 text-sm text-white" @click="nuevoItem()"><PlusIcon class="size-4" /> Nuevo ítem</button>
    </header>
    <InfraTabs />
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <div class="grid gap-4 lg:grid-cols-[1fr_20rem]">
      <Panel :titulo="`Equipos y material · ${resumen.total} (${resumen.bodega} en bodega, ${resumen.asignados} asignados)`">
        <template #acciones>
          <input v-model="q" placeholder="Buscar nombre, modelo, serial…" class="w-52 rounded border border-slate-300 px-3 py-1.5 text-sm" />
          <select v-model="filtroCat" class="rounded border border-slate-300 px-2 py-1.5 text-sm" aria-label="Categoría"><option value="">Todas</option><option v-for="c in CATS" :key="c" :value="c">{{ c }}</option></select>
        </template>
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-2 pr-3">Nombre</th><th class="pr-3">Categoría</th><th class="pr-3">Marca / modelo</th><th class="pr-3">Serial</th><th class="pr-3">Cantidad</th><th class="pr-3">Estado</th><th class="pr-3">Cliente</th><th class="pr-3">Zona</th><th /></tr></thead>
            <tbody>
              <tr v-for="it in items" :id="`item-${it.id}`" :key="it.id" :class="['border-b border-slate-100 transition-colors duration-700', resaltado === it.id && 'bg-amber-100']">
                <td class="py-2 pr-3 font-medium">{{ it.nombre }}</td><td class="pr-3">{{ it.categoria }}</td>
                <td class="pr-3">{{ it.marca ?? '—' }}<small class="block text-slate-500">{{ it.modelo ?? '' }}</small></td>
                <td class="pr-3 font-mono text-xs">{{ it.serial ?? '—' }}</td>
                <td class="pr-3 whitespace-nowrap">{{ it.cantidad }} {{ it.unidad }}</td>
                <td class="pr-3"><Badge :tono="TONO[it.estado] ?? 'gris'">{{ it.estado }}</Badge></td>
                <td class="pr-3"><RouterLink v-if="it.clientes" :to="`/clientes/${it.clientes.id}`" class="text-so-blue hover:underline">{{ it.clientes.nombre_completo }}</RouterLink><small v-if="it.contratos" class="block text-slate-400">{{ it.contratos.numero }}</small><Badge v-if="!it.clientes" tono="amarillo">BODEGA</Badge><small v-if="!it.clientes && it.bodegas" class="ml-1 text-slate-500">{{ it.bodegas.nombre }}</small></td>
                <td class="pr-3">{{ it.zonas?.nombre ?? '—' }}</td>
                <td class="whitespace-nowrap text-right">
                  <button class="mr-2 text-slate-500 hover:text-so-blue" title="Editar" @click="editar(it)"><PencilSquareIcon class="inline size-4" /></button>
                  <button v-if="!it.clientes" class="mr-2 text-slate-500 hover:text-so-blue" title="Asignar a cliente" @click="abrirAsignar(it)"><LinkIcon class="inline size-4" /></button>
                  <button v-else class="mr-2 text-xs text-slate-500 hover:text-so-red" title="Quitar vínculo" @click="quitarVinculo(it)">Quitar</button>
                  <button class="text-so-red" title="Eliminar" @click="eliminar(it)"><TrashIcon class="inline size-4" /></button>
                </td>
              </tr>
              <tr v-if="!items.length"><td colspan="9" class="py-6 text-center text-slate-500">{{ cargando ? 'Cargando…' : 'Sin ítems.' }}</td></tr>
            </tbody>
          </table>
        </div>
      </Panel>

      <aside class="lg:sticky lg:top-4 lg:self-start">
        <Panel titulo="Escáner de código de barras">
          <input ref="inputEscaner" v-model="codigo" class="w-full rounded border-2 border-so-blue px-3 py-2 font-mono text-sm" placeholder="Escanea o escribe un serial + Enter" autocomplete="off" @keyup.enter="escanear" @click="enfocar" />
          <p class="mt-1 text-xs text-slate-500">La pistola actúa como teclado. Serial existente: suma 1; si no existe, puedes registrarlo.</p>
          <div class="mt-3 flex items-center justify-between text-xs text-slate-500"><span>Historial de la sesión</span><button v-if="hist.length" class="hover:text-so-red" @click="hist = []; enfocar()">Limpiar</button></div>
          <ul class="mt-1 max-h-96 space-y-1.5 overflow-y-auto">
            <li v-for="h in hist" :key="h.id" :class="['rounded border px-2 py-1.5 text-xs', h.ok ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50']">
              <div class="flex items-start justify-between gap-1"><span class="break-all font-mono">{{ h.serial }}</span><button aria-label="Quitar" class="text-slate-400 hover:text-so-red" @click="hist = hist.filter((x) => x.id !== h.id)"><XMarkIcon class="size-3.5" /></button></div>
              <p>{{ h.texto }}</p>
              <button v-if="!h.ok && h.texto.startsWith('No existe')" class="mt-1 font-medium text-so-blue" @click="nuevoItem(h.serial)">Registrar como nuevo ítem</button>
            </li>
            <li v-if="!hist.length" class="text-xs text-slate-400">Aún no has escaneado nada.</li>
          </ul>
        </Panel>
      </aside>
    </div>

    <AppModal v-if="form" :titulo="form.id ? 'Editar ítem' : 'Nuevo ítem'" ancho="max-w-2xl" @close="form = null; enfocar()">
      <p v-if="errForm" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ errForm }}</p>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="guardar">
        <FormField label="Serial" :span="2" help="Escríbelo o escanéalo y pulsa Buscar para autocompletar marca y modelo.">
          <div class="flex gap-2"><input v-model="form.serial" :class="[inp, 'font-mono']" @keyup.enter.prevent="buscarSerial" /><button type="button" class="mt-1 rounded border border-slate-300 px-3 text-sm hover:bg-slate-50" @click="buscarSerial">Buscar</button></div>
        </FormField>
        <p v-if="aviso" class="rounded bg-sky-50 px-3 py-2 text-xs text-sky-800 sm:col-span-2">{{ aviso }}</p>
        <FormField label="Nombre" required><input v-model="form.nombre" :class="inp" /></FormField>
        <FormField label="Categoría"><select v-model="form.categoria" :class="inp"><option v-for="c in CATS" :key="c" :value="c">{{ c }}</option></select></FormField>
        <FormField label="Marca"><input v-model="form.marca" list="dl-marcas" :class="inp" /></FormField>
        <FormField label="Modelo"><input v-model="form.modelo" list="dl-modelos" :class="inp" /></FormField>
        <FormField label="Cantidad"><input v-model.number="form.cantidad" type="number" min="0" :class="inp" /></FormField>
        <FormField label="Unidad"><input v-model="form.unidad" list="dl-unidades" :class="inp" /></FormField>
        <FormField label="Estado"><select v-model="form.estado" :class="inp"><option v-for="e in ESTADOS" :key="e" :value="e">{{ e }}</option></select></FormField>
        <FormField label="Zona"><select v-model="form.zona_id" :class="inp"><option :value="null">—</option><option v-for="z in zonas" :key="z.id" :value="z.id">{{ z.nombre }}</option></select></FormField>
        <FormField v-if="!form.cliente_id" label="Bodega"><select v-model="form.bodega_id" :class="inp"><option :value="null">—</option><option v-for="b in bodegas" :key="b.id" :value="b.id">{{ b.nombre }}</option></select></FormField>
        <template v-if="form.categoria === 'ont'">
          <div v-if="deteccion" class="flex flex-wrap items-center gap-2 rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm sm:col-span-2">Detectado en la OLT: contrato <b>{{ deteccion.numero }}</b> de {{ deteccion.clienteNombre }}<button type="button" class="ml-auto rounded bg-so-blue px-3 py-1 text-xs text-white" @click="usarDeteccion">Usar esta detección</button></div>
          <p v-else-if="motivoSinContrato" class="text-xs text-slate-500 sm:col-span-2">{{ motivoSinContrato }}</p>
          <FormField label="Cliente"><select v-model="form.cliente_id" :class="inp" @focus="cargarClientes" @change="form!.contrato_id = null"><option :value="null">— Sin asignar (bodega) —</option><option v-for="c in clientes" :key="c.id" :value="c.id">{{ c.nombre_completo }}</option></select></FormField>
          <FormField label="Contrato"><select v-model="form.contrato_id" :disabled="!form.cliente_id" :class="inp"><option :value="null">—</option><option v-for="k in contratosDe(form.cliente_id)" :key="k.id" :value="k.id">{{ k.numero }}</option></select></FormField>
        </template>
        <FormField label="Costo unitario" help="Base de la depreciación y del costo de venta"><input v-model.number="form.costo_unitario" type="number" min="0" step="0.01" :class="inp" /></FormField>
        <FormField label="Inicio de depreciación"><input v-model="form.fecha_inicio_depreciacion" type="date" :class="inp" /></FormField>
        <FormField v-if="form.estado === 'instalado'" label="Técnico que instaló"><select v-model="form.instalado_por" :class="inp"><option :value="null">—</option><option v-for="u in tecnicos" :key="u.id" :value="u.id">{{ u.nombre }}</option></select></FormField>
        <FormField label="Notas" :span="2"><textarea v-model="form.notas" rows="2" :class="inp" /></FormField>
        <div class="flex justify-end gap-2 sm:col-span-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="form = null; enfocar()">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white disabled:opacity-60" :disabled="guardando">{{ guardando ? 'Guardando…' : 'Guardar' }}</button></div>
      </form>
      <datalist id="dl-marcas"><option v-for="m in sug.marcas" :key="m" :value="m" /></datalist>
      <datalist id="dl-modelos"><option v-for="m in sug.modelos" :key="m" :value="m" /></datalist>
      <datalist id="dl-unidades"><option v-for="m in sug.unidades" :key="m" :value="m" /></datalist>
    </AppModal>

    <AppModal v-if="asignar" :titulo="`Asignar «${asignar.it.nombre}»`" @close="asignar = null; enfocar()">
      <p v-if="errAsig" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ errAsig }}</p>
      <div class="grid gap-3">
        <FormField label="Cliente" required><select v-model="asignar.cliente" :class="inp"><option value="">— Seleccionar —</option><option v-for="c in clientes" :key="c.id" :value="c.id">{{ c.nombre_completo }}</option></select></FormField>
        <FormField label="Contrato"><select v-model="asignar.contrato" :disabled="!asignar.cliente" :class="inp"><option value="">— Sin contrato —</option><option v-for="k in contratosDe(asignar.cliente)" :key="k.id" :value="k.id">{{ k.numero }}</option></select></FormField>
        <div class="flex justify-end gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="asignar = null; enfocar()">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white" @click="confirmarAsignar">Asignar</button></div>
      </div>
    </AppModal>
  </div>
</template>
