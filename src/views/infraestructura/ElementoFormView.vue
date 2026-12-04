<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { ArrowLeftIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import FormField from '@/components/ui/FormField.vue'
import { api } from '@/lib/api'
import { TIPOS_ELEMENTO, type ElementoUso } from '@/lib/infra-tipos'

// Alta/edición de splitter, caja NAP, manga… en una página propia (como el alta de cliente).
const route = useRoute(); const router = useRouter()
const id = route.params.id as string | undefined
const editando = !!id
interface El { id: string; nombre: string; tipo: string; activo: boolean; potencia: string | null; spliteo: string | null; imagen_url: string | null; notas: string | null; lat: number; lng: number; sitio_id: string | null; parent_id: string | null; olt_id: string | null; pon_frame: number | null; pon_slot: number | null; pon_port: number | null; capacidad_puertos: number | null }

const q = route.query
const f = reactive({ nombre: '', tipo: 'caja_nap', activo: true, potencia: '', spliteo: '', imagen_url: '', notas: '', capacidad_puertos: '' as number | '', sitio_id: String(q.sitio_id ?? ''), conexion: (q.parent_id ? 'elemento' : q.olt_id ? 'pon' : 'ninguna') as 'pon' | 'elemento' | 'ninguna', parent_id: String(q.parent_id ?? ''), olt_id: String(q.olt_id ?? ''), pon_frame: q.pon_frame != null ? Number(q.pon_frame) : (0 as number | ''), pon_slot: q.pon_slot != null ? Number(q.pon_slot) : ('' as number | ''), pon_port: q.pon_port != null ? Number(q.pon_port) : ('' as number | ''), lat: q.lat ? Number(q.lat) : (null as number | null), lng: q.lng ? Number(q.lng) : (null as number | null) })
const errores = reactive<Record<string, string>>({})
const error = ref(''); const guardando = ref(false); const cargando = ref(editando)
const sitios = ref<{ id: string; nombre: string }[]>([]); const olts = ref<{ id: string; nombre: string }[]>([]); const padres = ref<ElementoUso[]>([])
const puertosOlt = ref<{ frame: number; slot: number; port: number; usados: number; capacidad: number; nivel: string }[]>([])
const uso = ref<ElementoUso | null>(null)

onMounted(async () => {
  void api<{ id: string; nombre: string }[]>('/infra/sitios').then((s) => { sitios.value = s }).catch(() => undefined)
  void api<{ id: string; nombre: string }[]>('/infra/olts').then((o) => { olts.value = o }).catch(() => undefined)
  try { padres.value = (await api<ElementoUso[]>('/infra/elementos-uso')).filter((e) => e.id !== id) } catch { /* opcional */ }
  if (editando) {
    try {
      const e = (await api<El[]>('/infra/elementos')).find((x) => x.id === id)
      if (!e) { error.value = 'Elemento no encontrado'; return }
      Object.assign(f, { nombre: e.nombre, tipo: e.tipo, activo: e.activo, potencia: e.potencia ?? '', spliteo: e.spliteo ?? '', imagen_url: e.imagen_url ?? '', notas: e.notas ?? '', capacidad_puertos: e.capacidad_puertos ?? '', sitio_id: e.sitio_id ?? '', parent_id: e.parent_id ?? '', olt_id: e.olt_id ?? '', pon_frame: e.pon_frame ?? 0, pon_slot: e.pon_slot ?? '', pon_port: e.pon_port ?? '', lat: e.lat, lng: e.lng, conexion: e.parent_id ? 'elemento' : e.olt_id ? 'pon' : 'ninguna' })
      uso.value = (await api<ElementoUso[]>('/infra/elementos-uso')).find((x) => x.id === id) ?? null
    } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
  }
  iniciarMapa()
})

// Puertos conocidos de la OLT elegida (para no teclear a ciegas)
watch(() => f.olt_id, async (o) => { puertosOlt.value = []; if (o) try { puertosOlt.value = await api(`/infra/puertos-pon?olt_id=${o}`) } catch { /* se escribe a mano */ } }, { immediate: true })
const elegirPuerto = (v: string) => { if (!v) return; const [a, b, c] = v.split('/').map(Number); f.pon_frame = a!; f.pon_slot = b!; f.pon_port = c! }
const PRESETS = [2, 4, 8, 16, 32, 64]
const aplicarRatio = (n: number) => { f.capacidad_puertos = n; if (f.tipo === 'splitter') f.spliteo = `1:${n}` }

// ---------------- Mapa selector de ubicación ----------------
const mapaEl = ref<HTMLElement | null>(null); const mapa = shallowRef<L.Map | null>(null); let marcador: L.Marker | null = null
function colocar(la: number, ln: number) {
  f.lat = la; f.lng = ln; delete errores.lat
  if (marcador) marcador.setLatLng([la, ln])
  else { marcador = L.marker([la, ln], { draggable: true }).addTo(mapa.value!); marcador.on('dragend', () => { const p = marcador!.getLatLng(); f.lat = p.lat; f.lng = p.lng }) }
}
function iniciarMapa() {
  const m = L.map(mapaEl.value!, { center: f.lat != null ? [f.lat, f.lng!] : [23.6345, -102.5528], zoom: f.lat != null ? 17 : 5 })
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m)
  mapa.value = m
  if (f.lat != null) colocar(f.lat, f.lng!)
  m.on('click', (e: L.LeafletMouseEvent) => colocar(e.latlng.lat, e.latlng.lng))
  setTimeout(() => m.invalidateSize(), 200)
}
function miUbicacion() { navigator.geolocation?.getCurrentPosition((p) => { colocar(p.coords.latitude, p.coords.longitude); mapa.value?.setView([p.coords.latitude, p.coords.longitude], 18) }, () => { error.value = 'No se pudo obtener tu ubicación: haz clic en el mapa.' }) }
onBeforeUnmount(() => mapa.value?.remove())

