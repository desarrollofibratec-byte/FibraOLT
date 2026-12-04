<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { MagnifyingGlassIcon } from '@heroicons/vue/24/outline'
import AppModal from '@/components/ui/AppModal.vue'
import Badge from '@/components/ui/Badge.vue'
import { useClientesStore, type OntLibre } from '@/stores/clientes'

const props = defineProps<{ contratoId: string; numero: string }>()
const emit = defineEmits<{ close: []; done: [] }>()
const store = useClientesStore()
const q = ref('')
const lista = ref<OntLibre[]>([])
const cargando = ref(true)
const guardando = ref('')
const error = ref('')

async function buscar() {
  cargando.value = true; error.value = ''
  try { lista.value = await store.ontsLibres(q.value) } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}
let t: ReturnType<typeof setTimeout> | undefined
watch(q, () => { clearTimeout(t); t = setTimeout(buscar, 300) })
onMounted(buscar)

const clave = (o: OntLibre) => `${o.olt_id}/${o.frame}/${o.slot}/${o.port}/${o.ont_id}`
async function elegir(o: OntLibre) {
  guardando.value = clave(o); error.value = ''
  try { await store.vincularOnt(props.contratoId, o); emit('done') } catch (e) { error.value = (e as Error).message } finally { guardando.value = '' }
}
const dbm = (v: number | null) => (v == null ? '—' : `${v} dBm`)
</script>

<template>
  <AppModal :titulo="`Vincular ONU al contrato ${numero}`" ancho="max-w-3xl" @close="emit('close')">
    <p class="mb-3 text-sm text-slate-600">Elige la ONU instalada en casa del cliente. Solo aparecen las que aún no tienen contrato. ¿No la ves? Registra la ONU en la OLT y sincroniza la lista.</p>
    <div class="relative mb-3">
      <MagnifyingGlassIcon class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      <input v-model="q" class="w-full rounded border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-so-blue focus:outline-none" placeholder="Buscar por serial, descripción, OLT o puerto (0/1/6)…" autofocus />
    </div>
    <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
    <div class="max-h-96 overflow-auto rounded border border-slate-200">
      <table class="w-full text-sm">
        <thead class="sticky top-0 bg-slate-50"><tr class="text-left text-xs uppercase text-slate-500"><th class="px-3 py-2">Serial</th><th>Descripción</th><th>OLT · Puerto</th><th>Estado</th><th>Rx</th><th /></tr></thead>
        <tbody>
          <tr v-for="o in lista" :key="clave(o)" class="border-t border-slate-100 hover:bg-slate-50">
            <td class="px-3 py-2 font-mono text-xs">{{ o.serial ?? '—' }}</td>
            <td class="max-w-40 truncate">{{ o.descripcion ?? '—' }}</td>
            <td class="text-xs">{{ o.olt_nombre }} · {{ o.frame }}/{{ o.slot }}/{{ o.port }} #{{ o.ont_id }}</td>
            <td><Badge :valor="o.run_state" /></td>
            <td class="text-xs">{{ dbm(o.rx_power_dbm) }}</td>
            <td class="pr-3 text-right"><button class="rounded bg-so-blue px-3 py-1 text-xs text-white disabled:opacity-50" :disabled="!!guardando" @click="elegir(o)">{{ guardando === clave(o) ? 'Vinculando…' : 'Vincular' }}</button></td>
          </tr>
          <tr v-if="!lista.length"><td colspan="6" class="py-8 text-center text-slate-500">{{ cargando ? 'Buscando…' : 'No hay ONUs libres con ese criterio.' }}</td></tr>
        </tbody>
      </table>
    </div>
  </AppModal>
</template>
