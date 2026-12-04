<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { buscarServidor, guardarServidor, probar } from '@/lib/servidor'

const emit = defineEmits<{ listo: [] }>()
const buscando = ref(false); const revisadas = ref(0); const error = ref(''); const manual = ref('http://')

async function auto() {
  buscando.value = true; error.value = ''; revisadas.value = 0
  const url = await buscarServidor((n) => { revisadas.value = n })
  buscando.value = false
  if (url) { guardarServidor(url); emit('listo') } else error.value = 'No se encontró el sistema en esta red. Verifica que estés en el mismo WiFi que el servidor o escribe la dirección a mano.'
}
async function usarManual() {
  error.value = ''; buscando.value = true
  const ok = await probar(manual.value, 4000); buscando.value = false
  if (ok) { guardarServidor(manual.value); emit('listo') } else error.value = 'Esa dirección no responde. Ejemplo: http://192.168.1.10:3000'
}
onMounted(auto)
</script>

<template>
  <div class="flex min-h-screen items-center justify-center bg-slate-100 p-4">
    <div class="w-full max-w-sm space-y-4 rounded bg-white p-5 shadow">
      <h1 class="text-lg font-semibold text-slate-800">Conectar con el servidor</h1>
      <p v-if="buscando" class="text-sm text-slate-600">Buscando el sistema en tu red… ({{ revisadas }}/254)</p>
      <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ error }}</p>
      <button class="w-full rounded bg-so-blue px-4 py-2 text-sm text-white disabled:opacity-60" :disabled="buscando" @click="auto">Buscar automáticamente</button>
      <div class="border-t pt-3">
        <label class="block text-sm font-medium text-slate-700">Dirección manual<input v-model="manual" class="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm" inputmode="url" /></label>
        <button class="mt-2 w-full rounded border border-slate-300 px-4 py-2 text-sm disabled:opacity-60" :disabled="buscando" @click="usarManual">Conectar</button>
      </div>
    </div>
  </div>
</template>
