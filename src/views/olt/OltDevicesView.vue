<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { PlusIcon, BoltIcon, TrashIcon, PencilSquareIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import OltDeviceFormModal from '@/components/olt/OltDeviceFormModal.vue'
import { api } from '@/lib/api'
import { BRANDS, type Brand } from '@/config/olt-brands'

const router = useRouter()
const olts = ref<Record<string, unknown>[]>([])
const loading = ref(false)
const error = ref('')
const info = ref('')
const modal = ref(false)
const editando = ref<Record<string, unknown> | null>(null)
const probando = ref<string | null>(null)

async function cargar() {
  loading.value = true; error.value = ''
  try { olts.value = await api('/olt-devices') } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
onMounted(cargar)

const abrir = (o: Record<string, unknown>) => router.push(`${BRANDS[o.brand as Brand].route}/${o.id}`)
function nuevo() { editando.value = null; modal.value = true }
function editar(o: Record<string, unknown>) { editando.value = o; modal.value = true }

async function probar(o: Record<string, unknown>) {
  probando.value = String(o.id); error.value = ''; info.value = ''
  try {
    const r = await api<{ ok: boolean; mensaje: string; ms: number }>(`/olt-devices/${o.id}/test`, { method: 'POST' })
    if (r.ok) info.value = `${o.nombre}: ${r.mensaje} (${r.ms} ms)`; else error.value = `${o.nombre}: ${r.mensaje}`
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { probando.value = null }
}
async function borrar(o: Record<string, unknown>) {
  if (!confirm(`¿Eliminar la OLT "${o.nombre}" y todo su inventario en caché?`)) return
  try { await api(`/olt-devices/${o.id}`, { method: 'DELETE' }); await cargar() } catch (e) { error.value = (e as Error).message }
}
const guardado = async () => { modal.value = false; await cargar() }
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">OLT <small class="text-base text-slate-500">Huawei · V-SOL · ZTE</small></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <span class="text-so-blue">OLT</span></p>
      </div>
      <button data-tour="nueva-olt" class="flex items-center gap-1 rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110" @click="nuevo"><PlusIcon class="size-4" /> Nueva OLT</button>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>

    <Panel>
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-2 pr-3">Nombre</th><th class="pr-3">Marca</th><th class="pr-3">Host</th><th class="pr-3">Zona</th><th class="pr-3">Conectividad</th><th /></tr></thead>
          <tbody>
            <tr v-for="o in olts" :key="o.id as string" class="cursor-pointer border-b border-slate-100 hover:bg-slate-50" @click="abrir(o)">
              <td class="py-2 pr-3 font-medium text-so-blue">{{ o.nombre }}</td>
              <td class="pr-3"><Badge tono="azul">{{ BRANDS[o.brand as Brand].label }}</Badge></td>
              <td class="pr-3 font-mono text-xs">{{ o.host }}:{{ o.ssh_port }}</td>
              <td class="pr-3">{{ o.zona ?? '—' }}</td>
              <td class="pr-3"><Badge :valor="o.last_test_ok == null ? 'sin probar' : o.last_test_ok ? 'online' : 'offline'" /></td>
              <td class="space-x-3 text-right" @click.stop>
                <button class="text-so-blue" title="Probar conexión SSH" :disabled="probando === o.id" @click="probar(o)"><BoltIcon :class="['inline size-4', probando === o.id && 'animate-pulse']" /></button>
                <button class="text-slate-500" aria-label="Editar" @click="editar(o)"><PencilSquareIcon class="inline size-4" /></button>
                <button class="text-so-red" aria-label="Eliminar" @click="borrar(o)"><TrashIcon class="inline size-4" /></button>
              </td>
            </tr>
            <tr v-if="!olts.length"><td colspan="6" class="py-6 text-center text-slate-500">{{ loading ? 'Cargando…' : 'Aún no hay OLTs. Agrega la primera con “Nueva OLT”.' }}</td></tr>
          </tbody>
        </table>
      </div>
    </Panel>
    <OltDeviceFormModal v-if="modal" :olt="editando" @close="modal = false" @saved="guardado" />
  </div>
</template>
