<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { PlusIcon, MapPinIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import AppModal from '@/components/ui/AppModal.vue'
import FormField from '@/components/ui/FormField.vue'
import InfraTabs from '@/components/infra/InfraTabs.vue'
import { api } from '@/lib/api'

interface Elemento { id: string; nombre: string; tipo: string; potencia: string | null; spliteo: string | null; activo: boolean; imagen_url: string | null; lat: number; lng: number; notas: string | null; parent_id?: string | null }
interface Olt { id: string; nombre: string; brand: string; host: string; last_test_ok: boolean | null; lat: number | null; lng: number | null }
interface Cliente { id: string; nombre_completo: string; telefono: string | null; direccion: string | null; lat: number; lng: number; contratos?: { numero: string; estado: string }[] }
interface OntAct { olt_id: string; olt_nombre: string | null; serial: string; descripcion: string | null; posicion: string; rxPowerDbm: number | null; txPowerDbm: number | null; oltRxPowerDbm: number | null; lat: number | null; lng: number | null; notas: string | null }

const TIPOS: Record<string, { label: string; color: string; letra: string }> = {
  caja_nap: { label: 'Caja NAP', color: '#2563eb', letra: 'N' }, splitter: { label: 'Splitter', color: '#7c3aed', letra: 'S' },
  manga: { label: 'Manga de empalme', color: '#0891b2', letra: 'M' }, armario: { label: 'Armario', color: '#b45309', letra: 'A' },
  poste: { label: 'Poste', color: '#475569', letra: 'P' }, camara: { label: 'Cámara', color: '#be185d', letra: 'C' }, otro: { label: 'Otro', color: '#64748b', letra: '·' },
}
const CENTRO_DEFECTO: [number, number] = [23.6345, -102.5528] // México

interface RutaF { id: string; nombre: string; tipo: string; hilos: number | null; longitud_m: number | null; puntos: [number, number][]; desde_sitio_id: string | null; desde_olt_id: string | null; desde_elemento_id: string | null; hasta_sitio_id: string | null; hasta_elemento_id: string | null }
interface SitioF { id: string; nombre: string; lat: number | null; lng: number | null }
const rutas = ref<RutaF[]>([]); const sitios = ref<SitioF[]>([])
const elementos = ref<Elemento[]>([]); const olts = ref<Olt[]>([]); const clientes = ref<Cliente[]>([]); const onts = ref<OntAct[]>([])
const capas = reactive({ rutas: true, olt: true, clientes: true, pasivos: true, onts: true })
const error = ref(''); const info = ref(''); const cargando = ref(true)
const modoAgregar = ref(false)
const leyenda = ref(true)

const mapaEl = ref<HTMLElement | null>(null)
const mapa = shallowRef<L.Map | null>(null)
const grupos = { rutas: L.layerGroup(), olt: L.layerGroup(), clientes: L.layerGroup(), pasivos: L.layerGroup(), onts: L.layerGroup() }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const dbm = (v: number | null) => (v == null ? '—' : `${v.toFixed(2)} dBm`)
const icono = (color: string, texto: string, forma: 'circulo' | 'cuadro' = 'circulo') =>
  L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -12],
    html: `<div style="width:26px;height:26px;background:${color};color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);border-radius:${forma === 'circulo' ? '50%' : '5px'};display:flex;align-items:center;justify-content:center;font:600 11px system-ui">${esc(texto)}</div>` })

async function cargar() {
  cargando.value = true; error.value = ''
  try {
    const [e, o, c, n, r, si] = await Promise.all([api<Elemento[]>('/infra/elementos'), api<Olt[]>('/infra/olts'), api<Cliente[]>('/infra/onus'), api<OntAct[]>('/infra/ont-ubicaciones'), api<RutaF[]>('/infra/rutas'), api<SitioF[]>('/infra/sitios')])
    elementos.value = e; olts.value = o; clientes.value = c; onts.value = n; rutas.value = r; sitios.value = si
  } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}

/** Arrastrar un marcador guarda su posición al instante; si falla, vuelve a donde estaba. */
function arrastrable(m: L.Marker, guardar: (lat: number, lng: number) => Promise<void>) {
  const origen = m.getLatLng()
  m.on('dragend', async () => {
    const p = m.getLatLng()
    try { await guardar(p.lat, p.lng); info.value = 'Ubicación guardada.' } catch (e) { m.setLatLng(origen); error.value = (e as Error).message }
  })
}

