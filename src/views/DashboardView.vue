<script setup lang="ts">
import { onMounted, onUnmounted, computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowPathIcon } from '@heroicons/vue/24/outline'
import KpiPanel from '@/components/KpiPanel.vue'
import { useDashboardStore } from '@/stores/dashboard'
import { useRedStore, type EquipoRed } from '@/stores/red'
import { BRANDS, type Brand } from '@/config/olt-brands'
import { hace } from '@/lib/tiempo'

const store = useDashboardStore()
onMounted(() => store.startAutoRefresh())
onUnmounted(() => store.stopAutoRefresh())

const d = computed(() => store.data)
const red = useRedStore()
const destino = (e: EquipoRed) => (e.tipo === 'mikrotik' ? `/mikrotik/${e.id}` : `${BRANDS[(e.marca ?? 'huawei') as Brand].route}/${e.id}`)
const punto = { online: 'bg-so-green', offline: 'bg-so-red animate-pulse', desconocido: 'bg-slate-400' }
const texto = { online: 'En línea', offline: 'Sin respuesta', desconocido: 'Sin comprobar' }
const hora = (iso: string) => new Date(iso).toLocaleString('es-EC', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

const resumen = computed(() => [
  { label: 'Clientes activos', valor: d.value?.clientes.activos ?? 0, to: '/clientes?estado=activo', cls: 'text-emerald-600' },
  { label: 'Suspendidos', valor: d.value?.clientes.suspendidos ?? 0, to: '/clientes?estado=suspendido', cls: 'text-amber-600' },
  { label: 'Cortados', valor: d.value?.clientes.cortados ?? 0, to: '/clientes?estado=cortado', cls: 'text-red-600' },
  { label: 'Contratos activos', valor: d.value?.contratos.activos ?? 0, to: '/clientes', cls: 'text-blue-600' },
])

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-EC', { day: '2-digit', month: 'short' })
</script>

<template>
  <div class="space-y-5">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">Dashboard <small class="text-base text-slate-500">Panel de control</small></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <span class="text-so-blue">Dashboard</span></p>
      </div>
      <div class="flex items-center gap-3 text-xs text-slate-500">
        <span>Próximo refresco en {{ store.secondsLeft }}s</span>
        <button class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          :disabled="store.loading" @click="store.fetchDashboard()">
          <ArrowPathIcon :class="['size-4', store.loading && 'animate-spin']" /> Refrescar
        </button>
      </div>
    </header>

    <p v-if="store.error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
      No se pudo cargar el dashboard: {{ store.error }}
    </p>

    <!-- KPIs de color sólido -->
    <section data-tour="dash-resumen" class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <KpiPanel titulo="Contratos por instalar" :valor="d?.contratos.por_instalar ?? 0" detalle="sin ONT asignada" to="/clientes" color="blue" />
      <KpiPanel titulo="ONTs online" :valor="d?.red.onts.online ?? 0" to="/olt" color="green" />
      <KpiPanel titulo="ONTs offline" :valor="d?.red.onts.offline ?? 0" to="/olt" color="red" />
      <KpiPanel titulo="Señal baja" :valor="d?.red.onts.senal_baja ?? 0" detalle="fuera de -27..-8 dBm" to="/olt" color="amber" />
    </section>

    <!-- Estado de la red: OLT y MikroTik (comprobación cada 30 s) -->
    <section data-tour="dash-red" class="rounded border-t-2 bg-white shadow-sm" :class="red.caidos.length ? 'border-so-red' : 'border-so-green'">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
        <h2 class="text-base font-semibold text-slate-700">Estado de la red <small class="font-normal text-slate-400">OLT y MikroTik</small></h2>
        <div class="flex flex-wrap items-center gap-1.5 text-xs">
          <span class="rounded bg-so-green px-2 py-0.5 text-white">{{ red.data?.resumen.online ?? 0 }} en línea</span>
          <span class="rounded bg-so-red px-2 py-0.5 text-white">{{ red.data?.resumen.offline ?? 0 }} caídos</span>
          <span v-if="red.data?.resumen.desconocido" class="rounded bg-slate-400 px-2 py-0.5 text-white">{{ red.data.resumen.desconocido }} sin comprobar</span>
          <button v-if="red.permiso === 'default'" class="rounded border border-slate-300 px-2 py-0.5 text-slate-600 hover:bg-slate-50" @click="red.pedirPermiso()">🔔 Activar avisos del navegador</button>
        </div>
      </div>
      <p v-if="red.error" class="m-4 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">No se pudo consultar el estado de la red: {{ red.error }}</p>
      <div v-if="red.data?.equipos.length" class="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <RouterLink v-for="e in red.data.equipos" :key="e.tipo + e.id" :to="destino(e)"
          :class="['block rounded border-l-4 p-3 text-sm transition hover:shadow-md', e.estado === 'offline' ? 'border-so-red bg-red-50' : e.estado === 'online' ? 'border-so-green bg-white' : 'border-slate-300 bg-slate-50']">
          <div class="flex items-center gap-2">
            <span :class="['size-2.5 shrink-0 rounded-full', punto[e.estado]]" />
            <span class="truncate font-semibold text-slate-800">{{ e.nombre }}</span>
          </div>
          <p class="mt-1 text-xs text-slate-500">{{ e.tipo === 'olt' ? 'OLT ' + BRANDS[(e.marca ?? 'huawei') as Brand].label : 'MikroTik' }} · <span class="font-mono">{{ e.host }}</span></p>
          <p :class="['mt-1 text-xs font-medium', e.estado === 'offline' ? 'text-so-red' : e.estado === 'online' ? 'text-emerald-700' : 'text-slate-500']">
            {{ texto[e.estado] }}<template v-if="e.desde && e.estado !== 'desconocido'"> · {{ hace(e.desde) }}</template>
          </p>
          <p v-if="e.estado === 'offline' && e.error" class="mt-1 truncate text-[11px] text-red-700" :title="e.error">{{ e.error }}</p>
        </RouterLink>
      </div>
      <p v-else-if="!red.error" class="p-4 text-sm text-slate-500">Aún no hay equipos registrados. Agrega una OLT o un MikroTik para monitorearlos.</p>
      <div v-if="red.data?.eventos.length" class="border-t border-slate-100 px-4 py-3">
        <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Últimas alertas</h3>
        <ul class="divide-y divide-slate-100 text-sm">
          <li v-for="ev in red.data.eventos.slice(0, 6)" :key="ev.id" class="flex flex-wrap items-center gap-x-3 py-1.5">
            <span :class="['rounded px-2 py-0.5 text-xs font-medium text-white', ev.evento === 'caida' ? 'bg-so-red' : 'bg-so-green']">{{ ev.evento === 'caida' ? 'Caída' : 'Recuperado' }}</span>
            <span class="font-medium">{{ ev.tipo === 'olt' ? 'OLT' : 'MikroTik' }} {{ ev.nombre }}</span>
            <span class="truncate text-xs text-slate-500">{{ ev.detalle }}</span>
            <span class="ml-auto text-xs text-slate-400">{{ hora(ev.created_at) }}</span>
          </li>
        </ul>
      </div>
    </section>

    <!-- Resumen de clientes -->
    <section class="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <RouterLink v-for="r in resumen" :key="r.label" :to="r.to"
        class="rounded border-t-2 border-so-blue bg-white p-4 shadow-sm transition hover:shadow-md">
        <p class="text-xs font-semibold uppercase tracking-wide text-slate-500">{{ r.label }}</p>
        <p :class="['mt-1 text-3xl font-bold', r.cls]">{{ r.valor }}</p>
      </RouterLink>
    </section>

    <!-- Contenido 2/3 + 1/3 -->
    <section class="grid gap-4 lg:grid-cols-3">
      <div class="space-y-4 lg:col-span-2">
        <div class="rounded border-t-2 border-so-blue bg-white shadow-sm">
          <h2 class="border-b border-slate-200 px-4 py-2.5 text-base font-semibold text-slate-700">Soporte</h2>
          <p class="p-4 text-sm text-slate-500">Módulo de tickets aún no implementado (Fase 12 del roadmap).</p>
        </div>
        <div class="rounded border-t-2 border-so-blue bg-white shadow-sm">
          <h2 class="border-b border-slate-200 px-4 py-2.5 text-base font-semibold text-slate-700">Facturación del mes</h2>
          <p class="p-4 text-sm text-slate-500">Módulo de facturación electrónica aún no implementado (Fase 8 del roadmap).</p>
        </div>
        <div class="rounded border-t-2 border-so-blue bg-white shadow-sm">
          <h2 class="border-b border-slate-200 px-4 py-2.5 text-base font-semibold text-slate-700">Ingresos últimos 6 meses</h2>
          <p class="p-4 text-sm text-slate-500">Disponible cuando exista facturación.</p>
        </div>
      </div>

      <div class="space-y-4">
        <div class="rounded border-t-2 border-so-blue bg-white shadow-sm">
          <h2 class="border-b border-slate-200 px-4 py-2.5 text-base font-semibold text-slate-700">Clientes recientes</h2>
          <ul v-if="d?.clientes.recientes.length" class="divide-y divide-slate-100 px-4">
            <li v-for="c in d.clientes.recientes" :key="c.id" class="flex justify-between py-2 text-sm">
              <span class="truncate">{{ c.nombre_completo }}</span>
              <span class="text-slate-400">{{ fecha(c.created_at) }}</span>
            </li>
          </ul>
          <p v-else class="p-4 text-sm text-slate-500">Aún no hay clientes.</p>
        </div>
      </div>
    </section>

    <!-- Accesos rápidos -->
    <section class="flex flex-wrap gap-2">
      <RouterLink to="/clientes" class="rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110">Nuevo cliente</RouterLink>
      <RouterLink to="/olt" class="rounded bg-so-blue px-4 py-2 text-sm font-medium text-white hover:brightness-110">Gestión OLT</RouterLink>
      <button v-for="b in ['Ver tickets', 'Nueva factura', 'Instalaciones']" :key="b" disabled
        class="cursor-not-allowed rounded bg-slate-200 px-4 py-2 text-sm text-slate-400" title="aún no implementado">
        {{ b }}
      </button>
    </section>
  </div>
</template>
