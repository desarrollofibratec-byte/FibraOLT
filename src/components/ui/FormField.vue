<script setup lang="ts">
// Etiqueta + control + ayuda/error de un campo de formulario. El control va en el slot (usa `inputClass` para el estilo).
defineProps<{ label: string; required?: boolean; error?: string; help?: string; span?: 1 | 2 | 3 }>()
</script>

<template>
  <div :class="[span === 3 ? 'md:col-span-2 lg:col-span-3' : span === 2 ? 'md:col-span-2' : '']">
    <label class="block text-sm font-medium text-slate-700">
      {{ label }} <span v-if="required" class="text-so-red" aria-hidden="true">*</span>
      <slot />
    </label>
    <p v-if="error" class="mt-1 text-xs text-so-red" role="alert">{{ error }}</p>
    <p v-else-if="help" class="mt-1 text-xs text-slate-500">{{ help }}</p>
  </div>
</template>
