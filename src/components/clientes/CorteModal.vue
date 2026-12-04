<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ExclamationTriangleIcon } from '@heroicons/vue/24/outline'
import AppModal from '@/components/ui/AppModal.vue'
import { useClientesStore, type Contrato } from '@/stores/clientes'

const props = defineProps<{ contrato: Contrato; accion: 'cortar' | 'reconectar' }>()
const emit = defineEmits<{ close: []; done: [mensaje: string] }>()
const store = useClientesStore()

const motivos = ref<string[]>([])
const motivo = ref('Mora de pago')
const detalle = ref('')
const usarOlt = ref(true)
const usarMk = ref(true)
const enviando = ref(false)
const error = ref('')

const hayOnt = computed(() => !!props.contrato.ont)
const hayRouter = computed(() => !!props.contrato.ip_servicio && !!props.contrato.mikrotik_device_id)
const cortando = computed(() => props.accion === 'cortar')
onMounted(async () => { motivos.value = (await store.opcionesCorte().catch(() => ({ motivos: [] as string[] }))).motivos })

async function confirmar() {
  enviando.value = true; error.value = ''
  try {
    if (cortando.value) {
      const metodos = [...(hayOnt.value && usarOlt.value ? ['olt'] : []), ...(hayRouter.value && usarMk.value ? ['mikrotik'] : [])]
      if (!metodos.length) throw new Error('Elige al menos una forma de cortar')
      const r = await store.cortar(props.contrato.id, [motivo.value, detalle.value].filter(Boolean).join(' — '), metodos)
      emit('done', r.mensaje)
    } else emit('done', (await store.reconectar(props.contrato.id)).mensaje)
  } catch (e) { error.value = (e as Error).message } finally { enviando.value = false }
}
</script>

<template>
  <AppModal :titulo="cortando ? `Cortar servicio — ${contrato.numero}` : `Reconectar servicio — ${contrato.numero}`" @close="emit('close')">
    <div class="space-y-4 text-sm">
      <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-red-700">{{ error }}</p>

      <template v-if="cortando">
        <p v-if="!hayOnt && !hayRouter" class="flex gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-800"><ExclamationTriangleIcon class="size-5 shrink-0" />Este contrato no tiene ONU vinculada ni IP de servicio, así que no hay nada que cortar en la red. Vincula la ONU primero.</p>
        <template v-else>
          <p class="text-slate-600">El cliente se quedará sin internet hasta que lo reconectes. Los datos de la ONU se conservan.</p>
          <fieldset class="space-y-2">
            <legend class="mb-1 text-xs font-medium uppercase text-slate-500">Cómo cortar</legend>
            <label class="flex items-start gap-2" :class="!hayOnt && 'opacity-50'"><input v-model="usarOlt" type="checkbox" :disabled="!hayOnt" class="mt-0.5" />
              <span><b>Apagar la ONU en la OLT</b><br /><span class="text-xs text-slate-500">{{ hayOnt ? 'Corta el enlace de fibra del cliente. Es el corte más firme.' : 'No disponible: no hay ONU vinculada.' }}</span></span></label>
            <label class="flex items-start gap-2" :class="!hayRouter && 'opacity-50'"><input v-model="usarMk" type="checkbox" :disabled="!hayRouter" class="mt-0.5" />
              <span><b>Bloquear la IP en MikroTik</b><br /><span class="text-xs text-slate-500">{{ hayRouter ? `Bloquea ${contrato.ip_servicio} en el router.` : 'No disponible: configura la IP de servicio y el router del contrato.' }}</span></span></label>
          </fieldset>
          <label class="block text-xs font-medium uppercase text-slate-500">Motivo
            <select v-model="motivo" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm normal-case"><option v-for="m in motivos" :key="m">{{ m }}</option></select>
          </label>
          <label class="block text-xs font-medium uppercase text-slate-500">Nota (opcional)
            <input v-model="detalle" maxlength="120" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm normal-case" placeholder="Ej. 2 facturas vencidas" />
          </label>
        </template>
      </template>
      <p v-else class="text-slate-600">Se encenderá la ONU y/o se quitará el bloqueo, tal como se cortó. El contrato volverá a <b>activo</b>.</p>

      <div class="flex justify-end gap-2 pt-1">
        <button class="rounded border px-4 py-2" @click="emit('close')">Cancelar</button>
        <button :class="['rounded px-4 py-2 font-medium text-white disabled:opacity-50', cortando ? 'bg-so-red' : 'bg-so-green']" :disabled="enviando || (cortando && !hayOnt && !hayRouter)" @click="confirmar">
          {{ enviando ? 'Aplicando en la red…' : cortando ? 'Cortar servicio' : 'Reconectar' }}
        </button>
      </div>
    </div>
  </AppModal>
</template>
