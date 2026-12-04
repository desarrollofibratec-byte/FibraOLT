<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import QRCode from 'qrcode'
import { ArrowPathIcon, PlusIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import AppModal from '@/components/ui/AppModal.vue'
import Badge from '@/components/ui/Badge.vue'
import { api } from '@/lib/api'

const props = defineProps<{ deviceId: string; nombre: string }>()
const base = `/mikrotik-wireguard/${props.deviceId}`
const json = (b: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })

type Fila = Record<string, unknown>
type Peer = Fila
type Interfaz = Fila & { peers: Peer[] }
interface Estado { version: string; soportado: boolean; endpoint_sugerido: string; interfaces: Interfaz[] }

const estado = ref<Estado | null>(null)
const cargando = ref(false)
const error = ref('')
const info = ref('')

async function cargar(silencioso = false) {
  if (!silencioso) cargando.value = true
  try { estado.value = await api<Estado>(base); error.value = '' } catch (e) { if (!silencioso) error.value = (e as Error).message } finally { cargando.value = false }
}
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => { void cargar(); timer = setInterval(() => { if (!modalIf.value && !modalPeer.value && !resultado.value) void cargar(true) }, 20_000) })
onUnmounted(() => clearInterval(timer))

const s = (v: unknown) => (v == null ? '' : String(v))
const bytes = (v: unknown) => {
  const n = Number(v); if (!Number.isFinite(n) || n <= 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4)
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`
}
const nombrePeer = (p: Fila) => s(p.comment).replace(/^fibraolt-wg:/, '').split(' · ')[0] || '(sin nombre)'
async function copiar(t: string) { await navigator.clipboard.writeText(t); info.value = 'Copiado al portapapeles.'; setTimeout(() => (info.value = ''), 2500) }

// ---------- Crear servidor ----------
const modalIf = ref(false)
const form = ref({ nombre: 'wg-fibraolt', puerto: 13231, direccion: '10.99.0.1/24', abrir_firewall: true })
interface Previa { ok: boolean; errores: string[]; avisos: string[]; pasos: string[] }
const previa = ref<Previa | null>(null)
const trabajando = ref(false)

function abrirCrear() { previa.value = null; error.value = ''; modalIf.value = true }
async function verPrevia() {
  trabajando.value = true; error.value = ''; previa.value = null
  try { previa.value = await api<Previa>(`${base}/preview`, json(form.value)) } catch (e) { error.value = (e as Error).message } finally { trabajando.value = false }
}
async function aplicar() {
  trabajando.value = true; error.value = ''
  try {
    await api(`${base}/interfaces`, json({ ...form.value, confirmar: true }))
    modalIf.value = false; info.value = `Servidor «${form.value.nombre}» creado en el router.`
    await cargar()
  } catch (e) { error.value = (e as Error).message } finally { trabajando.value = false }
}
const cambioForm = () => { previa.value = null }

async function borrarInterfaz(i: Interfaz) {
  const n = i.peers.length
  if (!confirm(`¿Eliminar la interfaz «${s(i.name)}» del router?\n\nSe quitarán también su dirección IP, su regla de firewall y ${n} peer(s). Los clientes dejarán de conectarse.`)) return
  try { await api(`${base}/interfaces/${encodeURIComponent(s(i['.id']))}`, { method: 'DELETE' }); info.value = 'Interfaz eliminada.'; await cargar() } catch (e) { error.value = (e as Error).message }
}

// ---------- Agregar peer ----------
const modalPeer = ref(false)
const ifPeer = ref<Fila | null>(null)
const fp = ref({ nombre: '', endpoint: '', redes_detras: '', todo_el_trafico: false, rutas_cliente: '', dns: '', usar_psk: true, keepalive: 25, nota: '' })
const resultado = ref<{ conf: string; peerNombre: string; ip: string; qr: string } | null>(null)

function abrirPeer(i: Fila) {
  ifPeer.value = i; error.value = ''
  fp.value = { nombre: '', endpoint: estado.value?.endpoint_sugerido ?? '', redes_detras: '', todo_el_trafico: false, rutas_cliente: '', dns: '', usar_psk: true, keepalive: 25, nota: '' }
  modalPeer.value = true
}
async function crearPeer() {
  if (!ifPeer.value) return
  trabajando.value = true; error.value = ''
  try {
    const d = fp.value
    const r = await api<{ peer: { nombre: string; ip: string }; conf: string }>(`${base}/interfaces/${encodeURIComponent(s(ifPeer.value['.id']))}/peers`, json({
      nombre: d.nombre, endpoint: d.endpoint, redes_detras: d.redes_detras || undefined, dns: d.dns || undefined, usar_psk: d.usar_psk, keepalive: d.keepalive, nota: d.nota || undefined,
      rutas_cliente: d.todo_el_trafico ? '0.0.0.0/0' : d.rutas_cliente || undefined,
    }))
    const qr = await QRCode.toDataURL(r.conf, { margin: 1, width: 260, errorCorrectionLevel: 'L' })
    modalPeer.value = false
    resultado.value = { conf: r.conf, peerNombre: r.peer.nombre, ip: r.peer.ip, qr }
    await cargar(true)
  } catch (e) { error.value = (e as Error).message } finally { trabajando.value = false }
}
function descargar() {
  if (!resultado.value) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([resultado.value.conf], { type: 'text/plain' }))
  a.download = `${resultado.value.peerNombre}.conf`; a.click(); URL.revokeObjectURL(a.href)
}
async function alternarPeer(p: Peer) {
  try { await api(`${base}/peers/${encodeURIComponent(s(p['.id']))}`, json({ disabled: p.disabled !== 'true' }, 'PATCH')); await cargar(true) } catch (e) { error.value = (e as Error).message }
}
async function borrarPeer(p: Peer) {
  if (!confirm(`¿Eliminar el peer «${nombrePeer(p)}»? Dejará de poder conectarse de inmediato.`)) return
  try { await api(`${base}/peers/${encodeURIComponent(s(p['.id']))}`, { method: 'DELETE' }); await cargar(true) } catch (e) { error.value = (e as Error).message }
}
const sinInterfaces = computed(() => estado.value?.soportado && !estado.value.interfaces.length)
</script>

<template>
  <Panel titulo="WireGuard (túneles VPN)">
    <template #acciones>
      <button class="flex items-center gap-1 rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-60" :disabled="cargando" @click="cargar()">
        <ArrowPathIcon :class="['size-4', cargando && 'animate-spin']" /> Actualizar
      </button>
      <button v-if="estado?.soportado" class="flex items-center gap-1 rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="abrirCrear"><PlusIcon class="size-4" /> Nuevo servidor</button>
    </template>

    <p v-if="error && !modalIf && !modalPeer" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="mb-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{{ info }}</p>
    <p v-if="cargando && !estado" class="text-sm text-slate-500">Consultando el router…</p>

    <div v-if="estado && !estado.soportado" class="rounded border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800">
      Este router usa <b>RouterOS {{ estado.version }}</b>. WireGuard solo existe desde la <b>versión 7</b>; actualiza el equipo para usar este módulo.
    </div>

    <div v-if="sinInterfaces" class="rounded border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
      <p class="font-medium text-slate-800">Este router aún no tiene servidores WireGuard.</p>
      <p class="mt-1">Crea uno para dar acceso seguro a técnicos o conectar equipos remotos sin exponer la API del router.</p>
      <p class="mt-1 text-xs text-slate-400">RouterOS {{ estado?.version }} · antes de aplicar, verás una vista previa de todo lo que se va a crear.</p>
    </div>

    <div v-for="i in estado?.interfaces ?? []" :key="s(i['.id'])" class="mb-5 rounded border border-slate-200">
      <div class="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm">
        <span class="text-base font-semibold">{{ s(i.name) }}</span>
        <Badge :valor="i.running === 'true' ? 'Activa' : i.disabled === 'true' ? 'Deshabilitada' : 'Inactiva'" :tono="i.running === 'true' ? 'verde' : 'gris'" />
        <span>UDP <b>{{ s(i['listen-port']) }}</b></span>
        <span>Túnel <b class="font-mono">{{ s(i.direccion) || 'sin IP' }}</b></span>
        <span v-if="!i.gestionada" class="text-xs text-slate-400">creada fuera de FibraOLT (solo lectura)</span>
        <span class="ml-auto flex gap-2">
          <button v-if="i.gestionada" class="rounded bg-so-blue px-3 py-1 text-xs text-white" @click="abrirPeer(i)">+ Agregar peer</button>
          <button v-if="i.gestionada" class="rounded border border-red-300 px-3 py-1 text-xs text-so-red hover:bg-red-50" @click="borrarInterfaz(i)">Eliminar</button>
        </span>
      </div>
      <div class="px-4 py-2 text-xs text-slate-500">
        Llave pública del router: <button class="font-mono text-slate-700 hover:underline" title="Copiar" @click="copiar(s(i['public-key']))">{{ s(i['public-key']) }}</button>
      </div>
      <table class="w-full text-sm">
        <thead><tr class="border-y border-slate-200 text-left text-xs uppercase text-slate-500">
          <th class="px-4 py-2">Peer</th><th class="px-2">IP del túnel</th><th class="px-2">Estado</th><th class="px-2">Último handshake</th><th class="px-2">Desde</th><th class="px-2">↓ Recibido</th><th class="px-2">↑ Enviado</th><th class="px-2"></th>
        </tr></thead>
        <tbody>
          <tr v-for="p in i.peers" :key="s(p['.id'])" class="border-b border-slate-100">
            <td class="px-4 py-2 font-medium">{{ nombrePeer(p) }}<span v-if="p.disabled === 'true'" class="ml-2 text-xs text-slate-400">(deshabilitado)</span></td>
            <td class="px-2 font-mono text-xs">{{ s(p['allowed-address']) }}</td>
            <td class="px-2"><Badge :valor="p.conectado ? 'Conectado' : 'Sin conexión'" :tono="p.conectado ? 'verde' : 'gris'" /></td>
            <td class="px-2 text-xs">{{ p['last-handshake'] ? `hace ${p['last-handshake']}` : 'nunca' }}</td>
            <td class="px-2 font-mono text-xs">{{ p['current-endpoint-address'] ? `${p['current-endpoint-address']}:${p['current-endpoint-port']}` : '—' }}</td>
            <td class="px-2 text-xs">{{ bytes(p.rx) }}</td><td class="px-2 text-xs">{{ bytes(p.tx) }}</td>
            <td class="whitespace-nowrap px-2 text-right">
              <template v-if="p.gestionado">
                <button class="mr-2 text-xs text-so-blue hover:underline" @click="alternarPeer(p)">{{ p.disabled === 'true' ? 'Habilitar' : 'Deshabilitar' }}</button>
                <button class="text-xs text-so-red hover:underline" @click="borrarPeer(p)">Eliminar</button>
              </template>
            </td>
          </tr>
          <tr v-if="!i.peers.length"><td colspan="8" class="px-4 py-4 text-center text-sm text-slate-400">Sin peers. {{ i.gestionada ? 'Agrega uno para generar su archivo de configuración y QR.' : '' }}</td></tr>
        </tbody>
      </table>
    </div>

    <!-- Crear servidor: formulario → vista previa → aplicar -->
    <AppModal v-if="modalIf" titulo="Nuevo servidor WireGuard" ancho="max-w-xl" @close="modalIf = false">
      <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
      <div class="grid grid-cols-2 gap-3 text-sm">
        <label class="block">Nombre de la interfaz<input v-model="form.nombre" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5" @input="cambioForm" /></label>
        <label class="block">Puerto UDP<input v-model.number="form.puerto" type="number" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5" @input="cambioForm" /></label>
        <label class="col-span-2 block">Dirección del router en el túnel (IP/prefijo)
          <input v-model="form.direccion" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 font-mono" placeholder="10.99.0.1/24" @input="cambioForm" />
          <span class="text-xs text-slate-400">Red privada del túnel; no debe cruzarse con tus redes existentes.</span>
        </label>
        <label class="col-span-2 flex items-center gap-2"><input v-model="form.abrir_firewall" type="checkbox" @change="cambioForm" /> Abrir el puerto UDP en el firewall (regla input antes de tu primer «drop»)</label>
      </div>

      <div v-if="previa" class="mt-4 space-y-2 text-sm">
        <div v-if="previa.errores.length" class="rounded border border-red-300 bg-red-50 p-3 text-red-700"><b>Corrige antes de continuar:</b><ul class="ml-4 list-disc"><li v-for="e in previa.errores" :key="e">{{ e }}</li></ul></div>
        <div v-if="previa.pasos.length" class="rounded border border-slate-200 bg-slate-50 p-3"><b>Esto se va a crear en «{{ nombre }}»:</b><ol class="ml-5 list-decimal space-y-0.5"><li v-for="p in previa.pasos" :key="p">{{ p }}</li></ol></div>
        <div v-if="previa.avisos.length" class="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800"><b>Ten en cuenta:</b><ul class="ml-4 list-disc"><li v-for="a in previa.avisos" :key="a">{{ a }}</li></ul></div>
      </div>

      <div class="mt-5 flex justify-end gap-2">
        <button class="rounded border border-slate-300 px-4 py-1.5 text-sm" @click="modalIf = false">Cancelar</button>
        <button class="rounded border border-so-blue px-4 py-1.5 text-sm text-so-blue disabled:opacity-60" :disabled="trabajando" @click="verPrevia">{{ trabajando && !previa ? 'Revisando…' : 'Ver vista previa' }}</button>
        <button class="rounded bg-so-blue px-4 py-1.5 text-sm text-white disabled:opacity-40" :disabled="trabajando || !previa || !previa.ok" @click="aplicar">Aplicar en el router</button>
      </div>
    </AppModal>

    <!-- Agregar peer -->
    <AppModal v-if="modalPeer" :titulo="`Nuevo peer en ${s(ifPeer?.name)}`" ancho="max-w-xl" @close="modalPeer = false">
      <p v-if="error" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
      <div class="grid grid-cols-2 gap-3 text-sm">
        <label class="block">Nombre del peer<input v-model="fp.nombre" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5" placeholder="tecnico-juan" /></label>
        <label class="block">Endpoint público del router<input v-model="fp.endpoint" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5" placeholder="vpn.miisp.com" />
          <span class="text-xs text-slate-400">IP pública o dominio al que se conectará el cliente.</span></label>
        <label class="col-span-2 flex items-center gap-2"><input v-model="fp.todo_el_trafico" type="checkbox" /> Enviar todo el tráfico del cliente por el túnel (0.0.0.0/0)</label>
        <label v-if="!fp.todo_el_trafico" class="col-span-2 block">Redes que el cliente alcanzará por el túnel <span class="text-slate-400">(opcional; por defecto solo la red del túnel)</span>
          <input v-model="fp.rutas_cliente" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 font-mono" placeholder="10.99.0.0/24, 192.168.88.0/24" /></label>
        <label class="col-span-2 block">Redes detrás del peer <span class="text-slate-400">(opcional; para un router/equipo remoto con LAN propia)</span>
          <input v-model="fp.redes_detras" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 font-mono" placeholder="192.168.50.0/24" /></label>
        <label class="block">DNS del cliente <span class="text-slate-400">(opcional)</span><input v-model="fp.dns" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5" placeholder="1.1.1.1" /></label>
        <label class="block">Keepalive (s)<input v-model.number="fp.keepalive" type="number" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5" /></label>
        <label class="col-span-2 block">Nota <span class="text-slate-400">(opcional)</span><input v-model="fp.nota" class="mt-1 w-full rounded border border-slate-300 px-3 py-1.5" placeholder="Laptop de soporte" /></label>
        <label class="col-span-2 flex items-center gap-2"><input v-model="fp.usar_psk" type="checkbox" /> Añadir llave precompartida (capa extra de seguridad)</label>
      </div>
      <p class="mt-3 text-xs text-slate-500">Se asigna automáticamente la primera IP libre del túnel. La llave privada del cliente se muestra una sola vez y no se guarda.</p>
      <div class="mt-5 flex justify-end gap-2">
        <button class="rounded border border-slate-300 px-4 py-1.5 text-sm" @click="modalPeer = false">Cancelar</button>
        <button class="rounded bg-so-blue px-4 py-1.5 text-sm text-white disabled:opacity-60" :disabled="trabajando || !fp.nombre" @click="crearPeer">{{ trabajando ? 'Creando…' : 'Crear peer' }}</button>
      </div>
    </AppModal>

    <!-- Resultado: .conf + QR (una sola vez) -->
    <AppModal v-if="resultado" :titulo="`Peer «${resultado.peerNombre}» creado · ${resultado.ip}`" ancho="max-w-2xl" @close="resultado = null">
      <p class="mb-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
        Guarda esta configuración <b>ahora</b>: contiene la llave privada del cliente y FibraOLT no la conserva. Si la pierdes, elimina el peer y crea otro.
      </p>
      <div class="flex flex-col gap-4 sm:flex-row">
        <div class="shrink-0 text-center"><img :src="resultado.qr" alt="QR de configuración WireGuard" class="mx-auto rounded border" width="220" height="220" /><p class="mt-1 text-xs text-slate-500">Escanéalo con la app WireGuard del celular</p></div>
        <pre class="max-h-64 min-w-0 flex-1 overflow-auto rounded bg-slate-900 p-3 text-xs text-slate-100">{{ resultado.conf }}</pre>
      </div>
      <div class="mt-4 flex justify-end gap-2">
        <button class="rounded border border-slate-300 px-4 py-1.5 text-sm" @click="copiar(resultado.conf)">Copiar</button>
        <button class="rounded border border-slate-300 px-4 py-1.5 text-sm" @click="descargar">Descargar .conf</button>
        <button class="rounded bg-so-blue px-4 py-1.5 text-sm text-white" @click="resultado = null">Listo, ya la guardé</button>
      </div>
    </AppModal>
  </Panel>
</template>
