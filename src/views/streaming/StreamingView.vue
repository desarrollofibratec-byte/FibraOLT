<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { PlayIcon, StopIcon, TrashIcon, PlusIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import AppModal from '@/components/ui/AppModal.vue'
import FormField from '@/components/ui/FormField.vue'
import { api } from '@/lib/api'

interface Cat { id: string; nombre: string; tipo: string; orden: number }
interface Canal { id: string; nombre: string; url_origen: string; estado: string; activo: boolean; streaming_categorias: { nombre: string } | null }
interface Cont { id: string; titulo: string; tipo: string; anio: number | null; estado_proceso: string; error_proceso: string | null; portada_url: string | null; sinopsis: string | null; categoria_id: string | null; streaming_categorias: { nombre: string } | null }
interface Plan { id: string; nombre: string; descripcion: string | null; canales: string[]; contenido: string[] }
interface Cred { id: string; usuario: string; password: string; max_conexiones: number; activo: boolean; streaming_plan_id: string | null; conexiones_activas: number; contratos: { numero: string; clientes: { nombre_completo: string } | null } | null; streaming_planes: { nombre: string } | null }
interface Contrato { id: string; numero: string }

const TABS = [['canales', 'Canales en vivo'], ['contenido', 'Películas y series'], ['categorias', 'Categorías'], ['planes', 'Planes'], ['credenciales', 'Credenciales']] as const
const tab = ref<(typeof TABS)[number][0]>('canales')
const error = ref(''); const info = ref('')
const inp = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm'
const btn = 'rounded bg-so-blue px-4 py-2 text-sm text-white disabled:opacity-60'
const btn2 = 'rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50'
const cats = ref<Cat[]>([]); const canales = ref<Canal[]>([]); const contenido = ref<Cont[]>([]); const planes = ref<Plan[]>([]); const creds = ref<Cred[]>([]); const contratos = ref<Contrato[]>([])

async function run<T>(f: () => Promise<T>): Promise<T | undefined> {
  try { error.value = ''; return await f() } catch (e) { error.value = (e as Error).message }
}
const cargar = () => run(async () => {
  cats.value = await api<Cat[]>('/streaming/categorias')
  if (tab.value === 'canales') canales.value = await api<Canal[]>('/streaming/canales')
  if (tab.value === 'contenido') contenido.value = await api<Cont[]>('/streaming/contenido')
  if (tab.value === 'planes') { planes.value = await api<Plan[]>('/streaming/planes'); canales.value = await api<Canal[]>('/streaming/canales'); contenido.value = await api<Cont[]>('/streaming/contenido') }
  if (tab.value === 'credenciales') { creds.value = await api<Cred[]>('/streaming/credenciales'); planes.value = await api<Plan[]>('/streaming/planes') }
})
onMounted(cargar); watch(tab, cargar)
const post = (p: string, b?: unknown, m = 'POST') => api(p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })

// ---- Canales
const formCanal = ref<{ nombre: string; url_origen: string; categoria_id: string | null } | null>(null)
const m3u = ref<string | null>(null)
const catsVivo = computed(() => cats.value.filter((c) => c.tipo === 'vivo'))
const TONO: Record<string, 'verde' | 'amarillo' | 'gris'> = { transmitiendo: 'verde', iniciando: 'amarillo', detenido: 'gris' }
const guardarCanal = () => run(async () => { await post('/streaming/canales', formCanal.value); formCanal.value = null; await cargar() })
const importarM3u = () => run(async () => { const r = await post('/streaming/canales/importar-m3u', { m3u: m3u.value }) as { importados: number; omitidos: number; categorias_creadas: number }; info.value = `${r.importados} canales importados, ${r.omitidos} omitidos, ${r.categorias_creadas} categorías nuevas`; m3u.value = null; await cargar() })
const toggleCanal = (c: Canal) => run(async () => { await post(`/streaming/canales/${c.id}/${c.estado === 'detenido' ? 'activar' : 'desactivar'}`); await cargar() })
const borrarCanal = (c: Canal) => { if (confirm(`¿Eliminar «${c.nombre}»?`)) void run(async () => { await post(`/streaming/canales/${c.id}`, undefined, 'DELETE'); await cargar() }) }

