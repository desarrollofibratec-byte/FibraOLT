<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { GlobeAltIcon, ArrowPathIcon, Cog6ToothIcon, ExclamationTriangleIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import AppModal from '@/components/ui/AppModal.vue'
import { api } from '@/lib/api'
import { ESTADOS, haceCuanto, type Tr069Lista } from '@/lib/tr069'

const router = useRouter()
const datos = ref<Tr069Lista | null>(null)
const q = ref('')
const estado = ref('')
const cargando = ref(true)
const error = ref('')
const info = ref('')
const sincronizando = ref(false)

const post = (body: unknown = {}): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

async function cargar() {
  error.value = ''
  try { datos.value = await api<Tr069Lista>('/tr069-devices') } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}
onMounted(cargar)

async function sincronizar() {
  sincronizando.value = true; error.value = ''; info.value = ''
  try {
    const r = await api<{ total: number; nuevos: number; vinculados: number; errores?: { servidor: string }[] }>('/tr069-sync', post())
    info.value = `${r.total} dispositivos en GenieACS · ${r.nuevos} nuevos · ${r.vinculados} vinculados a un contrato por serial${r.errores?.length ? ` · sin respuesta: ${r.errores.map((e) => e.servidor).join(', ')}` : ''}`
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { sincronizando.value = false }
}

const filtrados = computed(() => (datos.value?.dispositivos ?? []).filter((d) => {
  if (estado.value && (d.estado ?? 'sin_datos') !== estado.value) return false
  const s = q.value.trim().toLowerCase()
  if (!s) return true
  return [d.serial, d.product_class, d.fabricante, d.ip_wan, d.ssid, d.contrato?.numero, d.contrato?.clientes?.nombre_completo].some((x) => x?.toLowerCase().includes(s))
}))
const est = (d: { estado: keyof typeof ESTADOS | null }) => ESTADOS[d.estado ?? 'sin_datos']

// ---- Configurar ACS (provision + preset auto-monitor) ----
const acs = ref(false)
const script = ref<{ script: string; provision: string } | null>(null)
const instalando = ref(false)
async function abrirAcs() {
  acs.value = true
  try { script.value = await api('/genieacs/configurar-acs') } catch (e) { error.value = (e as Error).message }
}
async function instalar() {
  instalando.value = true; error.value = ''
  try { await api('/genieacs/configurar-acs', post()); info.value = 'Provision y preset "auto-monitor" instalados en GenieACS'; acs.value = false } catch (e) { error.value = (e as Error).message } finally { instalando.value = false }
}
const input = 'rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">TR-069 <small class="text-base text-slate-500">GenieACS</small></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <span class="text-so-blue">TR-069</span></p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50" @click="router.push('/tr069/servidores')"><GlobeAltIcon class="size-4" /> Servidores</button>
        <button class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50" @click="abrirAcs"><Cog6ToothIcon class="size-4" /> Configurar ACS</button>
        <button :disabled="sincronizando" class="flex items-center gap-1 rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60" @click="sincronizar">
          <ArrowPathIcon :class="['size-4', sincronizando && 'animate-spin']" /> {{ sincronizando ? 'Sincronizando…' : 'Sincronizar con GenieACS' }}
        </button>
      </div>
    </header>

    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>
    <p v-if="datos && datos.acs_online && datos.acs_estados?.some((e) => !e.online)" class="rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">Sin respuesta de: {{ datos.acs_estados.filter((e) => !e.online).map((e) => e.nombre).join(', ') }}. Los dispositivos de esos servidores se muestran sin datos en vivo.</p>
    <p v-if="datos && !datos.acs_online" class="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <ExclamationTriangleIcon class="mt-0.5 size-5 shrink-0" />
      <span>GenieACS no responde. Se muestran los datos guardados (modo caché); el estado, la IP y el SSID no están disponibles. Revisa que el servicio esté encendido (<code>docker compose up -d</code>) y que <code>GENIEACS_NBI</code> apunte a él.</span>
    </p>
    <p v-else-if="datos && datos.sin_sincronizar > 0" class="rounded border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">
      Hay {{ datos.sin_sincronizar }} dispositivo(s) en GenieACS que aún no están en el panel. Pulsa «Sincronizar con GenieACS».
    </p>

    <Panel>
      <div class="mb-3 flex flex-wrap items-center gap-2">
        <input v-model="q" :class="[input, 'w-72']" placeholder="Buscar serial, modelo, IP, SSID, cliente…" />
        <select v-model="estado" :class="input">
          <option value="">Todos los estados</option>
          <option value="online">Online (&lt; 48 h)</option>
          <option value="sin_inform">Sin inform (48 h – 30 d)</option>
          <option value="offline">Offline (&gt; 30 d)</option>
        </select>
        <span class="ml-auto text-xs text-slate-500">{{ filtrados.length }} dispositivo(s)</span>
      </div>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-2 pr-3">Serial</th><th class="pr-3">Equipo</th><th class="pr-3">Cliente / contrato</th><th class="pr-3">IP WAN</th><th class="pr-3">SSID</th><th class="pr-3">Último inform</th><th>Estado</th></tr></thead>
          <tbody>
            <tr v-for="d in filtrados" :key="d.id" class="cursor-pointer border-b border-slate-100 hover:bg-slate-50" @click="router.push(`/tr069/${d.id}`)">
              <td class="py-2 pr-3 font-mono text-xs font-medium text-so-blue">{{ d.serial }}</td>
              <td class="pr-3">{{ d.fabricante ?? d.oui ?? '—' }}<small class="block text-slate-400">{{ d.product_class ?? '' }}</small></td>
              <td class="pr-3"><template v-if="d.contrato">{{ d.contrato.clientes?.nombre_completo ?? '—' }}<small class="block text-slate-400">{{ d.contrato.numero }}</small></template><span v-else class="text-slate-400">Sin vincular</span></td>
              <td class="pr-3">{{ d.ip_wan ?? '—' }}</td><td class="pr-3">{{ d.ssid ?? '—' }}</td>
              <td class="pr-3 text-xs text-slate-500">{{ haceCuanto(d.ultimo_inform) }}</td>
              <td><Badge :tono="est(d).tono">{{ est(d).texto }}</Badge></td>
            </tr>
            <tr v-if="!filtrados.length"><td colspan="7" class="py-6 text-center text-slate-500">{{ cargando ? 'Cargando…' : datos?.dispositivos.length ? 'Ningún dispositivo coincide con el filtro.' : 'Aún no hay dispositivos. Pulsa «Sincronizar con GenieACS» cuando las ONT empiecen a enviar Inform.' }}</td></tr>
          </tbody>
        </table>
      </div>
    </Panel>

    <AppModal v-if="acs" titulo="Configurar ACS · auto-monitoreo" ancho="max-w-2xl" @close="acs = false">
      <p class="text-sm text-slate-600">Instala en GenieACS la <b>provision</b> y el <b>preset</b> <code>{{ script?.provision ?? 'auto-monitor' }}</code>: ordenan a cada CPE reportar en cada <i>inform</i> el fabricante, modelo, serial, firmware, uptime, IP WAN, estado de conexión, SSID y canal.</p>
      <pre v-if="script" class="mt-3 max-h-64 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{{ script.script }}</pre>
      <p class="mt-3 text-xs text-slate-500">Si ya existe una provision con ese nombre, se reemplaza. Para que una ONT envíe Inform, la OLT debe tener TR-069 habilitado en su perfil de línea.</p>
      <div class="mt-4 flex justify-end gap-2">
        <button class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50" @click="acs = false">Cancelar</button>
        <button :disabled="instalando" class="rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60" @click="instalar">{{ instalando ? 'Instalando…' : 'Instalar en GenieACS' }}</button>
      </div>
    </AppModal>
  </div>
</template>
