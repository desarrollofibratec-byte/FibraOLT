<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ArrowPathIcon, PlusIcon, TrashIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import AppModal from '@/components/ui/AppModal.vue'
import DynForm from '@/components/ui/DynForm.vue'
import DataTable from './DataTable.vue'
import { api } from '@/lib/api'
import type { CatalogTabDef } from '@/config/olt-brands'

const props = defineProps<{ oltId: string; def: CatalogTabDef }>()

const rows = ref<Record<string, unknown>[]>([])
const loading = ref(false)
const guardando = ref(false)
const error = ref('')
const info = ref('')
const modal = ref(false)

async function cargar() {
  loading.value = true; error.value = ''
  try { rows.value = await api<Record<string, unknown>[]>(`${props.def.base}/${props.oltId}`) }
  catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
onMounted(cargar)

async function crear(d: Record<string, unknown>) {
  guardando.value = true; error.value = ''
  try {
    await api(`${props.def.base}/${props.oltId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) })
    modal.value = false
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}
async function borrar(r: Record<string, unknown>) {
  if (!confirm('¿Eliminar? Si este catálogo está ligado a la OLT, también se ejecuta el borrado en el equipo.')) return
  error.value = ''
  try { await api(`${props.def.base}/${props.oltId}/${r.id}`, { method: 'DELETE' }); await cargar() }
  catch (e) { error.value = (e as Error).message }
}
async function sync() {
  loading.value = true; error.value = ''; info.value = ''
  try {
    const r = await api<Record<string, number>>(props.def.syncUrl!.replace('{oltId}', props.oltId), { method: 'POST' })
    info.value = `Sincronizado: ${Object.entries(r).map(([k, v]) => `${v} ${k}`).join(', ')}`
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
</script>

<template>
  <Panel :titulo="def.label">
    <template #acciones>
      <button v-if="def.syncUrl" class="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" :disabled="loading" @click="sync">
        <ArrowPathIcon :class="['size-4', loading && 'animate-spin']" /> Sincronizar desde la OLT
      </button>
      <button class="flex items-center gap-1 rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="modal = true"><PlusIcon class="size-4" /> Nuevo</button>
    </template>
    <p v-if="def.nota" class="mb-3 rounded bg-blue-50 px-3 py-2 text-xs text-blue-800">{{ def.nota }}</p>
    <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="mb-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{{ info }}</p>
    <DataTable :columns="def.columns" :rows="rows" :vacio="loading ? 'Cargando…' : 'Sin elementos.'">
      <template #acciones="{ row }"><button class="text-so-red" aria-label="Eliminar" @click="borrar(row)"><TrashIcon class="size-4" /></button></template>
    </DataTable>
    <AppModal v-if="modal" :titulo="`Nuevo — ${def.label}`" @close="modal = false">
      <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
      <DynForm :fields="def.fields" :olt-id="oltId" :loading="guardando" @submit="crear" @cancel="modal = false" />
    </AppModal>
  </Panel>
</template>
