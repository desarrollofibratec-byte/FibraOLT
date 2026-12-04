<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ArrowPathIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import DataTable from './DataTable.vue'
import { api } from '@/lib/api'
import type { ReadTabDef } from '@/config/olt-brands'

const props = defineProps<{ oltId: string; def: ReadTabDef }>()

const rows = ref<Record<string, unknown>[]>([])
const crudo = ref('')
const verCrudo = ref(false)
const param = ref(props.def.param?.default ?? 0)
const loading = ref(false)
const error = ref('')

// Lectura EN VIVO por SSH (puede tardar 0.3-1 s)
async function cargar() {
  loading.value = true; error.value = ''
  try {
    const url = props.def.url.replace('{oltId}', props.oltId).replace('{param}', String(param.value))
    const r = await api<{ filas: Record<string, unknown>[]; crudo: string }>(url)
    rows.value = r.filas; crudo.value = r.crudo
  } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
onMounted(cargar)
</script>

<template>
  <Panel :titulo="def.label">
    <template #acciones>
      <label v-if="def.param" class="flex items-center gap-1 text-xs text-slate-500">{{ def.param.label }}
        <input v-model.number="param" type="number" min="0" class="w-16 rounded border border-slate-300 px-2 py-1 text-sm" />
      </label>
      <button class="text-xs text-slate-500 hover:text-so-blue" @click="verCrudo = !verCrudo">{{ verCrudo ? 'Ver tabla' : 'Ver salida cruda' }}</button>
      <button class="flex items-center gap-1 rounded bg-so-blue px-3 py-1.5 text-sm text-white disabled:opacity-60" :disabled="loading" @click="cargar">
        <ArrowPathIcon :class="['size-4', loading && 'animate-spin']" /> Consultar
      </button>
    </template>
    <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
    <pre v-if="verCrudo" class="max-h-96 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{{ crudo || '(vacío)' }}</pre>
    <DataTable v-else :columns="def.columns" :rows="rows" :vacio="loading ? 'Consultando la OLT…' : 'Sin datos (prueba «Ver salida cruda» si el formato del equipo difiere).'" />
  </Panel>
</template>
