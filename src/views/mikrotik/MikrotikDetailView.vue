<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import Badge from '@/components/ui/Badge.vue'
import MkReadTab from '@/components/mikrotik/MkReadTab.vue'
import MkUsersTab from '@/components/mikrotik/MkUsersTab.vue'
import MkIpv6FirewallTab from '@/components/mikrotik/MkIpv6FirewallTab.vue'
import MkBloqueosTab from '@/components/mikrotik/MkBloqueosTab.vue'
import MkWireguardTab from '@/components/mikrotik/MkWireguardTab.vue'
import BackupsTab from '@/components/olt/BackupsTab.vue'
import { useMikrotikDevicesStore, type MikrotikDevice } from '@/stores/mikrotikDevices'

const route = useRoute()
const store = useMikrotikDevicesStore()
const id = route.params.deviceId as string

const dev = ref<MikrotikDevice | null>(null)
const error = ref('')
const tab = ref('ppp')

const TABS = [
  { id: 'ppp', label: 'PPP Secrets' },
  { id: 'users', label: 'Usuarios administradores' },
  { id: 'fw4', label: 'Firewall IPv4' },
  { id: 'fw6', label: 'Firewall IPv6' },
  { id: 'pool6', label: 'IPv6 Pool' },
  { id: 'ip', label: 'IP Address' },
  { id: 'wg', label: 'WireGuard' },
  { id: 'bloqueos', label: 'Bloqueos' },
  { id: 'backups', label: 'Backups' },
]

onMounted(async () => {
  try { dev.value = await store.obtener(id) } catch (e) { error.value = (e as Error).message }
})
const estado = computed(() => (dev.value?.last_test_ok == null ? 'sin probar' : dev.value.last_test_ok ? 'online' : 'offline'))

const colsFw = [
  { key: 'chain', label: 'Chain' }, { key: 'action', label: 'Acción' }, { key: 'src-address', label: 'Origen' }, { key: 'dst-address', label: 'Destino' },
  { key: 'protocol', label: 'Proto' }, { key: 'dst-port', label: 'Puerto' }, { key: 'src-address-list', label: 'Lista origen' }, { key: 'comment', label: 'Comentario' },
  { key: 'disabled', label: 'Deshab.', bool: true },
]
</script>

<template>
  <div class="space-y-4">
    <header>
      <h1 class="text-2xl font-light text-slate-800">{{ dev?.nombre ?? 'MikroTik' }} <small class="text-base text-slate-500">RouterOS</small></h1>
      <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/mikrotik" class="text-so-blue">MikroTik</RouterLink> / {{ dev?.nombre }}</p>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <template v-if="dev && !error">
      <section class="grid grid-cols-2 gap-3 rounded border-t-2 border-so-blue bg-white p-4 shadow-sm sm:grid-cols-4">
        <div><p class="text-xs text-slate-500">Host</p><p class="font-mono text-sm">{{ dev.host }}:{{ dev.port }}</p></div>
        <div><p class="text-xs text-slate-500">Usuario</p><p class="text-sm">{{ dev.username }}</p></div>
        <div><p class="text-xs text-slate-500">Transporte</p><Badge :tono="dev.use_tls ? 'verde' : 'gris'">{{ dev.use_tls ? 'API-SSL (TLS)' : 'API' }}</Badge></div>
        <div><p class="text-xs text-slate-500">Última prueba</p><Badge :valor="estado" /></div>
      </section>

      <nav class="flex flex-wrap gap-1 border-b border-slate-300">
        <button v-for="t in TABS" :key="t.id" :class="['-mb-px border-b-2 px-4 py-2 text-sm', tab === t.id ? 'border-so-blue font-semibold text-so-blue' : 'border-transparent text-slate-500 hover:text-slate-800']" @click="tab = t.id">{{ t.label }}</button>
      </nav>

      <MkReadTab v-if="tab === 'ppp'" key="ppp" :device-id="id" ruta="ppp-secrets" titulo="PPP Secrets (usuarios PPPoE)" nota="Solo lectura. La suspensión y los contratos se administran en el módulo de Clientes."
        :columnas="[{ key: 'name', label: 'Usuario' }, { key: 'service', label: 'Servicio' }, { key: 'profile', label: 'Perfil' }, { key: 'local-address', label: 'IP local' }, { key: 'remote-address', label: 'IP remota' }, { key: 'last-logged-out', label: 'Última salida' }, { key: 'comment', label: 'Comentario' }, { key: 'disabled', label: 'Deshab.', bool: true }]" />
      <MkUsersTab v-else-if="tab === 'users'" key="users" :device-id="id" />
      <MkReadTab v-else-if="tab === 'fw4'" key="fw4" :device-id="id" ruta="firewall" titulo="Firewall IPv4 (/ip firewall filter)" :columnas="colsFw" nota="Solo lectura." />
      <MkIpv6FirewallTab v-else-if="tab === 'fw6'" key="fw6" :device-id="id" />
      <MkReadTab v-else-if="tab === 'pool6'" key="pool6" :device-id="id" ruta="ipv6-pool" titulo="Pools IPv6"
        :columnas="[{ key: 'name', label: 'Nombre' }, { key: 'prefix', label: 'Prefijo' }, { key: 'prefix-length', label: 'Longitud' }, { key: 'expires-after', label: 'Expira en' }]" />
      <MkReadTab v-else-if="tab === 'ip'" key="ip" :device-id="id" ruta="ip-address" titulo="Direcciones IP del router"
        :columnas="[{ key: 'address', label: 'Dirección' }, { key: 'network', label: 'Red' }, { key: 'interface', label: 'Interfaz' }, { key: 'dynamic', label: 'Dinámica', bool: true }, { key: 'invalid', label: 'Inválida', bool: true }, { key: 'disabled', label: 'Deshab.', bool: true }]" />
      <MkWireguardTab v-else-if="tab === 'wg'" key="wg" :device-id="id" :nombre="dev.nombre" />
      <BackupsTab v-else-if="tab === 'backups'" key="bk" :olt-id="id" base="/mikrotik-backups" :nombre="dev.nombre" />
      <MkBloqueosTab v-else key="bloq" :device-id="id" />
    </template>
  </div>
</template>
