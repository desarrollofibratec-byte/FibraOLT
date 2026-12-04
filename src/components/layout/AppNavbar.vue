<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  ArrowRightOnRectangleIcon, BellIcon, ShieldCheckIcon, Bars3Icon, ChevronDownIcon, LockClosedIcon, QuestionMarkCircleIcon, UserCircleIcon, XMarkIcon,
} from '@heroicons/vue/24/outline'
import { useTour } from '@/composables/useTour'
import { BRAND } from '@/config/brand'
import logoOscuro from '@/assets/logo-oscuro.webp'
import logoClaro from '@/assets/logo-claro.webp'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import { MODULE_GROUPS } from '@/config/modules'
import { useAuthStore } from '@/stores/auth'
import { useRedStore } from '@/stores/red'
import { usePermisosStore } from '@/stores/permisos'
import { computed } from 'vue'

defineEmits<{ logout: [] }>()
const auth = useAuthStore()
const red = useRedStore()
const route = useRoute()
const permisos = usePermisosStore()
const grupos = computed(() => MODULE_GROUPS.map((g) => ({ ...g, modules: g.modules.filter((m) => permisos.puedeVerRuta(m.modulo)) })).filter((g) => g.modules.length))

const tour = useTour()
const openGroup = ref<string | null>(null)
const mobileOpen = ref(false)
const userOpen = ref(false)

function closeAll() {
  openGroup.value = null
  userOpen.value = false
  mobileOpen.value = false
}

// Resalta el grupo que contiene la ruta activa
const groupActive = (g: (typeof grupos.value)[number]) =>
  g.modules.some((m) => m.active && m.to === route.path)
</script>

