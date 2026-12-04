<script setup lang="ts">
import { RouterLink } from 'vue-router'
import {
  WrenchScrewdriverIcon, SignalIcon, SignalSlashIcon, ExclamationTriangleIcon, ArrowRightCircleIcon,
} from '@heroicons/vue/24/outline'

defineProps<{
  titulo: string
  valor: number | string
  detalle?: string
  to: string
  color: 'blue' | 'green' | 'red' | 'amber'
}>()

const colores = { blue: 'bg-so-blue', green: 'bg-so-green', red: 'bg-so-red', amber: 'bg-so-amber' }
const iconos = { blue: WrenchScrewdriverIcon, green: SignalIcon, red: SignalSlashIcon, amber: ExclamationTriangleIcon }
</script>

<template>
  <div :class="[colores[color], 'overflow-hidden rounded text-white shadow-sm']">
    <div class="relative p-4">
      <p class="text-4xl font-bold leading-none">{{ valor }}</p>
      <p class="mt-2 text-sm">{{ titulo }}</p>
      <p v-if="detalle" class="text-xs opacity-80">{{ detalle }}</p>
      <component :is="iconos[color]" class="absolute right-3 top-3 size-16 opacity-20" />
    </div>
    <RouterLink :to="to" class="flex items-center justify-center gap-1.5 bg-black/10 py-1.5 text-xs hover:bg-black/20">
      Más información <ArrowRightCircleIcon class="size-4" />
    </RouterLink>
  </div>
</template>
