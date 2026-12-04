<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PlusIcon, BoltIcon, TrashIcon, PencilSquareIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import MikrotikFormModal from '@/components/mikrotik/MikrotikFormModal.vue'
import { useMikrotikDevicesStore, type MikrotikDevice } from '@/stores/mikrotikDevices'

const store = useMikrotikDevicesStore()
const router = useRouter()
const error = ref('')
const info = ref('')
const modal = ref(false)
const editando = ref<MikrotikDevice | null>(null)
const probando = ref<string | null>(null)

async function cargar() {
  error.value = ''
  try { await store.fetchLista() } catch (e) { error.value = (e as Error).message }
}
onMounted(cargar)

function nuevo() { editando.value = null; modal.value = true }
function editar(d: MikrotikDevice) { editando.value = d; modal.value = true }
async function probar(d: MikrotikDevice) {
  probando.value = d.id; error.value = ''; info.value = ''
  try {
    const r = await store.probar(d.id)
    if (r.ok) info.value = `${d.nombre}: ${r.mensaje} (${r.ms} ms)`; else error.value = `${d.nombre}: ${r.mensaje}`
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { probando.value = null }
}
async function borrar(d: MikrotikDevice) {
  if (!confirm(`¿Eliminar el MikroTik "${d.nombre}" y su historial de bloqueos?`)) return
  try { await store.eliminar(d.id); await cargar() } catch (e) { error.value = (e as Error).message }
}
const guardado = async () => { modal.value = false; await cargar() }
const estado = (d: MikrotikDevice) => (d.last_test_ok == null ? 'sin probar' : d.last_test_ok ? 'online' : 'offline')
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">MikroTik <small class="text-base text-slate-500">API RouterOS</small></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <span class="text-so-blue">MikroTik</span></p>
      </div>
      <button data-tour="nuevo-mikrotik" class="flex items-center gap-1 rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110" @click="nuevo"><PlusIcon class="size-4" /> Nuevo MikroTik</button>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>

    <Panel>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-2 pr-3">Nombre</th><th class="pr-3">Host</th><th class="pr-3">Usuario</th><th class="pr-3">TLS</th><th class="pr-3">Conectividad</th><th /></tr></thead>
          <tbody>
            <tr v-for="d in store.lista" :key="d.id" class="cursor-pointer border-b border-slate-100 hover:bg-slate-50" @click="router.push(`/mikrotik/${d.id}`)">
              <td class="py-2 pr-3 font-medium text-so-blue">{{ d.nombre }}</td>
              <td class="pr-3 font-mono text-xs">{{ d.host }}:{{ d.port }}</td>
              <td class="pr-3">{{ d.username }}</td>
              <td class="pr-3"><Badge :tono="d.use_tls ? 'verde' : 'gris'">{{ d.use_tls ? 'TLS' : 'plano' }}</Badge></td>
              <td class="pr-3"><Badge :valor="estado(d)" /></td>
              <td class="space-x-3 text-right" @click.stop>
                <button class="text-so-blue" title="Probar conexión" :disabled="probando === d.id" @click="probar(d)"><BoltIcon :class="['inline size-4', probando === d.id && 'animate-pulse']" /></button>
                <button class="text-slate-500" aria-label="Editar" @click="editar(d)"><PencilSquareIcon class="inline size-4" /></button>
                <button class="text-so-red" aria-label="Eliminar" @click="borrar(d)"><TrashIcon class="inline size-4" /></button>
              </td>
            </tr>
            <tr v-if="!store.lista.length"><td colspan="6" class="py-6 text-center text-slate-500">{{ store.loading ? 'Cargando…' : 'Aún no hay MikroTik. Agrega el primero con “Nuevo MikroTik”.' }}</td></tr>
          </tbody>
        </table>
      </div>
    </Panel>
    <MikrotikFormModal v-if="modal" :device="editando" @close="modal = false" @saved="guardado" />
  </div>
</template>
