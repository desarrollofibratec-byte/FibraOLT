<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import Panel from '@/components/ui/Panel.vue'
import InfraTabs from '@/components/infra/InfraTabs.vue'
import { api } from '@/lib/api'

interface Sitio { id: string; nombre: string; tipo: string; direccion: string | null; notas: string | null; lat: number | null; lng: number | null; olts: number; elementos: number }
interface Ruta { id: string; nombre: string; tipo: string; hilos: number | null; longitud_m: number | null; notas: string | null; puntos: [number, number][]; desde_sitio_id: string | null; desde_olt_id: string | null; desde_elemento_id: string | null; hasta_sitio_id: string | null; hasta_elemento_id: string | null }
const TIPOS_SITIO: Record<string, string> = { central: 'Central', pop: 'PoP', nodo: 'Nodo', cabina: 'Cabina' }
const sitios = ref<Sitio[]>([]); const rutas = ref<Ruta[]>([])
const olts = ref<{ id: string; nombre: string }[]>([]); const elementos = ref<{ id: string; nombre: string }[]>([])
const error = ref('')
const HDR = { 'Content-Type': 'application/json' }

async function cargar() {
  try {
    [sitios.value, rutas.value, olts.value, elementos.value] = await Promise.all([api<Sitio[]>('/infra/sitios'), api<Ruta[]>('/infra/rutas'), api<{ id: string; nombre: string }[]>('/infra/olts'), api<{ id: string; nombre: string }[]>('/infra/elementos')])
    error.value = ''
  } catch (e) { error.value = (e as Error).message }
}
onMounted(cargar)

// ----- Sitios -----
const fs = reactive({ id: '', nombre: '', tipo: 'pop', direccion: '', lat: '' as number | '', lng: '' as number | '' })
const limpiarS = () => Object.assign(fs, { id: '', nombre: '', tipo: 'pop', direccion: '', lat: '', lng: '' })
function editarS(s: Sitio) { Object.assign(fs, { id: s.id, nombre: s.nombre, tipo: s.tipo, direccion: s.direccion ?? '', lat: s.lat ?? '', lng: s.lng ?? '' }) }
async function guardarS() {
  try {
    const b = { nombre: fs.nombre, tipo: fs.tipo, direccion: fs.direccion || null, lat: fs.lat === '' ? null : fs.lat, lng: fs.lng === '' ? null : fs.lng }
    await api(fs.id ? `/infra/sitios/${fs.id}` : '/infra/sitios', { method: fs.id ? 'PATCH' : 'POST', headers: HDR, body: JSON.stringify(b) })
    limpiarS(); await cargar()
  } catch (e) { error.value = (e as Error).message }
}
async function borrarS(s: Sitio) { if (!confirm(`¿Eliminar el sitio "${s.nombre}"?`)) return; try { await api(`/infra/sitios/${s.id}`, { method: 'DELETE' }); await cargar() } catch (e) { error.value = (e as Error).message } }

