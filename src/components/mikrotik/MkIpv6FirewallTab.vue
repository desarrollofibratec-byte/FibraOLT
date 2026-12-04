<script setup lang="ts">
import { ref } from 'vue'
import MkReadTab from './MkReadTab.vue'
import { useMikrotikNetworkStore, type Fila } from '@/stores/mikrotikNetwork'

const props = defineProps<{ deviceId: string }>()
const net = useMikrotikNetworkStore()
const error = ref('')

async function accion(fn: () => Promise<unknown>, recargar: () => Promise<void>) {
  error.value = ''
  try { await fn(); await recargar() } catch (e) { error.value = (e as Error).message }
}
const alternar = (r: Fila, rec: () => Promise<void>) => accion(() => net.editarReglaV6(props.deviceId, r['.id']!, { disabled: r.disabled !== 'true' }), rec)
function comentar(r: Fila, rec: () => Promise<void>) {
  const c = prompt('Comentario de la regla:', r.comment ?? '')
  if (c !== null) void accion(() => net.editarReglaV6(props.deviceId, r['.id']!, { comment: c }), rec)
}
function borrar(r: Fila, rec: () => Promise<void>) {
  if (confirm(`¿Eliminar la regla IPv6 ${r['.id']} (${r.chain} / ${r.action})? Esta acción se aplica directo en el router.`)) void accion(() => net.borrarReglaV6(props.deviceId, r['.id']!), rec)
}
</script>

<template>
  <div class="space-y-3">
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <MkReadTab :device-id="deviceId" ruta="ipv6-firewall" titulo="Firewall IPv6"
      :columnas="[{ key: 'chain', label: 'Chain' }, { key: 'action', label: 'Acción' }, { key: 'src-address', label: 'Origen' }, { key: 'dst-address', label: 'Destino' }, { key: 'protocol', label: 'Proto' }, { key: 'dst-port', label: 'Puerto' }, { key: 'comment', label: 'Comentario' }, { key: 'disabled', label: 'Deshab.', bool: true }]">
      <template #acciones="{ row, recargar }">
        <button class="text-xs text-so-blue hover:underline" @click="alternar(row, recargar)">{{ row.disabled === 'true' ? 'Habilitar' : 'Deshabilitar' }}</button>
        <button class="text-xs text-slate-500 hover:underline" @click="comentar(row, recargar)">Comentar</button>
        <button class="text-xs text-so-red hover:underline" @click="borrar(row, recargar)">Eliminar</button>
      </template>
    </MkReadTab>
  </div>
</template>
