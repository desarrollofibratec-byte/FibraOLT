<script setup lang="ts">
import { ref } from 'vue'
import { BuildingOffice2Icon, ServerStackIcon, SignalIcon, CubeIcon, ChevronRightIcon, QuestionMarkCircleIcon } from '@heroicons/vue/24/outline'
import OcupacionBar from './OcupacionBar.vue'
import type { Nodo } from '@/lib/infra-tipos'

const props = defineProps<{ nodo: Nodo; nivel: number; seleccionado: string | null; filtro: string }>()
const emit = defineEmits<{ select: [n: Nodo] }>()
const abierto = ref(props.nivel < 2)
const ICONO = { sitio: BuildingOffice2Icon, olt: ServerStackIcon, pon: SignalIcon, elemento: CubeIcon, sin_ubicar: QuestionMarkCircleIcon } as const
const coincide = (n: Nodo, f: string): boolean => !f || n.nombre.toLowerCase().includes(f) || n.hijos.some((h) => coincide(h, f))
const ETQ: Record<string, string> = { caja_nap: 'NAP', splitter: 'Splitter', manga: 'Manga', armario: 'Armario', poste: 'Poste', camara: 'Cámara', otro: 'Otro' }
</script>

<template>
  <li v-if="coincide(nodo, filtro)">
    <div :class="['flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-sm hover:bg-slate-50', seleccionado === nodo.id && 'bg-sky-50 ring-1 ring-sky-200']" :style="{ paddingLeft: `${nivel * 14 + 6}px` }" @click="emit('select', nodo)">
      <button v-if="nodo.hijos.length" class="text-slate-400" :aria-label="abierto ? 'Contraer' : 'Expandir'" @click.stop="abierto = !abierto"><ChevronRightIcon :class="['size-4 transition-transform', (abierto || !!filtro) && 'rotate-90']" /></button><span v-else class="w-4" />
      <component :is="ICONO[nodo.tipo]" class="size-4 shrink-0 text-slate-500" />
      <span class="truncate font-medium text-slate-800">{{ nodo.nombre }}</span>
      <small v-if="nodo.subtipo" class="text-slate-400">{{ ETQ[nodo.subtipo] ?? nodo.subtipo }}</small>
      <span v-if="nodo.estado === 'offline' || nodo.estado === 'inactivo'" class="rounded bg-so-red px-1 text-[10px] text-white">{{ nodo.estado }}</span>
      <span v-else-if="nodo.estado === 'online'" class="size-2 rounded-full bg-so-green" title="En línea" />
      <span class="ml-auto"><OcupacionBar v-if="nodo.ocupacion && nodo.ocupacion.capacidad" :usados="nodo.ocupacion.usados" :capacidad="nodo.ocupacion.capacidad" :nivel="nodo.ocupacion.nivel" :pct="nodo.ocupacion.pct" compacta />
        <small v-else-if="nodo.ocupacion" class="text-slate-400">{{ nodo.ocupacion.usados }} en uso</small></span>
    </div>
    <ul v-if="(abierto || filtro) && nodo.hijos.length">
      <TopoNodo v-for="h in nodo.hijos" :key="h.id" :nodo="h" :nivel="nivel + 1" :seleccionado="seleccionado" :filtro="filtro" @select="emit('select', $event)" />
    </ul>
  </li>
</template>