// ----- Rutas -----
// Origen/destino se eligen como "tipo:id"
const fr = reactive({ id: '', nombre: '', tipo: 'troncal', hilos: '' as number | '', longitud_m: '' as number | '', desde: '', hasta: '', puntos: '' })
const limpiarR = () => Object.assign(fr, { id: '', nombre: '', tipo: 'troncal', hilos: '', longitud_m: '', desde: '', hasta: '', puntos: '' })
const par = (v: string) => { const [t, ...r] = v.split(':'); return { t, id: r.join(':') } }
function editarR(r: Ruta) {
  Object.assign(fr, { id: r.id, nombre: r.nombre, tipo: r.tipo, hilos: r.hilos ?? '', longitud_m: r.longitud_m ?? '',
    desde: r.desde_sitio_id ? `sitio:${r.desde_sitio_id}` : r.desde_olt_id ? `olt:${r.desde_olt_id}` : `elemento:${r.desde_elemento_id}`,
    hasta: r.hasta_sitio_id ? `sitio:${r.hasta_sitio_id}` : `elemento:${r.hasta_elemento_id}`, puntos: r.puntos.map((p) => p.join(', ')).join('\n') })
}
function leerPuntos(): [number, number][] {
  return fr.puntos.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [a, b] = l.split(/[,;\s]+/).map(Number); if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`Punto inválido: "${l}" (usa "lat, lng")`); return [a!, b!] as [number, number] })
}
async function guardarR() {
  try {
    const d = par(fr.desde), h = par(fr.hasta)
    if (!d.id || !h.id) throw new Error('Elige el origen y el destino')
    const b = { nombre: fr.nombre, tipo: fr.tipo, hilos: fr.hilos === '' ? null : fr.hilos, longitud_m: fr.longitud_m === '' ? null : fr.longitud_m, puntos: leerPuntos(),
      desde_sitio_id: d.t === 'sitio' ? d.id : null, desde_olt_id: d.t === 'olt' ? d.id : null, desde_elemento_id: d.t === 'elemento' ? d.id : null,
      hasta_sitio_id: h.t === 'sitio' ? h.id : null, hasta_elemento_id: h.t === 'elemento' ? h.id : null }
    await api(fr.id ? `/infra/rutas/${fr.id}` : '/infra/rutas', { method: fr.id ? 'PATCH' : 'POST', headers: HDR, body: JSON.stringify(b) })
    limpiarR(); await cargar(); error.value = ''
  } catch (e) { error.value = (e as Error).message }
}
async function borrarR(r: Ruta) { if (!confirm(`¿Eliminar la ruta "${r.nombre}"?`)) return; try { await api(`/infra/rutas/${r.id}`, { method: 'DELETE' }); await cargar() } catch (e) { error.value = (e as Error).message } }
const nombre = (tipo: string, id: string | null) => !id ? '' : tipo === 'sitio' ? sitios.value.find((x) => x.id === id)?.nombre : tipo === 'olt' ? olts.value.find((x) => x.id === id)?.nombre : elementos.value.find((x) => x.id === id)?.nombre
const extremo = (r: Ruta, lado: 'desde' | 'hasta') => { const k = (t: string) => (r as unknown as Record<string, string | null>)[`${lado}_${t}_id`]; return nombre('sitio', k('sitio')) || nombre('olt', k('olt')) || nombre('elemento', k('elemento')) || '—' }
const opciones = computed(() => ({ sitios: sitios.value, olts: olts.value, elementos: elementos.value }))
const inp = 'mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
</script>

