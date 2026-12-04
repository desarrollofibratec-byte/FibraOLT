<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ valor?: string | null; tono?: 'verde' | 'rojo' | 'amarillo' | 'azul' | 'gris' }>()
const auto = computed(() => {
  if (props.tono) return props.tono
  const v = (props.valor ?? '').toLowerCase()
  if (['online', 'activo', 'ok', 'up', 'active_normal', 'working'].includes(v)) return 'verde'
  if (['offline', 'cortado', 'failed', 'down', 'finalizado', 'retirado'].includes(v)) return 'rojo'
  if (['suspendido', 'warning'].includes(v)) return 'amarillo'
  if (['normal'].includes(v)) return 'azul'
  return 'gris'
})
const cls = { verde: 'bg-so-green', rojo: 'bg-so-red', amarillo: 'bg-so-amber', azul: 'bg-so-blue', gris: 'bg-slate-400' }
</script>

<template>
  <span :class="[cls[auto], 'inline-block rounded px-2 py-0.5 text-xs font-medium text-white']"><slot>{{ valor ?? '—' }}</slot></span>
</template>