// ---- Contenido
const formCont = ref<{ titulo: string; tipo: string; anio: number | null; sinopsis: string | null; portada_url: string | null; categoria_id: string | null; puntuacion: number | null } | null>(null)
const sugerencias = ref<{ titulo: string; sinopsis: string | null; portada_url: string | null; anio: number | null; puntuacion: number | null }[]>([])
const catsCont = computed(() => cats.value.filter((c) => c.tipo === formCont.value?.tipo))
const buscarPortada = () => run(async () => { sugerencias.value = await api(`/streaming/contenido/buscar-portada?tipo=${formCont.value!.tipo}&titulo=${encodeURIComponent(formCont.value!.titulo)}`) })
const usarSugerencia = (s: (typeof sugerencias.value)[number]) => { Object.assign(formCont.value!, { titulo: s.titulo, sinopsis: s.sinopsis, portada_url: s.portada_url, anio: s.anio, puntuacion: s.puntuacion }); sugerencias.value = [] }
const guardarCont = () => run(async () => { await post('/streaming/contenido', formCont.value); formCont.value = null; await cargar() })
const subir = (it: Cont, ev: Event) => {
  const f = (ev.target as HTMLInputElement).files?.[0]; if (!f) return
  const fd = new FormData(); fd.set('archivo', f)
  void run(async () => { await api(`/streaming/contenido/${it.id}/subir`, { method: 'POST', body: fd }); info.value = 'Archivo recibido, transcodificando en segundo plano…'; await cargar() })
}
const borrarCont = (it: Cont) => { if (confirm(`¿Eliminar «${it.titulo}»?`)) void run(async () => { await post(`/streaming/contenido/${it.id}`, undefined, 'DELETE'); await cargar() }) }

// ---- Categorías
const nuevaCat = reactive({ nombre: '', tipo: 'vivo' })
const crearCat = () => run(async () => { await post('/streaming/categorias', nuevaCat); nuevaCat.nombre = ''; await cargar() })
const borrarCat = (c: Cat) => { if (confirm(`¿Eliminar la categoría «${c.nombre}»?`)) void run(async () => { await post(`/streaming/categorias/${c.id}`, undefined, 'DELETE'); await cargar() }) }

// ---- Planes
const nuevoPlan = ref('')
const editPlan = ref<Plan | null>(null)
const crearPlan = () => run(async () => { await post('/streaming/planes', { nombre: nuevoPlan.value }); nuevoPlan.value = ''; await cargar() })
const borrarPlan = (p: Plan) => { if (confirm(`¿Eliminar el plan «${p.nombre}»?`)) void run(async () => { await post(`/streaming/planes/${p.id}`, undefined, 'DELETE'); await cargar() }) }
const guardarAsignacion = () => run(async () => {
  const p = editPlan.value!
  await post(`/streaming/planes/${p.id}/canales`, { ids: p.canales }, 'PUT'); await post(`/streaming/planes/${p.id}/contenido`, { ids: p.contenido }, 'PUT')
  editPlan.value = null; await cargar()
})
const alternar = (lista: string[], id: string) => { const i = lista.indexOf(id); if (i >= 0) lista.splice(i, 1); else lista.push(id) }