const COLOR_RUTA: Record<string, string> = { troncal: '#dc2626', distribucion: '#2563eb', acometida: '#16a34a' }
function posicion(tipo: 'sitio' | 'olt' | 'elemento', id: string | null): [number, number] | null {
  if (!id) return null
  const x = tipo === 'sitio' ? sitios.value.find((v) => v.id === id) : tipo === 'olt' ? olts.value.find((v) => v.id === id) : elementos.value.find((v) => v.id === id)
  return x && x.lat != null && x.lng != null ? [x.lat, x.lng] : null
}
/** Rutas de fibra dibujadas, y para lo no trazado: enlace punteado entre el elemento y su elemento superior. */
function dibujarRed() {
  for (const r of rutas.value) {
    const a = posicion('sitio', r.desde_sitio_id) ?? posicion('olt', r.desde_olt_id) ?? posicion('elemento', r.desde_elemento_id)
    const b = posicion('sitio', r.hasta_sitio_id) ?? posicion('elemento', r.hasta_elemento_id)
    const pts = [...(a ? [a] : []), ...r.puntos, ...(b ? [b] : [])]
    if (pts.length < 2) continue
    L.polyline(pts, { color: COLOR_RUTA[r.tipo] ?? '#64748b', weight: r.tipo === 'troncal' ? 4 : 3, opacity: 0.85 }).bindPopup(`<b>${esc(r.nombre)}</b><br>${esc(r.tipo)}${r.hilos ? ` · ${r.hilos} hilos` : ''}${r.longitud_m != null ? ` · ${r.longitud_m} m` : ''}`).addTo(grupos.rutas)
  }
  const tieneRuta = new Set(rutas.value.map((r) => r.hasta_elemento_id).filter(Boolean))
  for (const e of elementos.value) {
    if (!e.parent_id || tieneRuta.has(e.id)) continue
    const p = posicion('elemento', e.parent_id)
    if (p) L.polyline([p, [e.lat, e.lng]], { color: '#7c3aed', weight: 2, opacity: 0.6, dashArray: '4 6' }).addTo(grupos.rutas)
  }
}