<template>
  <div class="space-y-4">
    <header><h1 class="text-2xl font-light text-slate-800">Infraestructura <small class="text-base text-slate-500">sitios y rutas de fibra</small></h1></header>
    <InfraTabs />
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <Panel titulo="Sitios / PoPs / Centrales">
      <form class="mb-4 grid gap-3 md:grid-cols-6" @submit.prevent="guardarS">
        <label class="text-xs text-slate-500 md:col-span-2">Nombre<input v-model="fs.nombre" required :class="inp" /></label>
        <label class="text-xs text-slate-500">Tipo<select v-model="fs.tipo" :class="inp"><option v-for="(l, k) in TIPOS_SITIO" :key="k" :value="k">{{ l }}</option></select></label>
        <label class="text-xs text-slate-500">Latitud<input v-model.number="fs.lat" type="number" step="any" :class="inp" /></label>
        <label class="text-xs text-slate-500">Longitud<input v-model.number="fs.lng" type="number" step="any" :class="inp" /></label>
        <div class="flex items-end gap-2"><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">{{ fs.id ? 'Guardar' : 'Agregar' }}</button><button v-if="fs.id" type="button" class="rounded border border-slate-300 px-3 py-2 text-sm" @click="limpiarS">Cancelar</button></div>
        <label class="text-xs text-slate-500 md:col-span-6">Dirección<input v-model="fs.direccion" :class="inp" /></label>
      </form>
      <table class="w-full text-sm"><thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-1.5">Nombre</th><th>Tipo</th><th>OLT</th><th>Elementos</th><th>Coordenadas</th><th /></tr></thead><tbody>
        <tr v-for="s in sitios" :key="s.id" class="border-b border-slate-100"><td class="py-1.5 font-medium">{{ s.nombre }}<small v-if="s.direccion" class="block font-normal text-slate-500">{{ s.direccion }}</small></td><td>{{ TIPOS_SITIO[s.tipo] }}</td><td>{{ s.olts }}</td><td>{{ s.elementos }}</td><td class="text-xs">{{ s.lat != null ? `${s.lat}, ${s.lng}` : '—' }}</td>
          <td class="whitespace-nowrap text-right"><button class="mr-1 rounded border border-slate-300 px-2 py-1 text-xs" @click="editarS(s)">Editar</button><button class="rounded border border-so-red px-2 py-1 text-xs text-so-red" @click="borrarS(s)">Eliminar</button></td></tr>
        <tr v-if="!sitios.length"><td colspan="6" class="py-4 text-center text-slate-500">Sin sitios. Crea la central o PoP donde están tus OLT.</td></tr>
      </tbody></table>
    </Panel>

    <Panel titulo="Rutas de fibra (troncal, distribución, acometida)">
      <form class="mb-4 grid gap-3 md:grid-cols-6" @submit.prevent="guardarR">
        <label class="text-xs text-slate-500 md:col-span-2">Nombre<input v-model="fr.nombre" required :class="inp" /></label>
        <label class="text-xs text-slate-500">Tipo<select v-model="fr.tipo" :class="inp"><option value="troncal">Troncal</option><option value="distribucion">Distribución</option><option value="acometida">Acometida</option></select></label>
        <label class="text-xs text-slate-500">Hilos<input v-model.number="fr.hilos" type="number" min="1" :class="inp" /></label>
        <label class="text-xs text-slate-500">Longitud (m)<input v-model.number="fr.longitud_m" type="number" min="0" :class="inp" /></label>
        <span />
        <label class="text-xs text-slate-500 md:col-span-3">Origen<select v-model="fr.desde" required :class="inp"><option value="">— Seleccionar —</option>
          <optgroup label="Sitios"><option v-for="x in opciones.sitios" :key="x.id" :value="`sitio:${x.id}`">{{ x.nombre }}</option></optgroup><optgroup label="OLT"><option v-for="x in opciones.olts" :key="x.id" :value="`olt:${x.id}`">{{ x.nombre }}</option></optgroup><optgroup label="Elementos"><option v-for="x in opciones.elementos" :key="x.id" :value="`elemento:${x.id}`">{{ x.nombre }}</option></optgroup></select></label>
        <label class="text-xs text-slate-500 md:col-span-3">Destino<select v-model="fr.hasta" required :class="inp"><option value="">— Seleccionar —</option>
          <optgroup label="Sitios"><option v-for="x in opciones.sitios" :key="x.id" :value="`sitio:${x.id}`">{{ x.nombre }}</option></optgroup><optgroup label="Elementos"><option v-for="x in opciones.elementos" :key="x.id" :value="`elemento:${x.id}`">{{ x.nombre }}</option></optgroup></select></label>
        <label class="text-xs text-slate-500 md:col-span-6">Trazado intermedio <span class="text-slate-400">(opcional; un punto «lat, lng» por línea. Sin puntos, se dibuja recta entre extremos)</span><textarea v-model="fr.puntos" rows="3" :class="inp" class="font-mono" /></label>
        <div class="flex gap-2"><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">{{ fr.id ? 'Guardar' : 'Agregar ruta' }}</button><button v-if="fr.id" type="button" class="rounded border border-slate-300 px-3 py-2 text-sm" @click="limpiarR">Cancelar</button></div>
      </form>
      <table class="w-full text-sm"><thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-1.5">Ruta</th><th>Tipo</th><th>Origen → Destino</th><th>Hilos</th><th>Longitud</th><th /></tr></thead><tbody>
        <tr v-for="r in rutas" :key="r.id" class="border-b border-slate-100"><td class="py-1.5 font-medium">{{ r.nombre }}</td><td class="capitalize">{{ r.tipo }}</td><td>{{ extremo(r, 'desde') }} → {{ extremo(r, 'hasta') }}</td><td>{{ r.hilos ?? '—' }}</td><td>{{ r.longitud_m != null ? `${r.longitud_m} m` : '—' }}</td>
          <td class="whitespace-nowrap text-right"><button class="mr-1 rounded border border-slate-300 px-2 py-1 text-xs" @click="editarR(r)">Editar</button><button class="rounded border border-so-red px-2 py-1 text-xs text-so-red" @click="borrarR(r)">Eliminar</button></td></tr>
        <tr v-if="!rutas.length"><td colspan="6" class="py-4 text-center text-slate-500">Sin rutas. Se dibujan en el mapa de Infraestructura.</td></tr>
      </tbody></table>
    </Panel>
  </div>
</template>
