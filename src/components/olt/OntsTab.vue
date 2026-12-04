<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter, RouterLink } from 'vue-router'
import { ArrowPathIcon, PlusIcon, ChevronRightIcon, PauseIcon, PlayIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import { api } from '@/lib/api'
import { BRANDS, type Brand } from '@/config/olt-brands'

const props = defineProps<{ oltId: string; brand: Brand }>()
const cfg = BRANDS[props.brand]
const router = useRouter()

type Fila = Record<string, unknown>
interface Detectada { frame: number; slot: number; port: number; serial: string; modelo: string | null; version: string | null; detectada: string | null; marca: string | null; vendor_id: string | null }
interface Vivo { intervalo_s: number; en_curso: boolean; at: string | null; error: string | null; detectadas: Detectada[] | null }

const rows = ref<Fila[]>([])
const vivo = ref<Vivo | null>(null)
const cargado = ref(false)
const error = ref('')
const info = ref('')
const sincronizando = ref(false)
const abierta = ref<string | null>(null)

const q = ref('')
const filtroEstado = ref('')
const filtroMarca = ref('')

const listaUrl = () => (props.brand === 'huawei' ? `/olt/${props.oltId}/onts` : `${cfg.route}/${props.oltId}/onts`)

// ---------------- Sondeo en vivo: la pantalla se refresca sola cada 10 s (lectura barata de la caché; la OLT se sincroniza en segundo plano) ----------------
const REFRESCO_MS = 10_000
const enVivo = ref(true)
const ultimaLectura = ref<number | null>(null)
const ahora = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
let reloj: ReturnType<typeof setInterval> | undefined
let leyendo = false

async function leer() {
  if (leyendo) return
  leyendo = true
  try {
    const [lista, v] = await Promise.all([api<Fila[]>(listaUrl()), api<Vivo>(`/olt-live/${props.oltId}`).catch(() => null)])
    rows.value = lista; vivo.value = v; ultimaLectura.value = Date.now(); error.value = ''
  } catch (e) { error.value = (e as Error).message } finally { leyendo = false; cargado.value = true }
}
const visible = () => document.visibilityState === 'visible'
function arrancar() {
  detener()
  timer = setInterval(() => { if (enVivo.value && visible()) void leer() }, REFRESCO_MS)
  reloj = setInterval(() => { ahora.value = Date.now() }, 1000)
}
function detener() { if (timer) clearInterval(timer); if (reloj) clearInterval(reloj); timer = reloj = undefined }
const alVolver = () => { if (enVivo.value && visible()) void leer() } // al volver a la pestaña se actualiza al instante
onMounted(() => { void leer(); arrancar(); document.addEventListener('visibilitychange', alVolver) })
onBeforeUnmount(() => { detener(); document.removeEventListener('visibilitychange', alVolver) })
function alternar() { enVivo.value = !enVivo.value; if (enVivo.value) void leer() }

const hace = (ms: number | string | null | undefined): string => {
  if (ms == null || ms === '') return '—'
  const s = Math.max(0, (ahora.value - (typeof ms === 'number' ? ms : new Date(ms).getTime())) / 1000)
  if (s < 5) return 'ahora'
  if (s < 60) return `hace ${Math.round(s)} s`
  if (s < 3600) return `hace ${Math.round(s / 60)} min`
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`
  return `hace ${Math.round(s / 86400)} d`
}

async function sincronizar() {
  sincronizando.value = true; error.value = ''; info.value = 'Sincronizando con la OLT… puede tardar un minuto.'
  try {
    const r = await api<Record<string, number>>(cfg.syncOntsUrl(props.oltId), { method: 'POST' })
    info.value = `Sincronizado: ${Object.entries(r).map(([k, v]) => `${v} ${k}`).join(', ')}`
    await leer()
  } catch (e) { error.value = (e as Error).message; info.value = '' } finally { sincronizando.value = false }
}

// ---------------- Vista normalizada (cada marca guarda campos distintos) ----------------
const str = (v: unknown) => (v == null || v === '' ? null : String(v))
const nm = (v: unknown) => (v == null || v === '' ? null : Number(v))
interface Vista {
  key: string; raw: Fila; pos: string; serial: string; marca: string | null; codigo: string | null; modelo: string | null; desc: string | null
  estado: string; rx: number | null; tx: number | null; oltRx: number | null; dist: number | null; vlan: string | null
  desde: string | null; actualizado: string | null; potenciaAt: string | null
  cliente: { id?: string; nombre: string; numero: string } | null; tr069: { id: string; modelo: string | null } | null
}
function vista(r: Fila): Vista {
  const h = props.brand === 'huawei', v = props.brand === 'vsol'
  const c = r.contrato as { numero?: string; clientes?: { id?: string; nombre_completo?: string } } | null | undefined
  const tr = r.tr069 as { id: string; modelo: string | null } | null
  return {
    key: String(r.id),
    raw: r,
    pos: h ? `${r.frame}/${r.slot}/${r.port} · ${r.ont_id}` : v ? `${r.port} · ${r.onu_id}` : `${r.frame}/${r.slot}/${r.port}:${r.onu_id}`,
    serial: String(r.serial ?? ''),
    marca: str(r.marca), codigo: str(r.vendor_id),
    modelo: str(r.modelo) ?? str(r.tipo) ?? str((r.ont_models as { nombre?: string } | null)?.nombre) ?? tr?.modelo ?? null,
    desc: str(r.descripcion) ?? str(r.nombre),
    estado: String(r.run_state ?? 'sin dato'),
    rx: nm(r.rx_power_dbm), tx: nm(r.tx_power_dbm), oltRx: nm(r.olt_rx_power_dbm), dist: nm(r.distancia_m),
    vlan: str(r.vlan_id) ?? str(r.vlan_nucleo),
    desde: str(r.estado_desde), actualizado: str(r.actualizado_at), potenciaAt: str(r.potencia_at),
    cliente: c ? { id: c.clientes?.id, nombre: c.clientes?.nombre_completo ?? '', numero: c.numero ?? '' } : null,
    tr069: tr,
  }
}
const filas = computed(() => rows.value.map(vista))

/** Calidad de la señal recibida por la ONT (clase B+: sensibilidad −27 dBm, saturación −8 dBm). */
function senal(rx: number | null): { texto: string; tono: 'verde' | 'amarillo' | 'rojo' | 'gris' } {
  if (rx == null) return { texto: '—', tono: 'gris' }
  if (rx < -27) return { texto: 'Crítica', tono: 'rojo' }
  if (rx < -25) return { texto: 'Límite', tono: 'amarillo' }
  if (rx > -8) return { texto: 'Saturada', tono: 'amarillo' }
  return { texto: 'Buena', tono: 'verde' }
}

const marcas = computed(() => [...new Set(filas.value.map((f) => f.marca ?? f.codigo).filter((x): x is string => !!x))].sort())
const estados = computed(() => [...new Set(filas.value.map((f) => f.estado))].sort())
const filtradas = computed(() => {
  const s = q.value.trim().toLowerCase()
  return filas.value.filter((f) => {
    if (filtroEstado.value && f.estado !== filtroEstado.value) return false
    if (filtroMarca.value && (f.marca ?? f.codigo) !== filtroMarca.value) return false
    if (!s) return true
    return [f.serial, f.pos, f.marca, f.codigo, f.modelo, f.desc, f.estado, f.cliente?.nombre, f.cliente?.numero, f.vlan].some((x) => x?.toLowerCase().includes(s))
  })
})
const resumen = computed(() => {
  const f = filas.value
  return {
    total: f.length,
    online: f.filter((x) => x.estado === 'online').length,
    offline: f.filter((x) => x.estado === 'offline').length,
    otras: f.filter((x) => x.estado !== 'online' && x.estado !== 'offline').length,
    senalMala: f.filter((x) => ['Crítica', 'Límite', 'Saturada'].includes(senal(x.rx).texto)).length,
    sinContrato: props.brand === 'huawei' ? f.filter((x) => !x.cliente).length : null,
  }
})

const dbm = (v: number | null) => (v == null ? '—' : `${v.toFixed(2)} dBm`)
/** Serial en la otra notación: hex crudo de la OLT ↔ 4 letras de fabricante + 8 hex. */
const serialAlterno = (f: Vista) => (/^[0-9A-F]{16}$/i.test(f.serial) && f.codigo && /^[\x21-\x7e]{4}$/.test(f.codigo) ? `${f.codigo}${f.serial.slice(8).toUpperCase()}` : null)
const alternar$ = (k: string) => { abierta.value = abierta.value === k ? null : k }
const administrar = (f: Vista) => router.push(cfg.ontRoute(props.oltId, f.raw))

// ---------------- Registro: página propia (con los datos de la ONU detectada si se viene de ahí) ----------------
const irARegistrar = (d?: Detectada) => router.push({ path: `${cfg.route}/${props.oltId}/registrar`, query: d ? { serial: d.serial, frame: String(d.frame), slot: String(d.slot), port: String(d.port) } : {} })
const ultimaSync = computed(() => (vivo.value?.at ? hace(vivo.value.at) : null))
</script>

<template>
  <div class="space-y-3">
    <!-- Barra de estado del sondeo -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600">
      <span class="flex items-center gap-1.5 font-medium" :class="enVivo ? 'text-emerald-700' : 'text-slate-500'">
        <span :class="['inline-block size-2 rounded-full', enVivo ? 'animate-pulse bg-emerald-500' : 'bg-slate-400']" />{{ enVivo ? 'En vivo' : 'En pausa' }}
      </span>
      <span>Pantalla actualizada {{ hace(ultimaLectura) }} <span class="text-slate-400">(cada {{ REFRESCO_MS / 1000 }} s)</span></span>
      <span v-if="vivo?.en_curso || sincronizando" class="text-sky-700">Leyendo la OLT…</span>
      <span v-else-if="ultimaSync">OLT leída {{ ultimaSync }} <span class="text-slate-400">(automático cada {{ Math.round((vivo?.intervalo_s ?? 120) / 60 * 10) / 10 }} min)</span></span>
      <span v-else class="text-slate-400">Aún sin lectura de la OLT en esta sesión del servidor</span>
      <span v-if="vivo?.error" class="text-amber-700" :title="vivo.error">⚠ La última lectura de la OLT falló: se muestran los últimos datos buenos</span>
      <button class="ml-auto flex items-center gap-1 text-slate-600 hover:text-so-blue" @click="alternar"><component :is="enVivo ? PauseIcon : PlayIcon" class="size-4" /> {{ enVivo ? 'Pausar' : 'Reanudar' }}</button>
    </div>

    <!-- ONUs conectadas sin registrar (Huawei): detección automática -->
    <div v-if="brand === 'huawei' && vivo?.detectadas?.length" class="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
      <p class="mb-2 font-medium text-amber-800">{{ vivo.detectadas.length }} ONU(s) conectada(s) sin registrar</p>
      <ul class="space-y-1.5">
        <li v-for="d in vivo.detectadas" :key="d.serial" class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="font-mono text-xs">{{ d.serial }}</span>
          <span class="rounded bg-white px-2 py-0.5 text-xs font-semibold" :class="d.marca ? 'text-emerald-700' : 'text-amber-700'">{{ d.marca ?? (d.vendor_id ? `Marca no reconocida (${d.vendor_id})` : 'Marca desconocida') }}</span>
          <span>Puerto {{ d.frame }}/{{ d.slot }}/{{ d.port }}</span>
          <span class="text-slate-600">{{ d.modelo ?? '' }}</span><span class="text-xs text-slate-400">{{ d.detectada ?? '' }}</span>
          <button class="ml-auto rounded bg-so-blue px-3 py-1 text-xs font-medium text-white hover:brightness-110" @click="irARegistrar(d)">Registrar</button>
        </li>
      </ul>
    </div>

    <!-- Resumen -->
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">Total</p><p class="text-xl font-light">{{ resumen.total }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">En línea</p><p class="text-xl font-light text-emerald-600">{{ resumen.online }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">Fuera de línea</p><p class="text-xl font-light" :class="resumen.offline ? 'text-so-red' : ''">{{ resumen.offline }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">Otro estado</p><p class="text-xl font-light">{{ resumen.otras }}</p></div>
      <div class="rounded bg-white p-3 shadow-sm" title="Rx fuera de −25…−8 dBm"><p class="text-xs text-slate-500">Señal a revisar</p><p class="text-xl font-light" :class="resumen.senalMala ? 'text-amber-600' : ''">{{ resumen.senalMala }}</p></div>
      <div v-if="resumen.sinContrato !== null" class="rounded bg-white p-3 shadow-sm"><p class="text-xs text-slate-500">Sin contrato</p><p class="text-xl font-light">{{ resumen.sinContrato }}</p></div>
    </div>

    <Panel :titulo="brand === 'huawei' ? 'ONTs registradas' : 'ONUs registradas'">
      <template #acciones>
        <input v-model="q" placeholder="Buscar serial, marca, cliente…" class="w-52 rounded border border-slate-300 px-3 py-1.5 text-sm" />
        <select v-model="filtroEstado" class="rounded border border-slate-300 px-2 py-1.5 text-sm" aria-label="Filtrar por estado"><option value="">Todos los estados</option><option v-for="e in estados" :key="e" :value="e">{{ e }}</option></select>
        <select v-model="filtroMarca" class="rounded border border-slate-300 px-2 py-1.5 text-sm" aria-label="Filtrar por marca"><option value="">Todas las marcas</option><option v-for="m in marcas" :key="m" :value="m">{{ m }}</option></select>
        <button class="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" :disabled="sincronizando" title="Lee la OLT ahora mismo (normalmente se hace sola)" @click="sincronizar">
          <ArrowPathIcon :class="['size-4', sincronizando && 'animate-spin']" /> Sincronizar ahora
        </button>
        <button class="flex items-center gap-1 rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="irARegistrar()"><PlusIcon class="size-4" /> Registrar</button>
      </template>
      <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
      <p v-if="info" class="mb-3 flex justify-between rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700"><span>{{ info }}</span><button aria-label="Cerrar" @click="info = ''">✕</button></p>

      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500">
            <th class="w-6 py-2" /><th class="pr-3">{{ brand === 'vsol' ? 'Puerto · ONU' : 'Posición' }}</th><th class="pr-3">Marca / modelo</th><th class="pr-3">Serial</th><th class="pr-3">Cliente / descripción</th>
            <th class="pr-3">Estado</th><th class="pr-3">Rx ONT</th><th>Señal</th>
          </tr></thead>
          <tbody>
            <template v-for="f in filtradas" :key="f.key">
              <tr class="cursor-pointer border-b border-slate-100 hover:bg-slate-50" @click="alternar$(f.key)">
                <td class="py-2"><ChevronRightIcon :class="['size-4 text-slate-400 transition-transform', abierta === f.key && 'rotate-90']" /></td>
                <td class="pr-3 whitespace-nowrap">{{ f.pos }}</td>
                <td class="pr-3"><span class="font-medium">{{ f.marca ?? f.codigo ?? '—' }}</span><small v-if="f.marca && f.codigo" class="ml-1 font-mono text-slate-400">{{ f.codigo }}</small><small class="block text-slate-500">{{ f.modelo ?? '' }}</small></td>
                <td class="pr-3 font-mono text-xs">{{ f.serial }}</td>
                <td class="pr-3">{{ f.cliente?.nombre ?? f.desc ?? '—' }}<small v-if="f.cliente" class="block text-slate-400">{{ f.cliente.numero }}</small></td>
                <td class="pr-3 whitespace-nowrap"><Badge :valor="f.estado" /><small v-if="f.desde" class="ml-1 text-slate-400">{{ hace(f.desde) }}</small></td>
                <td class="pr-3 whitespace-nowrap">{{ dbm(f.rx) }}</td>
                <td><Badge :tono="senal(f.rx).tono">{{ senal(f.rx).texto }}</Badge></td>
              </tr>
              <tr v-if="abierta === f.key" class="border-b border-slate-200 bg-slate-50">
                <td />
                <td colspan="7" class="py-3 pr-3">
                  <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <div><dt class="text-xs text-slate-500">Marca</dt><dd>{{ f.marca ?? 'No reconocida' }}<small v-if="f.codigo" class="ml-1 font-mono text-slate-400">({{ f.codigo }})</small></dd></div>
                    <div><dt class="text-xs text-slate-500">Modelo</dt><dd>{{ f.modelo ?? '—' }}</dd></div>
                    <div><dt class="text-xs text-slate-500">Serial</dt><dd class="font-mono text-xs">{{ f.serial }}<template v-if="serialAlterno(f)"><br />{{ serialAlterno(f) }}</template></dd></div>
                    <div><dt class="text-xs text-slate-500">Ubicación en la OLT</dt><dd>{{ f.pos }}</dd></div>
                    <div><dt class="text-xs text-slate-500">Descripción</dt><dd>{{ f.desc ?? '—' }}</dd></div>
                    <div><dt class="text-xs text-slate-500">Estado</dt><dd><Badge :valor="f.estado" /> <small class="text-slate-500">{{ f.desde ? `desde ${hace(f.desde)}` : 'desde que se empezó a monitorear' }}</small></dd></div>
                    <div><dt class="text-xs text-slate-500">Potencia recibida (Rx ONT)</dt><dd>{{ dbm(f.rx) }} <Badge :tono="senal(f.rx).tono">{{ senal(f.rx).texto }}</Badge></dd></div>
                    <div><dt class="text-xs text-slate-500">Potencia emitida (Tx ONT)</dt><dd>{{ dbm(f.tx) }}</dd></div>
                    <div v-if="brand === 'huawei'"><dt class="text-xs text-slate-500">Rx vista desde la OLT</dt><dd>{{ dbm(f.oltRx) }}</dd></div>
                    <div v-if="f.dist != null"><dt class="text-xs text-slate-500">Distancia</dt><dd>{{ f.dist }} m</dd></div>
                    <div v-if="f.vlan"><dt class="text-xs text-slate-500">VLAN</dt><dd>{{ f.vlan }}</dd></div>
                    <div><dt class="text-xs text-slate-500">Última lectura</dt><dd>{{ hace(f.actualizado) }}<small v-if="f.potenciaAt" class="block text-slate-400">potencia {{ hace(f.potenciaAt) }}</small></dd></div>
                    <div v-if="brand === 'huawei'"><dt class="text-xs text-slate-500">Cliente / contrato</dt>
                      <dd><RouterLink v-if="f.cliente?.id" :to="`/clientes/${f.cliente.id}`" class="text-so-blue hover:underline">{{ f.cliente.nombre }}</RouterLink><template v-else-if="f.cliente">{{ f.cliente.nombre }}</template><span v-else class="text-amber-700">Sin contrato vinculado</span><small v-if="f.cliente" class="block text-slate-400">{{ f.cliente.numero }}</small></dd></div>
                    <div><dt class="text-xs text-slate-500">Gestión TR-069</dt>
                      <dd><RouterLink v-if="f.tr069" :to="`/tr069/${f.tr069.id}`" class="text-so-blue hover:underline">Administrar por TR-069</RouterLink><span v-else class="text-slate-400">No vinculada</span></dd></div>
                  </dl>
                  <div class="mt-3 flex gap-2">
                    <button class="rounded bg-so-blue px-3 py-1.5 text-xs font-medium text-white hover:brightness-110" @click="administrar(f)">Administrar equipo</button>
                  </div>
                </td>
              </tr>
            </template>
            <tr v-if="!filtradas.length"><td colspan="8" class="py-6 text-center text-slate-500">{{ !cargado ? 'Cargando…' : rows.length ? 'Ningún equipo coincide con el filtro.' : 'Aún no hay equipos. La OLT se lee sola en unos instantes; también puedes pulsar «Sincronizar ahora».' }}</td></tr>
          </tbody>
        </table>
      </div>
    </Panel>

  </div>
</template>