function dibujar() {
  for (const g of Object.values(grupos)) g.clearLayers()
  dibujarRed()
  for (const o of olts.value) {
    if (o.lat == null || o.lng == null) continue
    const m = L.marker([o.lat, o.lng], { icon: icono(o.last_test_ok === false ? '#dc2626' : o.last_test_ok ? '#16a34a' : '#64748b', 'OLT', 'cuadro'), draggable: true, zIndexOffset: 500 })
    m.bindPopup(`<b>${esc(o.nombre)}</b><br>${esc(o.brand)} · ${esc(o.host)}<br>${o.last_test_ok === false ? 'Sin conexión' : o.last_test_ok ? 'En línea' : 'Sin probar'}`)
    arrastrable(m, async (la, ln) => { await api(`/infra/olts/${o.id}/ubicacion`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: la, lng: ln }) }); o.lat = la; o.lng = ln })
    m.addTo(grupos.olt)
  }
  for (const c of clientes.value) {
    const k = (c.contratos ?? []).map((x) => `${esc(x.numero)} (${esc(x.estado)})`).join('<br>')
    L.marker([c.lat, c.lng], { icon: icono('#0ea5e9', 'C') }).bindPopup(`<b>${esc(c.nombre_completo)}</b><br>${esc(c.telefono ?? '')}<br>${esc(c.direccion ?? '')}${k ? `<hr>${k}` : ''}<br><a href="/clientes/${esc(c.id)}">Ver cliente</a>`).addTo(grupos.clientes)
  }
  for (const e of elementos.value) {
    const t = TIPOS[e.tipo] ?? TIPOS.otro!
    const m = L.marker([e.lat, e.lng], { icon: icono(e.activo ? t.color : '#9ca3af', t.letra), draggable: true })
    m.bindPopup(`<b>${esc(e.nombre)}</b> <small>${esc(t.label)}${e.activo ? '' : ' · inactivo'}</small><br>${e.potencia ? `Potencia: ${esc(e.potencia)}<br>` : ''}${e.spliteo ? `Spliteo: ${esc(e.spliteo)}<br>` : ''}${e.notas ? `${esc(e.notas)}<br>` : ''}${e.imagen_url ? `<img src="${esc(e.imagen_url)}" style="max-width:180px;margin-top:4px" alt="">` : ''}<br><a href="#" data-edit-el="${esc(e.id)}">Editar →</a>`)
    arrastrable(m, async (la, ln) => { await api(`/infra/elementos/${e.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: la, lng: ln }) }); e.lat = la; e.lng = ln })
    m.addTo(grupos.pasivos)
  }
  for (const n of onts.value) {
    if (n.lat == null || n.lng == null) continue
    const m = L.marker([n.lat, n.lng], { icon: icono('#16a34a', 'ONT'), draggable: true })
    m.bindPopup(`<b>${esc(n.descripcion ?? n.serial)}</b><br><small>${esc(n.olt_nombre ?? '')} · ${esc(n.posicion)}</small><br>Serial: <code>${esc(n.serial)}</code><br>Potencia ONT (Rx/Tx): ${dbm(n.rxPowerDbm)} / ${dbm(n.txPowerDbm)}<br>Rx medida por la OLT: ${dbm(n.oltRxPowerDbm)}<br><a href="#" data-edit-ont="${esc(n.olt_id)}|${esc(n.serial)}">Editar ubicación →</a>`)
    arrastrable(m, async (la, ln) => { await guardarOnt(n, la, ln) })
    m.addTo(grupos.onts)
  }
}
async function guardarOnt(n: OntAct, la: number, ln: number) {
  await api('/infra/ont-ubicaciones', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ olt_id: n.olt_id, serial: n.serial, lat: la, lng: ln }) })
  n.lat = la; n.lng = ln
}
watch(() => [elementos.value, olts.value, clientes.value, onts.value], dibujar)
watch(capas, () => {
  const m = mapa.value; if (!m) return
  for (const k of Object.keys(grupos) as (keyof typeof grupos)[]) { if (capas[k]) grupos[k].addTo(m); else grupos[k].remove() }
}, { deep: true })

// ---------------- Formulario de elemento (las coordenadas solo se fijan sobre el mapa) ----------------
const form = ref<Partial<Elemento> & { id?: string } | null>(null)
const guardando = ref(false); const errForm = ref('')
const nuevo = (la: number, ln: number) => { errForm.value = ''; form.value = { nombre: '', tipo: 'caja_nap', activo: true, potencia: '', spliteo: '', notas: '', imagen_url: '', lat: la, lng: ln } }
async function guardarElemento() {
  const f = form.value; if (!f) return
  if (!f.nombre?.trim()) { errForm.value = 'El nombre es obligatorio'; return }
  guardando.value = true; errForm.value = ''
  try {
    const cuerpo = { nombre: f.nombre, tipo: f.tipo, potencia: f.potencia, spliteo: f.spliteo, activo: f.activo, notas: f.notas, imagen_url: f.imagen_url, ...(f.id ? {} : { lat: f.lat, lng: f.lng }) }
    await api(f.id ? `/infra/elementos/${f.id}` : '/infra/elementos', { method: f.id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    form.value = null; await cargar()
  } catch (e) { errForm.value = (e as Error).message } finally { guardando.value = false }
}
async function borrarElemento() {
  const f = form.value; if (!f?.id || !confirm(`¿Eliminar "${f.nombre}"?`)) return
  try { await api(`/infra/elementos/${f.id}`, { method: 'DELETE' }); form.value = null; await cargar() } catch (e) { errForm.value = (e as Error).message }
}

// ---------------- Editar ubicación exacta de una ONT ----------------
const ontEdit = ref<{ n: OntAct; lat: string; lng: string } | null>(null)
async function guardarOntEdit() {
  const e = ontEdit.value; if (!e) return
  try { await guardarOnt(e.n, Number(e.lat), Number(e.lng)); ontEdit.value = null; dibujar() } catch (x) { errForm.value = (x as Error).message }
}

// ---------------- Auto-ubicar ONTs sin ubicación alrededor del centro del mapa ----------------
async function autoUbicar() {
  const m = mapa.value; if (!m) return
  const c = m.getCenter()
  if (!confirm(`Se colocarán al azar, en un radio de 3 km alrededor del centro actual del mapa, las ONTs activas que aún no tienen ubicación. Luego corrígelas arrastrándolas. ¿Continuar?`)) return
  try { const r = await api<{ ubicadas: number }>('/infra/ont-ubicaciones/auto-ubicar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: c.lat, lng: c.lng, radio_km: 3 }) }); info.value = `${r.ubicadas} ONT(s) ubicadas.`; await cargar() } catch (e) { error.value = (e as Error).message }
}

const oltsSinUbicar = computed(() => olts.value.filter((o) => o.lat == null || o.lng == null))
async function ubicarOlt(o: Olt) {
  const c = mapa.value?.getCenter(); if (!c) return
  try { await api(`/infra/olts/${o.id}/ubicacion`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lat: c.lat, lng: c.lng }) }); o.lat = c.lat; o.lng = c.lng; dibujar(); info.value = `${o.nombre} colocada en el centro del mapa: arrástrala a su lugar.` } catch (e) { error.value = (e as Error).message }
}

const stats = computed(() => ({
  olt: olts.value.length, enLinea: olts.value.filter((o) => o.last_test_ok).length, caidas: olts.value.filter((o) => o.last_test_ok === false).length,
  clientes: clientes.value.length, pasivos: elementos.value.length, ontsUb: onts.value.filter((o) => o.lat != null).length, ontsSin: onts.value.filter((o) => o.lat == null).length,
}))

function alClickPopup(ev: Event) {
  const a = (ev.target as HTMLElement).closest('a[data-edit-el],a[data-edit-ont]') as HTMLElement | null; if (!a) return
  ev.preventDefault()
  if (a.dataset.editEl) { const e = elementos.value.find((x) => x.id === a.dataset.editEl); if (e) { errForm.value = ''; form.value = { ...e } } }
  else if (a.dataset.editOnt) { const [o, s] = a.dataset.editOnt.split('|'); const n = onts.value.find((x) => x.olt_id === o && x.serial === s); if (n) ontEdit.value = { n, lat: String(n.lat ?? ''), lng: String(n.lng ?? '') } }
}

onMounted(async () => {
  const m = L.map(mapaEl.value!, { center: CENTRO_DEFECTO, zoom: 5 })
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m)
  for (const g of Object.values(grupos)) g.addTo(m)
  m.on('click', (ev: L.LeafletMouseEvent) => { if (modoAgregar.value) { modoAgregar.value = false; nuevo(ev.latlng.lat, ev.latlng.lng) } })
  mapa.value = m
  mapaEl.value!.addEventListener('click', alClickPopup)
  await cargar()
  const pts = [...olts.value.filter((o) => o.lat != null).map((o) => [o.lat!, o.lng!] as [number, number]), ...elementos.value.map((e) => [e.lat, e.lng] as [number, number]), ...clientes.value.map((c) => [c.lat, c.lng] as [number, number]), ...onts.value.filter((o) => o.lat != null).map((o) => [o.lat!, o.lng!] as [number, number])]
  if (pts.length) m.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 16 })
  const q = new URLSearchParams(location.hash.split('?')[1] ?? location.search) // ?lat=&lng=&zoom= desde Topología
  if (q.get('lat') && q.get('lng')) m.setView([Number(q.get('lat')), Number(q.get('lng'))], Number(q.get('zoom') ?? 17))
  dibujar()
})
onBeforeUnmount(() => { mapaEl.value?.removeEventListener('click', alClickPopup); mapa.value?.remove() })
</script>

<template>
  <div class="space-y-4">
    <header><h1 class="text-2xl font-light text-slate-800">Infraestructura <small class="text-base text-slate-500">mapa de red</small></h1></header>
    <InfraTabs />
    <p v-if="error" class="flex justify-between rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700"><span>{{ error }}</span><button aria-label="Cerrar" @click="error = ''">✕</button></p>
    <p v-if="info" class="flex justify-between rounded bg-emerald-50 px-4 py-2 text-sm text-emerald-700"><span>{{ info }}</span><button aria-label="Cerrar" @click="info = ''">✕</button></p>

    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">OLT</p><p class="text-xl font-light">{{ stats.olt }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">En línea</p><p class="text-xl font-light text-emerald-600">{{ stats.enLinea }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">Caídas</p><p class="text-xl font-light" :class="stats.caidas > 0 && 'text-so-red'">{{ stats.caidas }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">Clientes ubicados</p><p class="text-xl font-light">{{ stats.clientes }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">Elementos pasivos</p><p class="text-xl font-light">{{ stats.pasivos }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">ONTs activas ubicadas</p><p class="text-xl font-light">{{ stats.ontsUb }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">ONTs sin ubicar</p><p class="text-xl font-light" :class="stats.ontsSin > 0 && 'text-amber-600'">{{ stats.ontsSin }}</p></div>
    </div>

    <Panel>
      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <label v-for="[k, l] in ([['rutas', 'Rutas de fibra'], ['olt', 'OLT'], ['clientes', 'Clientes'], ['pasivos', 'Elementos pasivos'], ['onts', 'ONTs activas']] as const)" :key="k" class="flex items-center gap-1.5"><input v-model="capas[k]" type="checkbox" /> {{ l }}</label>
        <div class="ml-auto flex flex-wrap gap-2">
          <button class="rounded border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:opacity-50" :disabled="!stats.ontsSin" title="Coloca al azar las ONTs activas sin ubicación" @click="autoUbicar"><MapPinIcon class="mr-1 inline size-4" />Ubicar ONTs sin posición</button>
          <button :class="['flex items-center gap-1 rounded px-3 py-1.5 text-white', modoAgregar ? 'bg-amber-600' : 'bg-so-blue']" @click="modoAgregar = !modoAgregar"><PlusIcon class="size-4" />{{ modoAgregar ? 'Haz clic en el mapa…' : 'Agregar elemento' }}</button>
        </div>
      </div>
      <div class="relative">
        <div ref="mapaEl" :class="['z-0 h-[65vh] min-h-96 w-full rounded border border-slate-200', modoAgregar && 'cursor-crosshair']" />
        <p v-if="cargando" class="absolute left-3 top-3 z-[500] rounded bg-white px-3 py-1 text-xs shadow">Cargando…</p>
        <div class="absolute bottom-3 left-3 z-[500] rounded bg-white/95 p-2 text-xs shadow">
          <button class="font-medium text-slate-600" @click="leyenda = !leyenda">Leyenda {{ leyenda ? '▾' : '▸' }}</button>
          <ul v-if="leyenda" class="mt-1 space-y-0.5">
            <li><span class="mr-1 inline-block size-3 rounded-sm bg-green-600" />OLT en línea · <span class="mr-1 inline-block size-3 rounded-sm bg-red-600" />caída</li>
            <li><span class="mr-1 inline-block size-3 rounded-full bg-sky-500" />Cliente · <span class="mr-1 inline-block size-3 rounded-full bg-green-600" />ONT activa</li>
            <li v-for="(t, k) in TIPOS" :key="k"><span class="mr-1 inline-block size-3 rounded-full" :style="{ background: t.color }" />{{ t.label }}</li>
            <li><span class="mr-1 inline-block size-3 rounded-full bg-gray-400" />Pasivo inactivo</li>
          </ul>
        </div>
      </div>
      <p class="mt-2 text-xs text-slate-500">Arrastra cualquier marcador para cambiar su ubicación; se guarda al soltar.</p>
      <p v-if="oltsSinUbicar.length" class="mt-2 text-sm text-amber-700">OLT sin ubicación:
        <button v-for="o in oltsSinUbicar" :key="o.id" class="ml-2 rounded border border-amber-300 px-2 py-0.5 text-xs hover:bg-amber-50" @click="ubicarOlt(o)">Colocar «{{ o.nombre }}» en el centro</button></p>
    </Panel>

    <AppModal v-if="form" :titulo="form.id ? 'Editar elemento' : 'Nuevo elemento'" @close="form = null">
      <p v-if="errForm" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ errForm }}</p>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="guardarElemento">
        <FormField label="Nombre" required :span="2"><input v-model="form.nombre" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" /></FormField>
        <FormField label="Tipo"><select v-model="form.tipo" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"><option v-for="(t, k) in TIPOS" :key="k" :value="k">{{ t.label }}</option></select></FormField>
        <FormField label="Estado"><select v-model="form.activo" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"><option :value="true">Activo</option><option :value="false">Inactivo</option></select></FormField>
        <FormField label="Potencia" help="Texto libre, ej. −15 dBm"><input v-model="form.potencia" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" /></FormField>
        <FormField label="Spliteo" help="Ej. 1:8"><input v-model="form.spliteo" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" /></FormField>
        <FormField label="URL de la foto" :span="2"><input v-model="form.imagen_url" placeholder="https://…" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" /></FormField>
        <FormField label="Notas" :span="2"><textarea v-model="form.notas" rows="2" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" /></FormField>
        <p class="text-xs text-slate-500 sm:col-span-2">La ubicación se fija con el clic en el mapa y se corrige arrastrando el marcador.</p>
        <div class="flex justify-between gap-2 sm:col-span-2">
          <button v-if="form.id" type="button" class="rounded border border-so-red px-3 py-2 text-sm text-so-red" @click="borrarElemento">Eliminar</button><span v-else />
          <div class="flex gap-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="form = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white disabled:opacity-60" :disabled="guardando">{{ guardando ? 'Guardando…' : 'Guardar' }}</button></div>
        </div>
      </form>
    </AppModal>

    <AppModal v-if="ontEdit" titulo="Ubicación exacta de la ONT" @close="ontEdit = null">
      <p class="mb-3 text-sm text-slate-600">{{ ontEdit.n.descripcion ?? ontEdit.n.serial }}</p>
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="guardarOntEdit">
        <FormField label="Latitud"><input v-model="ontEdit.lat" inputmode="decimal" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" /></FormField>
        <FormField label="Longitud"><input v-model="ontEdit.lng" inputmode="decimal" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" /></FormField>
        <div class="flex justify-end gap-2 sm:col-span-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="ontEdit = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">Guardar</button></div>
      </form>
    </AppModal>
  </div>
</template>
