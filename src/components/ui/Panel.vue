<script setup lang="ts">
defineProps<{ titulo?: string }>()
</script>

<template>
  <section class="rounded border-t-2 border-so-blue bg-white shadow-sm">
    <header v-if="titulo || $slots.acciones" class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
      <h2 class="text-base font-semibold text-slate-700">{{ titulo }}</h2>
      <div class="flex flex-wrap items-center gap-2"><slot name="acciones" /></div>
    </header>
    <div class="p-4"><slot /></div>
  </section>
</template>
