<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { ExclamationTriangleIcon } from '@heroicons/vue/24/solid'
import { useRedStore, type EquipoRed } from '@/stores/red'
import { BRANDS, type Brand } from '@/config/olt-brands'
import { hace } from '@/lib/tiempo'

const red = useRedStore()
const destino = (e: EquipoRed) => (e.tipo === 'mikrotik' ? `/mikrotik/${e.id}` : `${BRANDS[(e.marca ?? 'huawei') as Brand].route}/${e.id}`)
</script>

<template>
  <!-- Visible en TODAS las pantallas mientras haya algún equipo sin respuesta -->
  <div v-if="red.caidos.length" role="alert" class="border-b border-red-700 bg-so-red px-4 py-2 text-sm text-white md:px-6">
    <div class="mx-auto flex max-w-[1500px] flex-wrap items-center gap-x-4 gap-y-1">
      <span class="flex items-center gap-2 font-semibold"><ExclamationTriangleIcon class="size-5" /> {{ red.caidos.length === 1 ? '1 equipo sin respuesta' : `${red.caidos.length} equipos sin respuesta` }}:</span>
      <RouterLink v-for="e in red.caidos" :key="`${e.tipo}${e.id}`" :to="destino(e)" class="rounded bg-white/15 px-2 py-0.5 hover:bg-white/25">
        <b>{{ e.tipo === 'olt' ? 'OLT' : 'MikroTik' }}</b> {{ e.nombre }} <span class="opacity-80">· caído {{ hace(e.desde) }}</span>
      </RouterLink>
    </div>
  </div>
</template>
