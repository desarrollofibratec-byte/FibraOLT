<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  serie: { t: string; in_mbps: number; out_mbps: number }[]
  /** Selector de rango opcional (TR-069); sin esto el gráfico se comporta como antes */
  rangos?: { value: string; label: string }[]
  rango?: string
}>()
const emit = defineEmits<{ 'update:rango': [string] }>()
const W = 600, H = 160, P = 24

const max = computed(() => Math.max(1, ...props.serie.flatMap((s) => [s.in_mbps, s.out_mbps])))
const puntos = (k: 'in_mbps' | 'out_mbps') =>
  props.serie.map((s, i) => `${P + (i / Math.max(1, props.serie.length - 1)) * (W - 2 * P)},${H - P - (s[k] / max.value) * (H - 2 * P)}`).join(' ')
</script>

<template>
  <div>
    <div v-if="rangos?.length" class="mb-2 flex gap-1">
      <button v-for="r in rangos" :key="r.value" type="button"
        :class="['rounded border px-2 py-0.5 text-xs', r.value === rango ? 'border-so-blue bg-so-blue text-white' : 'border-slate-300 text-slate-600 hover:bg-slate-50']"
        @click="emit('update:rango', r.value)">{{ r.label }}</button>
    </div>
    <svg v-if="serie.length > 1" :viewBox="`0 0 ${W} ${H}`" class="w-full" role="img" aria-label="Consumo de ancho de banda">
      <line :x1="P" :y1="H - P" :x2="W - P" :y2="H - P" class="stroke-slate-300" />
      <polyline :points="puntos('in_mbps')" fill="none" class="stroke-so-blue" stroke-width="2" />
      <polyline :points="puntos('out_mbps')" fill="none" class="stroke-so-green" stroke-width="2" />
      <text :x="P" y="12" font-size="10" class="fill-slate-500">{{ max.toFixed(1) }} Mbps</text>
    </svg>
    <p v-else class="py-6 text-center text-sm text-slate-500">Aún no hay suficientes muestras (se guarda una por minuto).</p>
    <p class="mt-1 flex gap-4 text-xs text-slate-500"><span class="text-so-blue">● Bajada</span><span class="text-so-green">● Subida</span></p>
  </div>
</template>
