<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { ArrowPathIcon, PowerIcon, ArrowUpTrayIcon, ExclamationTriangleIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import AppModal from '@/components/ui/AppModal.vue'
import AnchoBandaChart from '@/components/olt/AnchoBandaChart.vue'
import { api } from '@/lib/api'
import { ESTADOS, duracion, haceCuanto, type Fault, type Tarea, type Tr069Detalle } from '@/lib/tr069'

const route = useRoute()
const router = useRouter()
const id = route.params.id as string

const d = ref<Tr069Detalle | null>(null)
const error = ref('')
const aviso = ref('')
const cargando = ref(true)
const pestana = ref<'info' | 'wan' | 'wifi' | 'faults'>('info')
const PESTANAS = [['info', 'Información'], ['wan', 'WAN'], ['wifi', 'WiFi / LAN'], ['faults', 'Faults']] as const

const json = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const det = computed(() => d.value?.detalle ?? null)
const est = computed(() => ESTADOS[d.value?.estado ?? 'sin_datos'])

async function cargar() {
  try { d.value = await api<Tr069Detalle>(`/tr069-devices/${id}`); error.value = '' }
  catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}

// ---- Tareas: si el CPE no está conectado quedan en cola; se hace polling cada 15 s hasta confirmarlas ----
const enCola = ref<{ taskId: string; texto: string } | null>(null)
let pollTarea: ReturnType<typeof setInterval> | undefined
function detenerPoll() { if (pollTarea) clearInterval(pollTarea); pollTarea = undefined }
async function revisarCola() {
  if (!enCola.value) return detenerPoll()
  try {
    const pendientes = await api<{ _id: string }[]>(`/tr069-devices/${id}/pendientes`)
    if (!pendientes.some((t) => t._id === enCola.value!.taskId)) {
      aviso.value = `${enCola.value.texto}: el equipo ya aplicó el cambio`; enCola.value = null; detenerPoll(); await cargar()
    }
  } catch { /* se reintenta en el próximo ciclo */ }
}
function resultado(t: Tarea, texto: string) {
  error.value = ''
  if (t.aplicada) { aviso.value = `${texto}: aplicado en el equipo`; void cargar(); return }
  if (t.taskId) {
    enCola.value = { taskId: t.taskId, texto }; aviso.value = ''
    detenerPoll(); pollTarea = setInterval(revisarCola, 15_000)
  } else aviso.value = `${texto}: enviado`
}
const ocupado = ref('')
async function accion(nombre: string, ruta: string, body: unknown, texto: string) {
  ocupado.value = nombre; error.value = ''; aviso.value = ''
  try { resultado(await api<Tarea>(`/tr069-devices/${id}/${ruta}`, json(body)), texto) } catch (e) { error.value = (e as Error).message } finally { ocupado.value = '' }
}
const actualizar = () => accion('refresh', 'refresh', {}, 'Actualización de parámetros')
const reiniciar = () => { if (confirm('¿Reiniciar el equipo? El cliente perderá el servicio unos minutos.')) void accion('reboot', 'reboot', {}, 'Reinicio') }

// ---- WiFi ----
const wifi = ref({ radio: '', ssid: '', password: '' })
const verClave = ref(false)
async function aplicarWifi() {
  await accion('wifi', 'wifi', { radio: wifi.value.radio || undefined, ssid: wifi.value.ssid || undefined, password: wifi.value.password || undefined }, 'Cambio de WiFi')
  if (!error.value) wifi.value.password = ''
}

// ---- Firmware ----
const fw = ref(false)
const firmwares = ref<{ nombre: string; version: string | null; product_class: string | null }[]>([])
const fwSel = ref('')
async function abrirFw() {
  fw.value = true; fwSel.value = ''
  try { firmwares.value = await api('/genieacs/firmwares') } catch (e) { error.value = (e as Error).message; fw.value = false }
}
async function aplicarFw() {
  fw.value = false
  await accion('fw', 'firmware', { archivo: fwSel.value }, 'Actualización de firmware')
}

// ---- Faults ----
const faults = ref<Fault[] | null>(null)
async function cargarFaults() {
  try { faults.value = await api<Fault[]>(`/tr069-devices/${id}/faults`) } catch (e) { error.value = (e as Error).message }
}
watch(pestana, (p) => { if (p === 'faults' && !faults.value) void cargarFaults() })

// ---- Ancho de banda (se refresca solo cada 60 s) ----
const RANGOS = [{ value: '30m', label: '30 min' }, { value: '1h', label: '1 h' }, { value: '1d', label: '1 día' }, { value: '1w', label: '1 sem' }]
const rango = ref('1h')
const serie = ref<{ t: string; in_mbps: number; out_mbps: number }[]>([])
async function cargarSerie() {
  try { serie.value = await api(`/tr069-devices/${id}/bandwidth-history?rango=${rango.value}`) } catch { /* el gráfico queda como estaba */ }
}
watch(rango, cargarSerie)
let pollSerie: ReturnType<typeof setInterval> | undefined

// ---- Notas ----
const notas = ref('')
const guardandoNotas = ref(false)
watch(d, (v) => { if (v && notas.value === '') notas.value = v.notes ?? '' }, { once: true })
async function guardarNotas() {
  guardandoNotas.value = true
  try { await api(`/tr069-devices/${id}`, json({ notes: notas.value }, 'PATCH')); aviso.value = 'Notas guardadas' } catch (e) { error.value = (e as Error).message } finally { guardandoNotas.value = false }
}

onMounted(() => { void cargar(); void cargarSerie(); pollSerie = setInterval(cargarSerie, 60_000) })
onBeforeUnmount(() => { detenerPoll(); if (pollSerie) clearInterval(pollSerie) })

const fila = (k: string, v: string | number | null | undefined) => ({ k, v: v ?? '—' })
const infoFilas = computed(() => det.value ? [
  fila('Fabricante', det.value.fabricante), fila('Modelo', det.value.modelo), fila('Serial', det.value.serial), fila('Firmware', det.value.firmware), fila('Hardware', det.value.hardware),
  fila('Uptime', duracion(det.value.uptime)), fila('ID en GenieACS', d.value?.genieacs_id), fila('Último inform', det.value.ultimoInform ? `${new Date(det.value.ultimoInform).toLocaleString('es-MX')} (${haceCuanto(det.value.ultimoInform)})` : null),
  fila('Intervalo de inform', det.value.informInterval ? `${det.value.informInterval} s` : null), fila('Modelo de datos', det.value.modeloDatos),
] : [])
const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="flex items-center gap-3 text-2xl font-light text-slate-800">{{ det?.modelo ?? d?.product_class ?? 'Dispositivo TR-069' }} <Badge v-if="d" :tono="est.tono">{{ est.texto }}</Badge></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/tr069" class="text-so-blue">TR-069</RouterLink> / <span class="font-mono">{{ d?.serial }}</span>
          <template v-if="d?.contrato"> · <RouterLink v-if="d.contrato.clientes" :to="`/clientes/${d.contrato.clientes.id}`" class="text-so-blue">{{ d.contrato.clientes.nombre_completo }}</RouterLink> ({{ d.contrato.numero }})</template></p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button :disabled="!!ocupado" class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-60" @click="actualizar"><ArrowPathIcon :class="['size-4', ocupado === 'refresh' && 'animate-spin']" /> Actualizar parámetros</button>
        <button :disabled="!!ocupado" class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-60" @click="abrirFw"><ArrowUpTrayIcon class="size-4" /> Firmware</button>
        <button :disabled="!!ocupado" class="flex items-center gap-1 rounded bg-so-red px-3 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60" @click="reiniciar"><PowerIcon class="size-4" /> Reiniciar</button>
      </div>
    </header>

    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="aviso" class="flex justify-between rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700"><span>{{ aviso }}</span><button aria-label="Cerrar" @click="aviso = ''">✕</button></p>
    <p v-if="enCola" class="rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">{{ enCola.texto }}: en cola. El equipo no es alcanzable ahora; se aplicará en su próximo inform (se revisa cada 15 s).</p>
    <p v-if="d && !d.en_vivo" class="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800"><ExclamationTriangleIcon class="mt-0.5 size-5 shrink-0" /> {{ d.aviso ?? 'GenieACS no responde' }}. Se muestran solo los datos guardados.</p>
    <p v-if="cargando" class="text-slate-500">Cargando…</p>
    <p v-if="!cargando && !d && !error" class="text-slate-500">Dispositivo no encontrado. <button class="text-so-blue" @click="router.push('/tr069')">Volver</button></p>

    <template v-if="d">
      <nav class="flex gap-1 border-b border-slate-200" role="tablist">
        <button v-for="[k, t] in PESTANAS" :key="k" role="tab" :aria-selected="pestana === k" :class="['-mb-px border-b-2 px-4 py-2 text-sm', pestana === k ? 'border-so-blue font-medium text-so-blue' : 'border-transparent text-slate-500 hover:text-slate-700']" @click="pestana = k">{{ t }}</button>
      </nav>

      <Panel v-if="pestana === 'info'">
        <dl v-if="det" class="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div v-for="f in infoFilas" :key="f.k"><dt class="text-xs text-slate-500">{{ f.k }}</dt><dd class="break-all">{{ f.v }}</dd></div>
        </dl>
        <p v-else class="text-sm text-slate-500">Sin datos en vivo.</p>
        <div class="mt-4 border-t border-slate-100 pt-3">
          <label class="block text-xs text-slate-500">Notas internas<textarea v-model="notas" rows="2" :class="input" /></label>
          <button :disabled="guardandoNotas" class="mt-2 rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" @click="guardarNotas">{{ guardandoNotas ? 'Guardando…' : 'Guardar notas' }}</button>
        </div>
      </Panel>

      <Panel v-else-if="pestana === 'wan'">
        <dl v-if="det?.wan" class="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt class="text-xs text-slate-500">Tipo</dt><dd><Badge tono="azul">{{ det.wan.tipo === 'PPPoE' ? 'PPPoE' : 'IP / DHCP' }}</Badge></dd></div>
          <div><dt class="text-xs text-slate-500">Estado</dt><dd>{{ det.wan.estado ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">IP</dt><dd>{{ det.wan.ip ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Gateway</dt><dd>{{ det.wan.gateway ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">DNS</dt><dd>{{ det.wan.dns ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">MAC</dt><dd class="font-mono text-xs">{{ det.wan.mac ?? '—' }}</dd></div>
          <div v-if="det.wan.tipo === 'PPPoE'"><dt class="text-xs text-slate-500">Usuario PPPoE</dt><dd>{{ det.wan.usuario ?? '—' }}</dd></div>
        </dl>
        <p v-else class="text-sm text-slate-500">El equipo aún no reporta su WAN. Pulsa «Actualizar parámetros».</p>
      </Panel>

      <div v-else-if="pestana === 'wifi'" class="grid gap-4 lg:grid-cols-2">
        <Panel titulo="Radios">
          <ul v-if="det?.radios.length" class="divide-y divide-slate-100 text-sm">
            <li v-for="r in det.radios" :key="r.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><b>{{ r.ssid ?? '(sin SSID)' }}</b> <Badge tono="gris">{{ r.banda ?? '?' }}</Badge></span>
              <small class="text-slate-500">Canal {{ r.canal ?? '—' }} · {{ r.cifrado ?? 'sin cifrado' }} · {{ r.habilitado === false ? 'apagado' : 'encendido' }}</small>
            </li>
          </ul>
          <p v-else class="text-sm text-slate-500">El equipo no reporta radios WiFi. Pulsa «Actualizar parámetros».</p>
        </Panel>
        <Panel titulo="Cambiar WiFi">
          <form class="space-y-3" @submit.prevent="aplicarWifi">
            <label class="block text-sm font-medium text-slate-700">Radio
              <select v-model="wifi.radio" :class="input"><option value="">Todos</option><option v-for="r in det?.radios ?? []" :key="r.id" :value="r.id">{{ r.banda ?? 'Radio' }} · {{ r.ssid }}</option></select>
            </label>
            <label class="block text-sm font-medium text-slate-700">Nuevo SSID<input v-model="wifi.ssid" maxlength="32" :class="input" placeholder="Dejar vacío para no cambiarlo" autocomplete="off" /></label>
            <label class="block text-sm font-medium text-slate-700">Nueva contraseña
              <input v-model="wifi.password" :type="verClave ? 'text' : 'password'" maxlength="63" :class="input" placeholder="8 a 63 caracteres" autocomplete="new-password" />
            </label>
            <label class="flex items-center gap-2 text-xs text-slate-500"><input v-model="verClave" type="checkbox" /> Mostrar contraseña</label>
            <button :disabled="!!ocupado || (!wifi.ssid && !wifi.password)" class="rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60">{{ ocupado === 'wifi' ? 'Enviando…' : 'Aplicar' }}</button>
          </form>
        </Panel>
      </div>

      <Panel v-else titulo="Faults reportados por GenieACS">
        <template #acciones><button class="text-sm text-so-blue" @click="cargarFaults">Recargar</button></template>
        <ul v-if="faults?.length" class="divide-y divide-slate-100 text-sm">
          <li v-for="f in faults" :key="f._id" class="py-2"><b>{{ f.code ?? 'fault' }}</b> · {{ f.message ?? 'sin mensaje' }}<small class="block text-slate-400">{{ f.channel }} · {{ f.timestamp ? new Date(f.timestamp).toLocaleString('es-MX') : '' }} · {{ f.retries ?? 0 }} reintentos</small></li>
        </ul>
        <p v-else class="text-sm text-slate-500">{{ faults ? 'Sin faults. Todo en orden.' : 'Cargando…' }}</p>
      </Panel>

      <Panel titulo="Consumo de ancho de banda (WAN)">
        <AnchoBandaChart v-model:rango="rango" :serie="serie" :rangos="RANGOS" />
      </Panel>
    </template>

    <AppModal v-if="fw" titulo="Actualizar firmware" @close="fw = false">
      <p class="text-sm text-slate-600">Elige un firmware ya subido a GenieACS. El equipo se reiniciará al terminar.</p>
      <select v-model="fwSel" :class="input"><option value="">— Seleccionar —</option><option v-for="f in firmwares" :key="f.nombre" :value="f.nombre">{{ f.nombre }}{{ f.version ? ` · ${f.version}` : '' }}{{ f.product_class ? ` (${f.product_class})` : '' }}</option></select>
      <p v-if="!firmwares.length" class="mt-2 text-xs text-slate-500">No hay firmwares en el ACS. Súbelos desde la interfaz de GenieACS (puerto 3001) → Admin → Files.</p>
      <div class="mt-4 flex justify-end gap-2">
        <button class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50" @click="fw = false">Cancelar</button>
        <button :disabled="!fwSel" class="rounded bg-so-red px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60" @click="aplicarFw">Actualizar</button>
      </div>
    </AppModal>
  </div>
</template>
