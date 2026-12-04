<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { RouterView, useRouter } from 'vue-router'
import RedAlertBanner from '@/components/RedAlertBanner.vue'
import { useRedStore } from '@/stores/red'
import AppNavbar from './AppNavbar.vue'
import TourGuide from '@/components/TourGuide.vue'
import { useTour } from '@/composables/useTour'
import { useTema } from '@/composables/useTema'
import { BRAND } from '@/config/brand'
import { useAuthStore } from '@/stores/auth'
import { usePermisosStore } from '@/stores/permisos'

const auth = useAuthStore()
const router = useRouter()
const red = useRedStore()
// Monitoreo de equipos en TODAS las pantallas (banner + campana + aviso del navegador)
const tour = useTour()
onMounted(() => {
  red.start()
  useTema().desdePerfil(auth.session?.user.user_metadata) // el tema elegido viaja con la cuenta
  // Primera vez en este navegador: se ofrece el recorrido (se puede repetir con el botón «Guía»)
  if (tour.primeraVez()) setTimeout(() => tour.iniciar(), 800)
})
onUnmounted(() => red.stop())

async function salir() {
  usePermisosStore().limpiar()
  await auth.logout()
  await router.push({ name: 'login' })
}
</script>

<template>
  <div class="flex min-h-screen flex-col">
    <AppNavbar @logout="salir" />
    <RedAlertBanner />
    <main class="mx-auto w-full max-w-[1500px] flex-1 p-4 md:p-6">
      <RouterView />
    </main>
    <TourGuide />
    <footer class="border-t border-slate-300 bg-white px-6 py-3 text-xs text-slate-500">
      Derechos reservados {{ BRAND.company }} {{ new Date().getFullYear() }}
    </footer>
  </div>
</template>
