<script setup lang="ts">
import { XMarkIcon } from '@heroicons/vue/24/outline'
defineProps<{ titulo: string; ancho?: string }>()
defineEmits<{ close: [] }>()
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 sm:items-center" @mousedown.self="$emit('close')">
    <div :class="['w-full rounded bg-white shadow-xl', ancho ?? 'max-w-lg']" role="dialog" aria-modal="true">
      <header class="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <h3 class="font-semibold text-slate-800">{{ titulo }}</h3>
        <button class="text-slate-400 hover:text-slate-700" aria-label="Cerrar" @click="$emit('close')"><XMarkIcon class="size-5" /></button>
      </header>
      <div class="p-4"><slot /></div>
    </div>
  </div>
</template>
