<script setup lang="ts">
import { reactive, ref, onMounted } from 'vue'
import { api } from '@/lib/api'
import type { Field } from './types'

const props = defineProps<{ fields: Field[]; oltId?: string; submitLabel?: string; loading?: boolean; initial?: Record<string, unknown> }>()
const emit = defineEmits<{ submit: [Record<string, unknown>]; cancel: [] }>()

const form = reactive<Record<string, unknown>>({})
for (const f of props.fields) form[f.key] = props.initial?.[f.key] ?? f.default ?? (f.type === 'checkbox' ? false : '')

const opciones = reactive<Record<string, { value: string | number; label: string }[]>>({})
const cargando = ref(false)

onMounted(async () => {
  cargando.value = true
  await Promise.all(props.fields.filter((f) => f.optionsUrl).map(async (f) => {
    try {
      const url = f.optionsUrl!.replace('{oltId}', props.oltId ?? '')
      const rows = await api<Record<string, unknown>[]>(url)
      opciones[f.key] = rows.map((r) => ({
        value: String(r[f.optionValue ?? 'id']),
        label: f.optionLabel ? f.optionLabel(r) : String(r.nombre ?? r.id),
      }))
    } catch { opciones[f.key] = [] }
  }))
  cargando.value = false
})

const visibles = () => props.fields.filter((f) => !f.showIf || f.showIf(form))
function enviar() {
  const out: Record<string, unknown> = {}
  for (const f of visibles()) {
    const v = form[f.key]
    if (v === '' && !f.required) continue
    out[f.key] = f.type === 'number' && v !== '' ? Number(v) : v
  }
  emit('submit', out)
}
const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
</script>

<template>
  <form class="space-y-3" @submit.prevent="enviar">
    <template v-for="f in visibles()" :key="f.key">
      <label v-if="f.type === 'checkbox'" class="flex items-center gap-2 text-sm text-slate-700">
        <input v-model="form[f.key]" type="checkbox" class="size-4 rounded" /> {{ f.label }}
      </label>
      <label v-else class="block text-sm font-medium text-slate-700">
        {{ f.label }} <span v-if="f.required" class="text-so-red">*</span>
        <select v-if="f.type === 'select'" v-model="form[f.key]" :required="f.required" :class="input">
          <option value="">{{ cargando && f.optionsUrl ? 'Cargando…' : '— Seleccionar —' }}</option>
          <option v-for="o in f.options ?? opciones[f.key] ?? []" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>
        <textarea v-else-if="f.type === 'textarea'" v-model="form[f.key] as string" rows="3" :class="input" />
        <input v-else v-model="form[f.key] as string" :type="f.type ?? 'text'" :required="f.required" :placeholder="f.placeholder"
          :min="f.min" :max="f.max" :step="f.type === 'number' ? 'any' : undefined" :class="input" autocomplete="off" />
        <span v-if="f.help" class="mt-0.5 block text-xs font-normal text-slate-500">{{ f.help }}</span>
      </label>
    </template>
    <div class="flex justify-end gap-2 pt-2">
      <button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50" @click="emit('cancel')">Cancelar</button>
      <button type="submit" :disabled="loading" class="rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60">
        {{ loading ? 'Procesando…' : (submitLabel ?? 'Guardar') }}
      </button>
    </div>
  </form>
</template>
