<script setup lang="ts">
import { computed, ref } from 'vue'
import { MapPinIcon } from '@heroicons/vue/24/outline'
import { api } from '@/lib/api'
import { TIPOS_ELEMENTO, type ElementoUso, type MapaPuertos } from '@/lib/infra-tipos'

// Caja/splitter y puerto físico al que está conectado el cliente (contrato).
const props = defineProps<{ contratoId: string; napId: string | null; napPuerto: number | null }>()
const emit = defineEmits<{ done: [] }>()
const abierto = ref(false); const cajas = ref<ElementoUso[]>([]); const mapa = ref<MapaPuertos | null>(null)
const sel = ref(''); const puerto = ref<number | ''>(''); const error = ref(''); const guardando = ref(false);

const elegibles = computed(() => cajas.value.filter((c) => c.activo && c.capacidad && (c.libres !== 0 || c.id === props.napId)))
async function abrir() {
  abierto.value = true; error.value = ''
  try {
    cajas.value = await api<ElementoUso[]>('/infra/elementos-uso')
    sel.value = props.napId ?? ''; puerto.value = props.napPuerto ?? ''
    if (sel.value) await cargarMapa()
  } catch (e) { error.value = (e as Error).message }
}
async function cargarMapa() { mapa.value = sel.value ? await api<MapaPuertos>(`/infra/elementos/${sel.value}/puertos`) : null; if (mapa.value && puerto.value === '') puerto.value = mapa.value.siguiente_libre ?? '' }
async function alElegir() { puerto.value = ''; error.value = ''; try { await cargarMapa() } catch (e) { error.value = (e as Error).message } }
const libres = computed(() => (mapa.value?.puertos ?? []).filter((p) => !p.contrato || p.contrato.id === props.contratoId))
async function guardar(quitar = false) {
  guardando.value = true; error.value = ''
  try {
    await api(`/infra/contratos/${props.contratoId}/nap`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(quitar ? { nap_id: null } : { nap_id: sel.value || null, nap_puerto: puerto.value === '' ? null : puerto.value }) })
    abierto.value = false; emit('done')
  } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}
</script>

<template>
  <div class="mt-2 text-xs">
    <p class="font-medium uppercase text-slate-500">Caja / puerto</p>
    <p v-if="napId" class="mt-0.5 text-sm">Puerto {{ napPuerto }} de la caja asignada <RouterLink :to="`/infraestructura/elementos/${napId}/editar`" class="text-so-blue hover:underline">ver</RouterLink></p>
    <p v-else class="mt-0.5 text-slate-500">Sin caja asignada</p>
    <button v-if="!abierto" class="mt-1 flex items-center gap-1 text-so-blue hover:underline" @click="abrir"><MapPinIcon class="size-3.5" /> {{ napId ? 'Cambiar caja / puerto' : 'Asignar caja y puerto' }}</button>
    <div v-else class="mt-1 space-y-2 rounded border border-slate-200 bg-white p-2">
      <select v-model="sel" class="w-full rounded border border-slate-300 px-2 py-1 text-sm" @change="alElegir">
        <option value="">— Seleccionar caja o splitter —</option>
        <option v-for="c in elegibles" :key="c.id" :value="c.id">{{ c.nombre }} ({{ TIPOS_ELEMENTO[c.tipo]?.label }} · {{ c.libres }} libres de {{ c.capacidad }}){{ c.padre ? ` ← ${c.padre}` : '' }}</option>
      </select>
      <select v-if="mapa" v-model="puerto" class="w-full rounded border border-slate-300 px-2 py-1 text-sm">
        <option value="">Primer puerto libre</option>
        <option v-for="p in libres" :key="p.puerto" :value="p.puerto">Puerto {{ p.puerto }}{{ p.contrato ? ' (actual)' : '' }}</option>
      </select>
      <p v-if="!elegibles.length" class="text-slate-500">No hay cajas con puertos libres. Crea una en Infraestructura → Topología.</p>
      <p v-if="error" class="text-so-red" role="alert">{{ error }}</p>
      <div class="flex gap-2">
        <button :disabled="guardando || !sel" class="rounded bg-so-blue px-3 py-1 text-white disabled:opacity-50" @click="guardar()">Guardar</button>
        <button v-if="napId" :disabled="guardando" class="rounded border border-so-red px-3 py-1 text-so-red" @click="guardar(true)">Quitar</button>
        <button class="rounded border border-slate-300 px-3 py-1" @click="abierto = false">Cancelar</button>
      </div>
    </div>
  </div>
</template>
