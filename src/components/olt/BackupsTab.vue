<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ArrowDownTrayIcon, TrashIcon, PlusIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import DataTable from './DataTable.vue'
import { api } from '@/lib/api'
import { apiBase } from '@/lib/servidor'
import { supabase } from '@/lib/supabase'

// Compartido por OLT (/olt-backups/:oltId) y MikroTik (/mikrotik-backups/:deviceId)
const props = withDefaults(defineProps<{ oltId: string; base?: string; nombre?: string }>(), { base: '/olt-backups', nombre: 'config' })
const rows = ref<Record<string, unknown>[]>([])
const loading = ref(false)
const error = ref('')
const info = ref('')

async function cargar() {
  try { rows.value = await api(`${props.base}/${props.oltId}`) } catch (e) { error.value = (e as Error).message }
}
onMounted(cargar)

async function crear() {
  loading.value = true; error.value = ''; info.value = ''
  try {
    const r = await api<{ tamano_kb: number; created_at: string }>(`${props.base}/${props.oltId}`, { method: 'POST' })
    info.value = `Backup creado: ${r.tamano_kb} KB — ${new Date(r.created_at).toLocaleString('es-EC')}`
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
async function descargar(r: Record<string, unknown>) {
  error.value = ''
  const { data } = await supabase.auth.getSession()
  const res = await fetch(`${apiBase()}/api${props.base}/${props.oltId}/${r.id}/download`, { headers: { Authorization: `Bearer ${data.session?.access_token}` } })
  if (!res.ok) { error.value = 'No se pudo descargar'; return }
  // Usa el nombre que sugiere el servidor (equipo + fecha) y, si no llega, uno genérico
  const sugerido = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1]
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a'); a.href = url
  a.download = sugerido ?? `${props.nombre}-${String(r.created_at).slice(0, 10)}.txt`
  a.click(); URL.revokeObjectURL(url)
}
async function borrar(r: Record<string, unknown>) {
  if (!confirm('¿Eliminar este backup?')) return
  try { await api(`${props.base}/${props.oltId}/${r.id}`, { method: 'DELETE' }); await cargar() } catch (e) { error.value = (e as Error).message }
}
</script>

<template>
  <Panel titulo="Backups de configuración">
    <template #acciones>
      <button class="flex items-center gap-1 rounded bg-so-blue px-3 py-1.5 text-sm text-white disabled:opacity-60" :disabled="loading" @click="crear">
        <PlusIcon class="size-4" /> {{ loading ? 'Descargando configuración (puede tardar 30 s)…' : 'Crear backup' }}
      </button>
    </template>
    <p class="mb-3 rounded bg-blue-50 px-3 py-2 text-xs text-blue-800">Solo lectura: se pide la configuración actual al equipo y se guarda aquí como texto. No cambia nada en el equipo.</p>
    <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="mb-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{{ info }}</p>
    <DataTable :columns="[{ key: 'created_at', label: 'Fecha', render: (r) => new Date(String(r.created_at)).toLocaleString('es-EC') }, { key: 'tamano_kb', label: 'Tamaño (KB)' }]" :rows="rows" vacio="Sin backups.">
      <template #acciones="{ row }">
        <button class="mr-3 text-so-blue" aria-label="Descargar" @click="descargar(row)"><ArrowDownTrayIcon class="size-4" /></button>
        <button class="text-so-red" aria-label="Eliminar" @click="borrar(row)"><TrashIcon class="size-4" /></button>
      </template>
    </DataTable>
  </Panel>
</template>