// ---------------- Guardar ----------------
const num = (v: number | '') => (v === '' ? null : Number(v))
async function guardar() {
  for (const k of Object.keys(errores)) delete errores[k]; error.value = ''
  if (!f.nombre.trim()) errores.nombre = 'Obligatorio'
  if (f.lat == null || f.lng == null) errores.lat = 'Haz clic en el mapa para ubicar el elemento'
  if (f.conexion === 'pon' && (!f.olt_id || f.pon_slot === '' || f.pon_port === '')) errores.pon = 'Indica la OLT, el slot y el puerto PON'
  if (f.conexion === 'elemento' && !f.parent_id) errores.parent = 'Elige el elemento superior'
  if (Object.keys(errores).length) { document.querySelector<HTMLElement>('[aria-invalid="true"]')?.scrollIntoView({ block: 'center' }); return }
  guardando.value = true
  try {
    const cuerpo: Record<string, unknown> = {
      nombre: f.nombre, tipo: f.tipo, activo: f.activo, potencia: f.potencia || null, spliteo: f.spliteo || null, imagen_url: f.imagen_url || null, notas: f.notas || null,
      capacidad_puertos: num(f.capacidad_puertos), sitio_id: f.sitio_id || null, lat: f.lat, lng: f.lng,
      parent_id: f.conexion === 'elemento' ? f.parent_id : null,
      olt_id: f.conexion === 'pon' ? f.olt_id : null, pon_frame: f.conexion === 'pon' ? num(f.pon_frame) : null, pon_slot: f.conexion === 'pon' ? num(f.pon_slot) : null, pon_port: f.conexion === 'pon' ? num(f.pon_port) : null,
    }
    await api(editando ? `/infra/elementos/${id}` : '/infra/elementos', { method: editando ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    await router.push('/infraestructura/topologia')
  } catch (e) { error.value = (e as Error).message; window.scrollTo({ top: 0, behavior: 'smooth' }) } finally { guardando.value = false }
}
async function eliminar() {
  if (!confirm(`¿Eliminar "${f.nombre}"?`)) return
  try { await api(`/infra/elementos/${id}`, { method: 'DELETE' }); await router.push('/infraestructura/topologia') } catch (e) { error.value = (e as Error).message; window.scrollTo({ top: 0, behavior: 'smooth' }) }
}

const inp = (k: string) => ['mt-1 w-full rounded border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2', errores[k] ? 'border-so-red focus:ring-so-red/20' : 'border-slate-300 focus:border-so-blue focus:ring-so-blue/20']
const paso = 'inline-flex size-6 items-center justify-center rounded-full bg-so-blue text-xs font-semibold text-white'
const esContenedor = computed(() => ['splitter', 'caja_nap', 'manga', 'armario'].includes(f.tipo))
</script>

<template>
  <div class="space-y-4 pb-2">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">{{ editando ? 'Editar elemento' : 'Nuevo elemento de red' }}</h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/infraestructura/topologia" class="text-so-blue">Infraestructura</RouterLink> / {{ editando ? f.nombre : 'Nuevo' }}</p>
      </div>
      <RouterLink to="/infraestructura/topologia" class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50"><ArrowLeftIcon class="size-4" /> Volver</RouterLink>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-if="cargando" class="text-sm text-slate-500">Cargando…</p>

    <form id="form-el" class="space-y-4" novalidate @submit.prevent="guardar">
      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">1</span> Datos del elemento</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField label="Nombre" required :error="errores.nombre" :span="2"><input v-model="f.nombre" :class="inp('nombre')" :aria-invalid="!!errores.nombre" placeholder="NAP-014 Col. Centro" /></FormField>
          <FormField label="Tipo"><select v-model="f.tipo" :class="inp('tipo')"><option v-for="(t, k) in TIPOS_ELEMENTO" :key="k" :value="k">{{ t.label }}</option></select></FormField>
          <FormField label="Estado"><select v-model="f.activo" :class="inp('activo')"><option :value="true">Activo</option><option :value="false">Inactivo</option></select></FormField>
          <FormField label="Potencia" help="Texto libre, ej. −15 dBm"><input v-model="f.potencia" :class="inp('potencia')" /></FormField>
          <FormField label="URL de la foto"><input v-model="f.imagen_url" :class="inp('imagen_url')" placeholder="https://…" /></FormField>
          <FormField label="Notas" :span="3"><textarea v-model="f.notas" rows="2" :class="inp('notas')" /></FormField>
        </div>
      </Panel>

      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">2</span> Capacidad</h2>
        <div v-if="esContenedor" class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField label="Puertos de salida" :error="errores.capacidad" help="Los clientes (y los elementos que cuelguen de él) ocupan estos puertos."><input v-model.number="f.capacidad_puertos" type="number" min="1" max="512" :class="inp('capacidad')" /></FormField>
          <FormField label="Relación (spliteo)" help="Ej. 1:8. Se llena sola con los botones."><input v-model="f.spliteo" :class="inp('spliteo')" /></FormField>
          <div><p class="text-sm font-medium text-slate-700">Atajos</p><div class="mt-1 flex flex-wrap gap-1.5"><button v-for="n in PRESETS" :key="n" type="button" class="rounded border border-slate-300 px-2.5 py-1 text-sm hover:bg-slate-50" @click="aplicarRatio(n)">1:{{ n }}</button></div></div>
          <p v-if="uso" class="text-sm text-slate-600 md:col-span-2 lg:col-span-3">Ocupación actual: <b>{{ uso.usados }}</b> de {{ uso.capacidad ?? '—' }} ({{ uso.clientes }} cliente(s), {{ uso.hijos }} elemento(s) conectado(s)). No se puede bajar la capacidad por debajo de lo ocupado.</p>
        </div>
        <p v-else class="text-sm text-slate-500">Un {{ TIPOS_ELEMENTO[f.tipo]?.label.toLowerCase() }} no reparte puertos.</p>
      </Panel>

      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">3</span> Dónde está en la red</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField label="Sitio / PoP"><select v-model="f.sitio_id" :class="inp('sitio')"><option value="">— Ninguno —</option><option v-for="s in sitios" :key="s.id" :value="s.id">{{ s.nombre }}</option></select></FormField>
          <FormField label="Se conecta a"><select v-model="f.conexion" :class="inp('conexion')"><option value="pon">Un puerto PON de una OLT</option><option value="elemento">Otro splitter o caja (cascada)</option><option value="ninguna">Sin conectar todavía</option></select></FormField>
          <template v-if="f.conexion === 'pon'">
            <FormField label="OLT" required :error="errores.pon"><select v-model="f.olt_id" :class="inp('pon')" :aria-invalid="!!errores.pon"><option value="">— Seleccionar —</option><option v-for="o in olts" :key="o.id" :value="o.id">{{ o.nombre }}</option></select></FormField>
            <FormField v-if="puertosOlt.length" label="Puerto conocido"><select :class="inp('pon_sel')" @change="elegirPuerto(($event.target as HTMLSelectElement).value)"><option value="">— Elegir o escribir abajo —</option><option v-for="p in puertosOlt" :key="`${p.frame}/${p.slot}/${p.port}`" :value="`${p.frame}/${p.slot}/${p.port}`">{{ p.frame }}/{{ p.slot }}/{{ p.port }} · {{ p.usados }}/{{ p.capacidad }} ONUs</option></select></FormField>
            <div class="grid grid-cols-3 gap-2 md:col-span-2 lg:col-span-1">
              <FormField label="Frame"><input v-model.number="f.pon_frame" type="number" min="0" :class="inp('pon_frame')" /></FormField>
              <FormField label="Slot"><input v-model.number="f.pon_slot" type="number" min="0" :class="inp('pon')" /></FormField>
              <FormField label="Puerto"><input v-model.number="f.pon_port" type="number" min="0" :class="inp('pon')" /></FormField>
            </div>
          </template>
          <FormField v-if="f.conexion === 'elemento'" label="Elemento superior" required :error="errores.parent" :span="2" help="Solo se listan los que tienen salidas libres (o sin capacidad definida).">
            <select v-model="f.parent_id" :class="inp('parent')" :aria-invalid="!!errores.parent"><option value="">— Seleccionar —</option>
              <option v-for="p in padres.filter((x) => x.libres !== 0 || x.id === f.parent_id)" :key="p.id" :value="p.id">{{ p.nombre }} ({{ TIPOS_ELEMENTO[p.tipo]?.label }}{{ p.capacidad ? ` · ${p.libres} libres de ${p.capacidad}` : '' }})</option></select>
          </FormField>
        </div>
      </Panel>

      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">4</span> Ubicación en el mapa <span class="text-so-red">*</span></h2>
        <div class="mb-2 flex flex-wrap items-center gap-3 text-sm">
          <button type="button" class="rounded border border-slate-300 px-3 py-1.5 hover:bg-slate-50" @click="miUbicacion">Usar mi ubicación</button>
          <span class="text-slate-600">{{ f.lat != null ? `${f.lat.toFixed(6)}, ${f.lng!.toFixed(6)}` : 'Haz clic en el mapa para colocar el marcador; arrástralo para afinar.' }}</span>
        </div>
        <p v-if="errores.lat" class="mb-2 text-sm text-so-red" role="alert" aria-invalid="true">{{ errores.lat }}</p>
        <div ref="mapaEl" class="z-0 h-80 w-full rounded border border-slate-200" />
      </Panel>
    </form>

    <div class="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.05)] backdrop-blur sm:mx-0 sm:rounded sm:border">
      <button v-if="editando" type="button" class="rounded border border-so-red px-3 py-2 text-sm text-so-red hover:bg-red-50" @click="eliminar">Eliminar</button><span v-else class="text-xs text-slate-500"><span class="text-so-red">*</span> Campo obligatorio</span>
      <div class="flex gap-2">
        <RouterLink to="/infraestructura/topologia" class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">Cancelar</RouterLink>
        <button type="submit" form="form-el" :disabled="guardando" class="rounded bg-so-blue px-5 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60">{{ guardando ? 'Guardando…' : editando ? 'Guardar cambios' : 'Crear elemento' }}</button>
      </div>
    </div>
  </div>
</template>
