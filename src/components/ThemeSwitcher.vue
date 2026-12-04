<script setup lang="ts">
import { ref } from 'vue'
import { CheckIcon, SwatchIcon } from '@heroicons/vue/24/outline'
import { useTema } from '@/composables/useTema'

const tema = useTema()
const abierto = ref(false)
</script>

<template>
  <div class="relative">
    <button type="button" data-tour="temas" class="flex h-10 items-center gap-1.5 rounded px-2.5 text-sm hover:bg-nav-hover hover:text-nav-hi" title="Cambiar el tema de color" aria-haspopup="true" :aria-expanded="abierto" @click="abierto = !abierto">
      <SwatchIcon class="size-6" /><span class="hidden xl:inline">Tema</span>
    </button>
    <div v-if="abierto" class="fixed inset-0 z-40" @click="abierto = false" />
    <div v-if="abierto" class="absolute right-0 top-12 z-50 w-[19rem] rounded-lg border border-slate-200 bg-white p-3 text-slate-700 shadow-2xl">
      <p class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Apariencia</p>
      <div class="grid grid-cols-2 gap-2">
        <button v-for="t in tema.temas" :key="t.id" type="button"
          :class="['group relative rounded-lg border p-2 text-left transition hover:border-so-blue', tema.actual.value === t.id ? 'border-so-blue ring-2 ring-so-blue/30' : 'border-slate-200']"
          @click="tema.elegir(t.id); abierto = false">
          <!-- Miniatura: barra superior, tarjeta y botón de acento -->
          <span class="block h-14 overflow-hidden rounded border border-black/10" :style="{ background: t.vista.page }">
            <span class="block h-3" :style="{ background: t.vista.nav }" />
            <span class="mx-2 mt-2 block h-6 rounded-sm" :style="{ background: t.vista.surface }">
              <span class="ml-1.5 mt-1.5 block h-1.5 w-8 rounded-full" :style="{ background: t.vista.accent }" />
            </span>
          </span>
          <span class="mt-1.5 flex items-center justify-between text-sm font-medium">{{ t.nombre }}
            <CheckIcon v-if="tema.actual.value === t.id" class="size-4 text-so-blue" />
          </span>
          <span class="block text-[11px] text-slate-500">{{ t.descripcion }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
