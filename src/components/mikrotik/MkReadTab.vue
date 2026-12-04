<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { ArrowPathIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import { useMikrotikNetworkStore, type Fila } from '@/stores/mikrotikNetwork'

export interface MkCol { key: string; label: string; bool?: boolean }

const props = defineProps<{
  deviceId: string
  ruta: 'ip-address' | 'firewall' | 'ipv6-firewall' | 'ipv6-pool' | 'users' | 'ppp-secrets'
  titulo: string
  columnas: MkCol[]
  nota?: string
}>()

const net = useMikrotikNetworkStore()
const filas = ref<Fila[]>([])
const loading = ref(false)
const error = ref('')
const q = ref('')

// Consulta EN VIVO al router: el backend corta a los 10 s si el equipo no responde
async function cargar() {
  loading.value = true; error.value = ''
  try { filas.value = await net.leer(props.deviceId, props.ruta) }
  catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
onMounted(cargar)
watch(() => props.deviceId, cargar)
defineExpose({ cargar })

const visibles = () => {
  const s = q.value.trim().toLowerCase()
  return s ? filas.value.filter((f) => Object.values(f).some((v) => String(v).toLowerCase().includes(s))) : filas.value
}
const tonoAccion = (a: string) => (a === 'accept' ? 'verde' : a === 'drop' ? 'rojo' : a === 'reject' ? 'amarillo' : 'gris')
const celda = (c: MkCol, f: Fila) => (c.bool ? (f[c.key] === 'true' ? 'Sí' : '—') : (f[c.key] ?? '—'))
</script>

<template>
  <Panel :titulo="titulo">
    <template #acciones>
      <input v-model="q" placeholder="Buscar…" class="w-44 rounded border border-slate-300 px-3 py-1.5 text-sm" />
      <slot name="cabecera" :recargar="cargar" />
      <button class="flex items-center gap-1 rounded bg-so-blue px-3 py-1.5 text-sm text-white disabled:opacity-60" :disabled="loading" @click="cargar">
        <ArrowPathIcon :class="['size-4', loading && 'animate-spin']" /> Consultar
      </button>
    </template>
    <p v-if="nota" class="mb-3 rounded bg-blue-50 px-3 py-2 text-xs text-blue-800">{{ nota }}</p>
    <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
    <div class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b text-left text-xs uppercase text-slate-500">
            <th v-for="c in columnas" :key="c.key" class="py-2 pr-4">{{ c.label }}</th>
            <th v-if="$slots.acciones" />
          </tr>
        </thead>
        <tbody>
          <tr v-for="(f, i) in visibles()" :key="f['.id'] ?? i" :class="['border-b border-slate-100', f.disabled === 'true' && 'opacity-50']">
            <td v-for="c in columnas" :key="c.key" class="py-2 pr-4">
              <Badge v-if="c.key === 'action' && f.action" :tono="tonoAccion(f.action)">{{ f.action }}</Badge>
              <template v-else>{{ celda(c, f) }}</template>
            </td>
            <td v-if="$slots.acciones" class="space-x-2 whitespace-nowrap text-right"><slot name="acciones" :row="f" :recargar="cargar" /></td>
          </tr>
          <tr v-if="!visibles().length"><td :colspan="columnas.length + 1" class="py-6 text-center text-slate-500">{{ loading ? 'Consultando el router…' : 'Sin datos.' }}</td></tr>
        </tbody>
      </table>
    </div>
  </Panel>
</template>