<template>
  <header class="sticky top-0 z-40 border-b border-nav-line bg-nav text-nav-fg shadow-md">
    <div class="flex h-14 items-center gap-1 px-3 md:px-5">
      <RouterLink to="/" class="mr-4 flex items-center gap-2" @click="closeAll">
        <img :src="logoOscuro" :alt="BRAND.name" class="logo-v-oscuro h-10 w-auto drop-shadow-[0_2px_8px_rgba(0,0,0,.45)]" />
        <img :src="logoClaro" :alt="BRAND.name" class="logo-v-claro h-10 w-auto" />
      </RouterLink>

      <!-- Escritorio -->
      <nav class="hidden flex-1 items-center md:flex" aria-label="Módulos" data-tour="nav">
        <div v-for="g in grupos" :key="g.title" class="relative">
          <!-- Grupo con un solo módulo activo: enlace directo -->
          <button type="button"
            :class="['flex h-14 items-center gap-1 px-3.5 text-sm transition hover:bg-nav-hover hover:text-nav-hi',
              (groupActive(g) || openGroup === g.title) && 'bg-nav-hover text-nav-hi']"
            @click="openGroup = openGroup === g.title ? null : g.title">
            {{ g.title }}
            <ChevronDownIcon class="size-3.5" />
          </button>
          <div v-if="openGroup === g.title" class="absolute left-0 top-14 z-50 min-w-60 border-t-2 border-so-blue bg-white py-1 text-sm shadow-xl">
            <template v-for="m in g.modules" :key="m.label">
              <RouterLink v-if="m.active" :to="m.to" class="flex items-center gap-3 px-4 py-2 text-slate-700 hover:bg-slate-100" @click="closeAll">
                <component :is="m.icon" class="size-4 text-so-blue" /> {{ m.label }}
              </RouterLink>
              <div v-else role="link" aria-disabled="true" title="Próximamente"
                class="flex cursor-not-allowed select-none items-center gap-3 px-4 py-2 text-slate-400 opacity-60">
                <component :is="m.icon" class="size-4" />
                <span class="flex-1">{{ m.label }}</span>
                <LockClosedIcon class="size-3.5" aria-label="Próximamente" />
              </div>
            </template>
          </div>
        </div>
      </nav>

      <div class="flex-1 md:hidden" />

      <ThemeSwitcher />

      <!-- Guía del sistema -->
      <button type="button" data-tour="guia" class="flex h-10 items-center gap-1.5 rounded px-2.5 text-sm hover:bg-nav-hover hover:text-nav-hi" title="Recorrido guiado por el sistema" @click="closeAll(); tour.iniciar()">
        <QuestionMarkCircleIcon class="size-6" /><span class="hidden lg:inline">Guía</span>
      </button>

      <!-- Campana de alertas de red -->
      <RouterLink to="/" data-tour="campana" class="relative grid size-10 place-items-center rounded hover:bg-nav-hover" :title="red.caidos.length ? `${red.caidos.length} equipo(s) sin respuesta` : 'Red sin alertas'" aria-label="Alertas de red" @click="closeAll">
        <BellIcon :class="['size-6', red.caidos.length && 'text-red-300']" />
        <span v-if="red.caidos.length" class="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-so-red px-1 text-[10px] font-bold leading-4 text-white">{{ red.caidos.length }}</span>
      </RouterLink>

      <!-- Usuario -->
      <div class="relative">
        <button type="button" data-tour="usuario" class="flex h-14 items-center gap-2 px-3 text-sm hover:bg-nav-hover hover:text-nav-hi" @click="userOpen = !userOpen; openGroup = null">
          <UserCircleIcon class="size-6" />
          <span class="hidden max-w-44 truncate lg:inline">{{ auth.email }}</span>
          <ChevronDownIcon class="size-3.5" />
        </button>
        <div v-if="userOpen" class="absolute right-0 top-14 z-50 w-56 border-t-2 border-so-blue bg-white py-1 text-sm text-slate-700 shadow-xl">
          <p class="truncate border-b border-slate-100 px-4 py-2 text-xs text-slate-500">{{ auth.email }}</p>
          <RouterLink to="/seguridad" class="flex w-full items-center gap-3 px-4 py-2 hover:bg-slate-100" @click="closeAll"><ShieldCheckIcon class="size-4 text-so-blue" /> Seguridad (2 pasos)</RouterLink>
          <button class="flex w-full items-center gap-3 px-4 py-2 hover:bg-slate-100" @click="closeAll(); $emit('logout')">
            <ArrowRightOnRectangleIcon class="size-4 text-so-red" /> Cerrar sesión
          </button>
        </div>
      </div>

      <button class="grid size-10 place-items-center md:hidden" aria-label="Menú" @click="mobileOpen = !mobileOpen">
        <XMarkIcon v-if="mobileOpen" class="size-6" />
        <Bars3Icon v-else class="size-6" />
      </button>
    </div>

    <!-- Móvil -->
    <nav v-if="mobileOpen" class="max-h-[calc(100vh-3.5rem)] overflow-y-auto border-t border-nav-line bg-nav md:hidden" aria-label="Módulos">
      <div v-for="g in grupos" :key="g.title" class="py-1">
        <p class="px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{{ g.title }}</p>
        <template v-for="m in g.modules" :key="m.label">
          <RouterLink v-if="m.active" :to="m.to" class="flex items-center gap-3 px-4 py-2 text-sm hover:bg-nav-hover" @click="closeAll">
            <component :is="m.icon" class="size-5" /> {{ m.label }}
          </RouterLink>
          <div v-else class="flex cursor-not-allowed items-center gap-3 px-4 py-2 text-sm opacity-45" aria-disabled="true">
            <component :is="m.icon" class="size-5" />
            <span class="flex-1">{{ m.label }}</span>
            <LockClosedIcon class="size-3.5" />
          </div>
        </template>
      </div>
    </nav>

    <!-- Cierra los menús al hacer clic fuera -->
    <div v-if="openGroup || userOpen" class="fixed inset-0 z-40" @click="closeAll" />
  </header>
</template>
