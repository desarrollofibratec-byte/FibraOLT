<script setup lang="ts">
import { RouterLink } from 'vue-router'
const TABS = [
  { to: '/infraestructura', l: 'Mapa' }, { to: '/infraestructura/topologia', l: 'Topología' }, { to: '/infraestructura/diagrama', l: 'Diagrama' }, { to: '/infraestructura/olts', l: 'OLTs y puertos' },
  { to: '/infraestructura/sitios', l: 'Sitios y rutas' }, { to: '/inventario', l: 'Inventario' },
]
</script>
<template>
  <nav class="flex flex-wrap gap-1 border-b border-slate-300">
    <RouterLink v-for="t in TABS" :key="t.to" :to="t.to" exact-active-class="border-so-blue font-semibold text-so-blue"
      class="-mb-px border-b-2 border-transparent px-4 py-2 text-sm text-slate-500 hover:text-slate-800">{{ t.l }}</RouterLink>
  </nav>
</template>
