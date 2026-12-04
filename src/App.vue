<script setup lang="ts">
import { ref } from 'vue'
import { RouterView } from 'vue-router'
import ServidorSetup from '@/components/ServidorSetup.vue'
import { servidorConfigurado } from '@/lib/servidor'

// En el APK, mientras no haya servidor guardado se muestra la pantalla de conexión (búsqueda automática en la red)
const configurado = ref(servidorConfigurado())
</script>

<template>
  <ServidorSetup v-if="!configurado" @listo="configurado = true" />
  <RouterView v-else />
</template>
