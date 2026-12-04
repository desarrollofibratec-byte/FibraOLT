<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { ArrowPathIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import AnchoBandaChart from './AnchoBandaChart.vue'
import { api } from '@/lib/api'
import { BRANDS, type Brand } from '@/config/olt-brands'
import { ESTADOS, haceCuanto, type Tr069Item } from '@/lib/tr069'

// Administración puntual de una ONT/ONU — compartida por Huawei, V-SOL y ZTE (04 §4.8, 05 §5.5, 06 §6.9)
const props = defineProps<{ brand: Brand }>()
const cfg = BRANDS[props.brand]
const route = useRoute()
const router = useRouter()
const oltId = route.params.oltId as string
const p = route.params as Record<string, string>

// Posición tal como la espera la API de cada marca
const pos: Record<string, unknown> = {
  frame: p.frame, slot: p.slot, port: p.port, ont_id: p.ontId, onu_id: p.onuId ?? p.ontId,
}
const base = cfg.ontUrl(oltId, pos)

const d = ref<Record<string, unknown> | null>(null)
const serie = ref<{ t: string; in_mbps: number; out_mbps: number }[]>([])
const error = ref('')
const info = ref('')
const loading = ref(false)

const num = (k: string) => (d.value?.[k] == null ? '—' : `${Number(d.value[k]).toFixed(2)} dBm`)
const contrato = computed(() => d.value?.contrato as { id: string; numero: string; clientes?: { nombre_completo: string } } | null | undefined)
const nombreSerial = computed(() => String(d.value?.serial ?? ''))

async function cargar() {
  error.value = ''
  try {
    d.value = await api(base)
    if (props.brand === 'vsol') serie.value = await api(`${base}/bandwidth?horas=6`)
  } catch (e) { error.value = (e as Error).message }
  await cargarTr069()
}

// Gestión TR-069 por serial (busca con las variantes hex/ASCII). Sin vínculo la API responde 404 y el espacio queda vacío, sin error.
const tr069 = ref<Tr069Item | null>(null)
async function cargarTr069() {
  const serial = nombreSerial.value
  if (!serial || serial === 'undefined') { tr069.value = null; return }
  try { tr069.value = await api<Tr069Item>(`/tr069-devices/by-serial/${encodeURIComponent(serial)}`) } catch { tr069.value = null }
}
onMounted(cargar)

async function ejecutar(etiqueta: string, fn: () => Promise<unknown>) {
  loading.value = true; error.value = ''; info.value = ''
  try { await fn(); info.value = etiqueta; await cargar() } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
const post = (suf: string, body?: unknown) => api(`${base}${suf}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
const refrescar = () => ejecutar('Potencia actualizada desde la OLT', () => post('/refresh'))
const activar = () => ejecutar('Equipo activado', () => post('/activate'))
const desactivar = () => ejecutar('Equipo desactivado', () => post('/deactivate'))
async function eliminar() {
  if (!confirm(`¿Eliminar el equipo ${nombreSerial.value} de la OLT?${props.brand === 'huawei' ? ' También se borran sus service-port.' : ''}`)) return
  loading.value = true; error.value = ''
  try { await api(base, { method: 'DELETE' }); await router.push(`${cfg.route}/${oltId}`) } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}

// ---- Vínculo cliente → contrato (solo Huawei: posición en `contratos`, 03 §3.4) ----
interface Cli { id: string; nombre_completo: string }
const clientes = ref<Cli[]>([])
const contratos = ref<{ id: string; numero: string }[]>([])
const selCliente = ref('')
const selContrato = ref('')
async function cargarClientes() { if (!clientes.value.length) clientes.value = await api('/clientes') }
async function elegirCliente() {
  selContrato.value = ''
  contratos.value = selCliente.value ? ((await api<{ contratos: { id: string; numero: string; estado: string }[] }>(`/clientes/${selCliente.value}`)).contratos.filter((k) => k.estado !== 'finalizado')) : []
}
const vincular = () => ejecutar('Contrato vinculado', () => post('/contrato', { contratoId: selContrato.value }))
const desvincular = () => ejecutar('Vínculo quitado', () => api(`${base}/contrato`, { method: 'DELETE' }))
if (props.brand === 'huawei') onMounted(() => cargarClientes().catch(() => undefined))

const campo = (l: string, v: unknown) => ({ l, v: v == null || v === '' ? '—' : String(v) })
const config = computed(() => {
  if (!d.value) return []
  const x = d.value
  if (props.brand === 'huawei') return [campo('Frame/Slot/Puerto', `${x.frame}/${x.slot}/${x.port}`), campo('ONT-ID', x.ont_id), campo('Tipo', x.tipo), campo('Distancia (m)', x.distancia_m), campo('Última conexión', x.ultima_conexion)]
  if (props.brand === 'vsol') return [campo('Puerto GPON', x.port), campo('ONU-ID', x.onu_id), campo('Perfil ONU', (x.vsol_onu_profiles as { nombre?: string } | null)?.nombre), campo('Perfil DBA', (x.vsol_dba_profiles as { nombre?: string } | null)?.nombre), campo('VLAN', x.vlan_id), campo('Modelo', (x.ont_models as { nombre?: string } | null)?.nombre)]
  return [campo('F/S/P', `${x.frame}/${x.slot}/${x.port}`), campo('ONU-ID', x.onu_id), campo('Tipo (type)', x.modelo), campo('Perfil TCONT', x.tcont_profile), campo('VLAN usuario', x.vlan_usuario), campo('VLAN núcleo', x.vlan_nucleo), campo('Puerto ETH', `eth_0/${x.eth_port}`), campo('Servicio', x.service_name)]
})
</script>

<template>
  <div class="space-y-4">
    <header>
      <h1 class="text-2xl font-light text-slate-800">Administración <small class="text-base text-slate-500">{{ nombreSerial }}</small></h1>
      <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/olt" class="text-so-blue">OLT</RouterLink> / <RouterLink :to="`${cfg.route}/${oltId}`" class="text-so-blue">{{ cfg.label }}</RouterLink> / equipo</p>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>

    <template v-if="d">
      <Panel titulo="Estado y acciones">
        <div class="flex flex-wrap items-center gap-3">
          <Badge :valor="String(d.run_state ?? '—')" />
          <span class="font-mono text-sm">{{ d.serial }}</span>
          <span class="text-sm text-slate-500">{{ d.descripcion ?? d.nombre ?? '' }}</span>
          <div class="ml-auto flex flex-wrap gap-2">
            <button class="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" :disabled="loading" @click="refrescar"><ArrowPathIcon :class="['size-4', loading && 'animate-spin']" /> Leer potencia</button>
            <button class="rounded bg-so-green px-3 py-1.5 text-sm text-white disabled:opacity-60" :disabled="loading" @click="activar">Activar</button>
            <button class="rounded bg-so-amber px-3 py-1.5 text-sm text-white disabled:opacity-60" :disabled="loading" @click="desactivar">Desactivar</button>
            <button class="rounded bg-so-red px-3 py-1.5 text-sm text-white disabled:opacity-60" :disabled="loading" @click="eliminar">Eliminar</button>
          </div>
        </div>
        <p v-if="brand !== 'huawei'" class="mt-2 text-xs text-slate-400">Activar/desactivar/eliminar en esta marca usan sintaxis no verificada end-to-end contra hardware real.</p>
      </Panel>

      <div class="grid gap-4 lg:grid-cols-2">
        <Panel titulo="Potencia óptica">
          <div class="grid grid-cols-2 gap-3 text-center">
            <div class="rounded bg-slate-50 p-3"><p class="text-xs text-slate-500">Rx (reportado por {{ brand === 'huawei' ? 'la ONT' : 'la OLT' }})</p><p class="text-xl font-bold text-so-blue">{{ num('rx_power_dbm') }}</p></div>
            <div class="rounded bg-slate-50 p-3"><p class="text-xs text-slate-500">Tx</p><p class="text-xl font-bold text-so-green">{{ num('tx_power_dbm') }}</p></div>
            <!-- Huawei: dos orígenes DISTINTOS (fibra vs. transceptor de la ONT). V-SOL: misma medición. ZTE: no confirmado. -->
            <div class="col-span-2 rounded bg-slate-50 p-3" :title="brand === 'huawei' ? '' : 'En esta marca es la misma medición que Rx: la OLT es la única fuente.'">
              <p class="text-xs text-slate-500">Potencia vista desde la OLT <span v-if="!cfg.potenciaDoble">(misma medición)</span></p>
              <p class="text-xl font-bold text-slate-700">{{ cfg.potenciaDoble ? num('olt_rx_power_dbm') : num('rx_power_dbm') }}</p>
            </div>
          </div>
          <p v-if="brand === 'zte'" class="mt-2 text-xs text-slate-400">Si el comando de potencia del equipo no responde, se deja “—”: nunca se inventa un valor.</p>
        </Panel>

        <Panel titulo="Configuración en la OLT">
          <dl class="grid grid-cols-2 gap-3 text-sm">
            <div v-for="c in config" :key="c.l"><dt class="text-xs text-slate-500">{{ c.l }}</dt><dd>{{ c.v }}</dd></div>
          </dl>
          <p v-if="brand === 'huawei'" class="mt-3 text-xs text-slate-400">Solo lectura: para cambiar perfiles, da de baja y vuelve a registrar.</p>
        </Panel>
      </div>

      <Panel v-if="brand === 'vsol'" titulo="Consumo de ancho de banda (SNMP, últimas 6 h)"><AnchoBandaChart :serie="serie" /></Panel>

      <!-- Gestión TR-069: solo aparece si hay un tr069_devices con ese serial -->
      <Panel v-if="tr069" titulo="Gestión TR-069">
        <div class="flex flex-wrap items-center gap-3 text-sm">
          <span class="font-mono text-xs">{{ tr069.serial }}</span>
          <Badge :tono="ESTADOS[tr069.estado ?? 'sin_datos'].tono">{{ ESTADOS[tr069.estado ?? 'sin_datos'].texto }}</Badge>
          <span class="text-xs text-slate-500">Último inform {{ haceCuanto(tr069.ultimo_inform) }}<template v-if="tr069.ip_wan"> · IP {{ tr069.ip_wan }}</template><template v-if="tr069.ssid"> · WiFi {{ tr069.ssid }}</template></span>
          <RouterLink :to="`/tr069/${tr069.id}`" class="ml-auto rounded bg-so-blue px-3 py-1.5 text-xs font-medium text-white">Administrar</RouterLink>
        </div>
      </Panel>

      <Panel v-if="brand === 'huawei'" titulo="Cliente / contrato vinculado">
        <div v-if="contrato" class="flex flex-wrap items-center gap-3 text-sm">
          <span>Contrato <b>{{ contrato.numero }}</b> — {{ contrato.clientes?.nombre_completo }}</span>
          <button class="rounded border border-so-red px-3 py-1 text-xs text-so-red" :disabled="loading" @click="desvincular">Quitar vínculo</button>
        </div>
        <p v-else class="mb-2 text-sm text-so-amber">Sin contrato vinculado.</p>
        <div class="mt-3 flex flex-wrap items-end gap-2">
          <label class="text-xs text-slate-500">Cliente
            <select v-model="selCliente" class="block w-56 rounded border border-slate-300 px-2 py-1.5 text-sm" @change="elegirCliente"><option value="">—</option><option v-for="c in clientes" :key="c.id" :value="c.id">{{ c.nombre_completo }}</option></select>
          </label>
          <label class="text-xs text-slate-500">Contrato
            <select v-model="selContrato" class="block w-40 rounded border border-slate-300 px-2 py-1.5 text-sm"><option value="">—</option><option v-for="k in contratos" :key="k.id" :value="k.id">{{ k.numero }}</option></select>
          </label>
          <button class="rounded bg-so-blue px-3 py-1.5 text-sm text-white disabled:opacity-50" :disabled="!selContrato || loading" @click="vincular">Vincular</button>
        </div>
      </Panel>
    </template>
  </div>
</template>
