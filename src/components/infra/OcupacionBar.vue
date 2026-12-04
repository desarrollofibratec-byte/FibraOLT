<script setup lang="ts">
import { computed } from 'vue'
// Barra de ocupación con color por nivel: verde < 70 %, ámbar 70–90 %, rojo ≥ 90 %.
const props = defineProps<{ usados: number; capacidad: number | null; nivel?: string; pct?: number | null; compacta?: boolean }>()
const pct = computed(() => props.pct ?? (props.capacidad ? Math.min(100, Math.round((props.usados / props.capacidad) * 1000) / 10) : null))
const color = computed(() => (props.nivel === 'lleno' || props.nivel === 'critico' ? 'bg-so-red' : props.nivel === 'alto' ? 'bg-so-amber' : props.nivel === 'sin_dato' ? 'bg-slate-300' : 'bg-so-green'))
</script>
<template>
  <div class="flex items-center gap-2" :title="capacidad ? `${usados} de ${capacidad} (${pct} %)` : `${usados} en uso, sin capacidad definida`">
    <div :class="['h-2 overflow-hidden rounded bg-slate-200', compacta ? 'w-16' : 'w-28']"><div :class="['h-full', color]" :style="{ width: `${Math.min(100, pct ?? 0)}%` }" /></div>
    <span class="whitespace-nowrap text-xs text-slate-600">{{ capacidad ? `${usados}/${capacidad}` : `${usados}` }}<template v-if="pct != null && !compacta"> · {{ pct }} %</template></span>
    <span v-if="nivel === 'lleno'" class="rounded bg-so-red px-1 text-[10px] font-semibold uppercase text-white">lleno</span>
  </div>
</template>
