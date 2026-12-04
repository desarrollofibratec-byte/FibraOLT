<script setup lang="ts">
import { onMounted, ref } from 'vue'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import { api } from '@/lib/api'
import { useMikrotikNetworkStore, type Bloqueo } from '@/stores/mikrotikNetwork'

const props = defineProps<{ deviceId: string }>()
const net = useMikrotikNetworkStore()

const historial = ref<Bloqueo[]>([])
const clientes = ref<{ id: string; nombre_completo: string }[]>([])
const ip = ref('')
const comentario = ref('')
const clienteId = ref('')
const loading = ref(false)
const error = ref('')
const info = ref('')

async function cargar() {
  try { historial.value = await net.bloqueos(props.deviceId) } catch (e) { error.value = (e as Error).message }
}
onMounted(async () => {
  await cargar()
  clientes.value = await api<{ id: string; nombre_completo: string }[]>('/clientes').catch(() => [])
})

async function bloquear() {
  loading.value = true; error.value = ''; info.value = ''
  try {
    await net.bloquear(props.deviceId, { ip: ip.value, comentario: comentario.value || undefined, cliente_id: clienteId.value || undefined })
    info.value = `IP ${ip.value} bloqueada en el router.`
    ip.value = ''; comentario.value = ''; clienteId.value = ''
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
async function desbloquear(b: Bloqueo) {
  if (!confirm(`¿Desbloquear ${b.ip}?`)) return
  loading.value = true; error.value = ''; info.value = ''
  try { await net.desbloquear(props.deviceId, b.ip); info.value = `IP ${b.ip} desbloqueada.`; await cargar() }
  catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
const fecha = (s: string | null) => (s ? new Date(s).toLocaleString('es-EC') : '—')
const input = 'w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
const regla = '/ip firewall filter add chain=forward src-address-list=bloqueados action=drop comment="Clientes bloqueados FibraOLT"'
</script>

<template>
  <div class="space-y-4">
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>

    <Panel titulo="Bloquear una IP">
      <p class="mb-3 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">
        El sistema solo agrega o quita la IP de la address-list <b>bloqueados</b>. Para que el bloqueo surta efecto, el router debe tener esta regla (no se crea sola):
        <code class="mt-1 block select-all overflow-x-auto rounded bg-white px-2 py-1 font-mono text-[11px]">{{ regla }}</code>
      </p>
      <form class="grid gap-3 sm:grid-cols-4" @submit.prevent="bloquear">
        <label class="text-xs text-slate-500">IPv4 *<input v-model="ip" required :class="input" placeholder="192.168.10.25" /></label>
        <label class="text-xs text-slate-500">Cliente (opcional)
          <select v-model="clienteId" :class="input"><option value="">—</option><option v-for="c in clientes" :key="c.id" :value="c.id">{{ c.nombre_completo }}</option></select>
        </label>
        <label class="text-xs text-slate-500 sm:col-span-2">Motivo<input v-model="comentario" maxlength="200" :class="input" placeholder="Falta de pago" /></label>
        <div class="sm:col-span-4 sm:text-right">
          <button type="submit" :disabled="loading || !ip" class="rounded bg-so-red px-5 py-2 text-sm font-medium text-white disabled:opacity-50">{{ loading ? 'Aplicando…' : 'Bloquear IP' }}</button>
        </div>
      </form>
    </Panel>

    <Panel titulo="Historial de bloqueos">
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-2 pr-4">IP</th><th class="pr-4">Cliente</th><th class="pr-4">Motivo</th><th class="pr-4">Bloqueada</th><th class="pr-4">Estado</th><th /></tr></thead>
          <tbody>
            <tr v-for="b in historial" :key="b.id" class="border-b border-slate-100">
              <td class="py-2 pr-4 font-mono text-xs">{{ b.ip }}</td>
              <td class="pr-4">{{ b.clientes?.nombre_completo ?? '—' }}</td>
              <td class="pr-4">{{ b.comentario ?? '—' }}</td>
              <td class="pr-4">{{ fecha(b.created_at) }}</td>
              <td class="pr-4"><Badge :tono="b.desbloqueado_at ? 'gris' : 'rojo'">{{ b.desbloqueado_at ? `Liberada ${fecha(b.desbloqueado_at)}` : 'Bloqueada' }}</Badge></td>
              <td class="text-right"><button v-if="!b.desbloqueado_at" class="text-xs text-so-blue hover:underline" :disabled="loading" @click="desbloquear(b)">Desbloquear</button></td>
            </tr>
            <tr v-if="!historial.length"><td colspan="6" class="py-6 text-center text-slate-500">Sin bloqueos registrados.</td></tr>
          </tbody>
        </table>
      </div>
    </Panel>
  </div>
</template>
