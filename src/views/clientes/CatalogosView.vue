<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { TrashIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import AppModal from '@/components/ui/AppModal.vue'
import DynForm from '@/components/ui/DynForm.vue'
import Badge from '@/components/ui/Badge.vue'
import type { Field } from '@/components/ui/types'
import { api } from '@/lib/api'
import { useCatalogosStore } from '@/stores/catalogos'

const catalogos = useCatalogosStore()
const modal = ref<'zona' | 'plan' | null>(null)
const error = ref('')
const loading = ref(false)

const campos = computed<Field[]>(() => modal.value === 'zona'
  ? [{ key: 'nombre', label: 'Nombre', required: true }, { key: 'descripcion', label: 'Descripción' }]
  : [
    { key: 'nombre', label: 'Nombre del plan', required: true, placeholder: 'Plan 50M' },
    { key: 'velocidad_bajada_mbps', label: 'Bajada (Mbps)', type: 'number', required: true },
    { key: 'velocidad_subida_mbps', label: 'Subida (Mbps)', type: 'number', required: true },
    { key: 'precio_mensual', label: 'Precio mensual ($)', type: 'number', required: true },
    { key: 'activo', label: 'Activo', type: 'checkbox', default: true },
  ])

onMounted(() => catalogos.ensureLoaded().catch((e) => { error.value = (e as Error).message }))

async function guardar(d: Record<string, unknown>) {
  loading.value = true; error.value = ''
  try {
    await api(modal.value === 'zona' ? '/catalogos/zonas' : '/catalogos/planes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) })
    modal.value = null
    await catalogos.recargar()
  } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
async function borrar(tipo: 'zonas' | 'planes', id: string) {
  if (!confirm('¿Eliminar este elemento?')) return
  try { await api(`/catalogos/${tipo}/${id}`, { method: 'DELETE' }); await catalogos.recargar() } catch (e) { error.value = (e as Error).message }
}
</script>

<template>
  <div class="space-y-4">
    <header>
      <h1 class="text-2xl font-light text-slate-800">Zonas y planes</h1>
      <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/clientes" class="text-so-blue">Clientes</RouterLink> / Catálogos</p>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <div class="grid gap-4 lg:grid-cols-2">
      <Panel titulo="Zonas">
        <template #acciones><button class="rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="modal = 'zona'">Nueva zona</button></template>
        <ul class="divide-y divide-slate-100 text-sm">
          <li v-for="z in catalogos.zonas" :key="z.id" class="flex items-center justify-between py-2">
            <span>{{ z.nombre }} <small class="text-slate-400">{{ z.descripcion }}</small></span>
            <button class="text-so-red" aria-label="Eliminar" @click="borrar('zonas', z.id)"><TrashIcon class="size-4" /></button>
          </li>
          <li v-if="!catalogos.zonas.length" class="py-3 text-slate-500">Sin zonas.</li>
        </ul>
      </Panel>
      <Panel titulo="Planes">
        <template #acciones><button class="rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="modal = 'plan'">Nuevo plan</button></template>
        <ul class="divide-y divide-slate-100 text-sm">
          <li v-for="p in catalogos.planes" :key="p.id" class="flex items-center justify-between py-2">
            <span>{{ p.nombre }} <small class="text-slate-500">{{ p.velocidad_bajada_mbps }}/{{ p.velocidad_subida_mbps }} Mbps · ${{ p.precio_mensual }}</small> <Badge v-if="!p.activo" tono="gris">inactivo</Badge></span>
            <button class="text-so-red" aria-label="Eliminar" @click="borrar('planes', p.id)"><TrashIcon class="size-4" /></button>
          </li>
          <li v-if="!catalogos.planes.length" class="py-3 text-slate-500">Sin planes.</li>
        </ul>
      </Panel>
    </div>

    <AppModal v-if="modal" :titulo="modal === 'zona' ? 'Nueva zona' : 'Nuevo plan'" @close="modal = null">
      <DynForm :fields="campos" :loading="loading" @submit="guardar" @cancel="modal = null" />
    </AppModal>
  </div>
</template>