// ---- Credenciales
const formCred = ref<{ contrato_id: string; max_conexiones: number; streaming_plan_id: string | null } | null>(null)
const abrirCred = () => run(async () => {
  const cl = await api<{ id: string; nombre_completo: string; contratos: { id: string; numero: string }[] }[]>('/clientes')
  contratos.value = cl.flatMap((c) => (c.contratos ?? []).map((k) => ({ id: k.id, numero: `${k.numero} — ${c.nombre_completo}` })))
  formCred.value = { contrato_id: '', max_conexiones: 1, streaming_plan_id: null }
})
const guardarCred = () => run(async () => { await post('/streaming/credenciales', formCred.value); formCred.value = null; await cargar() })
const cambiarCred = (c: Cred, cambios: Record<string, unknown>) => run(async () => { await post(`/streaming/credenciales/${c.id}`, cambios, 'PATCH'); await cargar() })
const borrarCred = (c: Cred) => { if (confirm(`¿Eliminar la credencial «${c.usuario}»?`)) void run(async () => { await post(`/streaming/credenciales/${c.id}`, undefined, 'DELETE'); await cargar() }) }
const urlServidor = window.location.origin
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap gap-1 border-b border-slate-300">
      <button v-for="[k, l] in TABS" :key="k" :class="['px-4 py-2 text-sm', tab === k ? 'border-b-2 border-so-blue font-semibold text-so-blue' : 'text-slate-600 hover:text-slate-900']" @click="tab = k">{{ l }}</button>
    </div>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-if="info" class="rounded border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-800">{{ info }}</p>

    <Panel v-if="tab === 'canales'" titulo="Canales en vivo">
      <template #acciones><button :class="btn2" @click="m3u = ''">Importar M3U</button><button :class="btn" @click="formCanal = { nombre: '', url_origen: '', categoria_id: null }"><PlusIcon class="mr-1 inline size-4" />Nuevo canal</button></template>
      <table class="w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Canal</th><th>Categoría</th><th>Origen</th><th>Estado</th><th /></tr></thead>
        <tbody>
          <tr v-for="c in canales" :key="c.id" class="border-b border-slate-100">
            <td class="py-2 font-medium">{{ c.nombre }}</td><td>{{ c.streaming_categorias?.nombre ?? '—' }}</td><td class="max-w-xs truncate font-mono text-xs">{{ c.url_origen }}</td>
            <td><Badge :tono="TONO[c.estado] ?? 'gris'">{{ c.estado }}</Badge></td>
            <td class="whitespace-nowrap text-right"><button class="mr-2 text-slate-600 hover:text-so-blue" :title="c.estado === 'detenido' ? 'Activar' : 'Detener'" @click="toggleCanal(c)"><component :is="c.estado === 'detenido' ? PlayIcon : StopIcon" class="inline size-4" /></button><button class="text-so-red" title="Eliminar" @click="borrarCanal(c)"><TrashIcon class="inline size-4" /></button></td>
          </tr>
          <tr v-if="!canales.length"><td colspan="5" class="py-6 text-center text-slate-500">Sin canales. Crea uno o importa una lista M3U.</td></tr>
        </tbody></table>
    </Panel>

    <Panel v-if="tab === 'contenido'" titulo="Películas y series">
      <template #acciones><button :class="btn" @click="formCont = { titulo: '', tipo: 'pelicula', anio: null, sinopsis: null, portada_url: null, categoria_id: null, puntuacion: null }"><PlusIcon class="mr-1 inline size-4" />Nuevo título</button></template>
      <table class="w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Título</th><th>Tipo</th><th>Categoría</th><th>Video</th><th /></tr></thead>
        <tbody>
          <tr v-for="it in contenido" :key="it.id" class="border-b border-slate-100">
            <td class="py-2"><span class="flex items-center gap-2"><img v-if="it.portada_url" :src="it.portada_url" class="h-10 rounded" alt="" /><b>{{ it.titulo }}</b><small class="text-slate-500">{{ it.anio ?? '' }}</small></span></td>
            <td>{{ it.tipo }}</td><td>{{ it.streaming_categorias?.nombre ?? '—' }}</td>
            <td><Badge :tono="it.estado_proceso === 'listo' ? 'verde' : it.estado_proceso === 'error' ? 'rojo' : it.estado_proceso === 'procesando' ? 'amarillo' : 'gris'">{{ it.estado_proceso }}</Badge><small v-if="it.error_proceso" class="block max-w-xs text-so-red">{{ it.error_proceso }}</small></td>
            <td class="whitespace-nowrap text-right"><label v-if="it.tipo === 'pelicula'" class="mr-2 cursor-pointer text-xs text-so-blue hover:underline">Subir video<input type="file" accept="video/*" class="hidden" @change="subir(it, $event)" /></label><button class="text-so-red" @click="borrarCont(it)"><TrashIcon class="inline size-4" /></button></td>
          </tr>
          <tr v-if="!contenido.length"><td colspan="5" class="py-6 text-center text-slate-500">Sin contenido.</td></tr>
        </tbody></table>
      <p class="mt-2 text-xs text-slate-500">Los episodios de una serie se cargan por API (<code>/api/streaming/contenido/:serieId/episodios</code>).</p>
    </Panel>

    <Panel v-if="tab === 'categorias'" titulo="Categorías (listas de reproducción)">
      <form class="mb-3 flex flex-wrap gap-2" @submit.prevent="crearCat"><input v-model="nuevaCat.nombre" :class="inp + ' max-w-xs'" placeholder="Nombre" required /><select v-model="nuevaCat.tipo" :class="inp + ' max-w-[10rem]'"><option value="vivo">En vivo</option><option value="pelicula">Películas</option><option value="serie">Series</option></select><button :class="btn + ' mt-1'">Agregar</button></form>
      <ul class="divide-y divide-slate-100 text-sm"><li v-for="c in cats" :key="c.id" class="flex items-center justify-between py-1.5"><span>{{ c.nombre }} <Badge tono="gris">{{ c.tipo }}</Badge></span><button class="text-so-red" @click="borrarCat(c)"><TrashIcon class="size-4" /></button></li><li v-if="!cats.length" class="py-4 text-center text-slate-500">Sin categorías.</li></ul>
    </Panel>

    <Panel v-if="tab === 'planes'" titulo="Planes de streaming">
      <form class="mb-3 flex gap-2" @submit.prevent="crearPlan"><input v-model="nuevoPlan" :class="inp + ' max-w-xs'" placeholder="Nombre del plan" required /><button :class="btn + ' mt-1'">Crear plan</button></form>
      <ul class="divide-y divide-slate-100 text-sm"><li v-for="p in planes" :key="p.id" class="flex items-center justify-between py-2"><span><b>{{ p.nombre }}</b> <small class="text-slate-500">{{ p.canales.length }} canales · {{ p.contenido.length }} títulos</small></span><span><button class="mr-3 text-so-blue hover:underline" @click="editPlan = JSON.parse(JSON.stringify(p))">Asignar</button><button class="text-so-red" @click="borrarPlan(p)"><TrashIcon class="inline size-4" /></button></span></li><li v-if="!planes.length" class="py-4 text-center text-slate-500">Sin planes. Una credencial sin plan ve todo el catálogo.</li></ul>
    </Panel>

    <Panel v-if="tab === 'credenciales'" titulo="Credenciales Xtream Codes">
      <template #acciones><button :class="btn" @click="abrirCred"><PlusIcon class="mr-1 inline size-4" />Nueva credencial</button></template>
      <p class="mb-3 text-xs text-slate-500">En la app IPTV (IPTV Smarters, TiviMate…) elige «Xtream Codes» con la URL <b class="font-mono">{{ urlServidor }}</b> y el usuario/clave de cada contrato.</p>
      <table class="w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Contrato</th><th>Usuario</th><th>Clave</th><th>Plan</th><th>Conexiones</th><th>Activa</th><th /></tr></thead>
        <tbody>
          <tr v-for="c in creds" :key="c.id" class="border-b border-slate-100">
            <td class="py-2">{{ c.contratos?.numero }}<small class="block text-slate-500">{{ c.contratos?.clientes?.nombre_completo }}</small></td>
            <td class="font-mono text-xs">{{ c.usuario }}</td><td class="font-mono text-xs">{{ c.password }}</td>
            <td><select :value="c.streaming_plan_id ?? ''" class="rounded border border-slate-300 px-1 py-0.5 text-xs" @change="cambiarCred(c, { streaming_plan_id: ($event.target as HTMLSelectElement).value || null })"><option value="">Catálogo completo</option><option v-for="p in planes" :key="p.id" :value="p.id">{{ p.nombre }}</option></select></td>
            <td>{{ c.conexiones_activas }} / <select :value="c.max_conexiones" class="rounded border border-slate-300 px-1 py-0.5 text-xs" @change="cambiarCred(c, { max_conexiones: Number(($event.target as HTMLSelectElement).value) })"><option v-for="n in 5" :key="n" :value="n">{{ n }}</option></select></td>
            <td><input type="checkbox" :checked="c.activo" @change="cambiarCred(c, { activo: ($event.target as HTMLInputElement).checked })" /></td>
            <td class="whitespace-nowrap text-right"><button class="mr-2 text-xs text-slate-500 hover:text-so-blue" @click="cambiarCred(c, { regenerar_password: true })">Nueva clave</button><button class="text-so-red" @click="borrarCred(c)"><TrashIcon class="inline size-4" /></button></td>
          </tr>
          <tr v-if="!creds.length"><td colspan="7" class="py-6 text-center text-slate-500">Sin credenciales.</td></tr>
        </tbody></table>
    </Panel>

    <AppModal v-if="formCanal" titulo="Nuevo canal" @close="formCanal = null">
      <form class="grid gap-3" @submit.prevent="guardarCanal">
        <FormField label="Nombre" required><input v-model="formCanal.nombre" :class="inp" required /></FormField>
        <FormField label="URL de origen" required help="La fuente real (HLS, TS, RTMP…) que se reempaqueta."><input v-model="formCanal.url_origen" :class="inp" required /></FormField>
        <FormField label="Categoría"><select v-model="formCanal.categoria_id" :class="inp"><option :value="null">—</option><option v-for="c in catsVivo" :key="c.id" :value="c.id">{{ c.nombre }}</option></select></FormField>
        <div class="flex justify-end gap-2"><button type="button" :class="btn2" @click="formCanal = null">Cancelar</button><button :class="btn">Guardar</button></div>
      </form>
    </AppModal>
    <AppModal v-if="m3u !== null" titulo="Importar lista M3U" ancho="max-w-2xl" @close="m3u = null">
      <textarea v-model="m3u" rows="12" :class="inp + ' font-mono text-xs'" placeholder="#EXTM3U&#10;#EXTINF:-1 group-title=&quot;Noticias&quot;,Canal 1&#10;http://…" />
      <p class="mt-1 text-xs text-slate-500">Se crean las categorías del campo group-title y se omiten las URL ya cargadas.</p>
      <div class="mt-3 flex justify-end gap-2"><button :class="btn2" @click="m3u = null">Cancelar</button><button :class="btn" :disabled="!m3u?.trim()" @click="importarM3u">Importar</button></div>
    </AppModal>
    <AppModal v-if="formCont" titulo="Nuevo título" ancho="max-w-2xl" @close="formCont = null">
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="guardarCont">
        <FormField label="Título" required><div class="flex gap-2"><input v-model="formCont.titulo" :class="inp" required /><button type="button" :class="btn2 + ' mt-1'" @click="buscarPortada">TMDB</button></div></FormField>
        <FormField label="Tipo"><select v-model="formCont.tipo" :class="inp" @change="formCont!.categoria_id = null"><option value="pelicula">Película</option><option value="serie">Serie</option></select></FormField>
        <ul v-if="sugerencias.length" class="max-h-40 divide-y overflow-y-auto rounded border text-sm sm:col-span-2"><li v-for="s in sugerencias" :key="s.titulo + s.anio" class="flex cursor-pointer items-center gap-2 p-1.5 hover:bg-slate-50" @click="usarSugerencia(s)"><img v-if="s.portada_url" :src="s.portada_url" class="h-10 rounded" alt="" />{{ s.titulo }} <small class="text-slate-500">{{ s.anio }}</small></li></ul>
        <FormField label="Categoría"><select v-model="formCont.categoria_id" :class="inp"><option :value="null">—</option><option v-for="c in catsCont" :key="c.id" :value="c.id">{{ c.nombre }}</option></select></FormField>
        <FormField label="Año"><input v-model.number="formCont.anio" type="number" :class="inp" /></FormField>
        <FormField label="Sinopsis" :span="2"><textarea v-model="formCont.sinopsis" rows="3" :class="inp" /></FormField>
        <div class="flex justify-end gap-2 sm:col-span-2"><button type="button" :class="btn2" @click="formCont = null">Cancelar</button><button :class="btn">Guardar</button></div>
      </form>
    </AppModal>
    <AppModal v-if="editPlan" :titulo="`Plan «${editPlan.nombre}»`" ancho="max-w-3xl" @close="editPlan = null">
      <div class="grid gap-4 md:grid-cols-2">
        <div><h4 class="mb-1 text-sm font-semibold">Canales</h4><ul class="max-h-64 overflow-y-auto text-sm"><li v-for="c in canales" :key="c.id"><label class="flex items-center gap-2 py-0.5"><input type="checkbox" :checked="editPlan.canales.includes(c.id)" @change="alternar(editPlan!.canales, c.id)" />{{ c.nombre }}</label></li></ul></div>
        <div><h4 class="mb-1 text-sm font-semibold">Películas y series</h4><ul class="max-h-64 overflow-y-auto text-sm"><li v-for="c in contenido" :key="c.id"><label class="flex items-center gap-2 py-0.5"><input type="checkbox" :checked="editPlan.contenido.includes(c.id)" @change="alternar(editPlan!.contenido, c.id)" />{{ c.titulo }}</label></li></ul></div>
      </div>
      <div class="mt-3 flex justify-end gap-2"><button :class="btn2" @click="editPlan = null">Cancelar</button><button :class="btn" @click="guardarAsignacion">Guardar</button></div>
    </AppModal>
    <AppModal v-if="formCred" titulo="Nueva credencial" @close="formCred = null">
      <form class="grid gap-3" @submit.prevent="guardarCred">
        <FormField label="Contrato" required><select v-model="formCred.contrato_id" :class="inp" required><option value="">— Seleccionar —</option><option v-for="k in contratos" :key="k.id" :value="k.id">{{ k.numero }}</option></select></FormField>
        <FormField label="Conexiones simultáneas"><select v-model.number="formCred.max_conexiones" :class="inp"><option v-for="n in 5" :key="n" :value="n">{{ n }}</option></select></FormField>
        <FormField label="Plan"><select v-model="formCred.streaming_plan_id" :class="inp"><option :value="null">Catálogo completo</option><option v-for="p in planes" :key="p.id" :value="p.id">{{ p.nombre }}</option></select></FormField>
        <div class="flex justify-end gap-2"><button type="button" :class="btn2" @click="formCred = null">Cancelar</button><button :class="btn">Crear</button></div>
      </form>
    </AppModal>
  </div>
</template>
