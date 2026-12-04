<script setup lang="ts">
import { onMounted, ref } from 'vue'
import AppModal from '@/components/ui/AppModal.vue'
import { useClientesStore, type Contrato } from '@/stores/clientes'

const props = defineProps<{ contrato: Contrato }>()
const emit = defineEmits<{ close: []; done: [] }>()
const store = useClientesStore()
const ip = ref(props.contrato.ip_servicio ?? '')
const router = ref(props.contrato.mikrotik_device_id ?? '')
const routers = ref<{ id: string; nombre: string; host: string }[]>([])
const error = ref('')
const guardando = ref(false)
onMounted(async () => { routers.value = (await store.opcionesCorte().catch(() => ({ routers: [] }))).routers })

async function guardar() {
  guardando.value = true; error.value = ''
  try { await store.guardarServicio(props.contrato.id, ip.value.trim(), router.value); emit('done') } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}
const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none'
</script>

<template>
  <AppModal :titulo="`Servicio de red — ${contrato.numero}`" @close="emit('close')">
    <div class="space-y-3 text-sm">
      <p class="text-slate-600">Opcional. Si indicas la IP que usa el cliente y su router MikroTik, también podrás cortarlo bloqueando esa IP (además de apagar la ONU).</p>
      <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-red-700">{{ error }}</p>
      <label class="block text-xs font-medium uppercase text-slate-500">IP del cliente<input v-model="ip" :class="input" placeholder="10.10.5.23" inputmode="decimal" /></label>
      <label class="block text-xs font-medium uppercase text-slate-500">Router MikroTik
        <select v-model="router" :class="input"><option value="">— ninguno —</option><option v-for="r in routers" :key="r.id" :value="r.id">{{ r.nombre }} ({{ r.host }})</option></select>
      </label>
      <p class="text-xs text-slate-500">El router debe tener una regla de firewall que bloquee la lista <code>bloqueados</code> (igual que en la pestaña de bloqueo de IPs).</p>
      <div class="flex justify-end gap-2"><button class="rounded border px-4 py-2" @click="emit('close')">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-white disabled:opacity-50" :disabled="guardando" @click="guardar">Guardar</button></div>
    </div>
  </AppModal>
</template>
