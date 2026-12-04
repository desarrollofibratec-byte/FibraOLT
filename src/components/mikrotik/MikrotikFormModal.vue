<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { BoltIcon, CheckCircleIcon, XCircleIcon, EyeIcon, EyeSlashIcon, LockClosedIcon } from '@heroicons/vue/24/outline'
import AppModal from '@/components/ui/AppModal.vue'
import { useMikrotikDevicesStore, type MikrotikDevice, type PruebaResultado } from '@/stores/mikrotikDevices'

const props = defineProps<{ device?: MikrotikDevice | null }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const store = useMikrotikDevicesStore()

const editando = !!props.device
const f = reactive({
  nombre: props.device?.nombre ?? '',
  host: props.device?.host ?? '',
  use_tls: props.device?.use_tls ?? false,
  port: props.device?.port ?? 8728,
  ssh_port: props.device?.ssh_port ?? 22,
  username: props.device?.username ?? '',
  password: '', // nunca viaja al navegador; al editar, vacío = conservar la guardada
  lat: props.device?.lat != null ? String(props.device.lat) : '',
  lng: props.device?.lng != null ? String(props.device.lng) : '',
})
const verPass = ref(false)
const probando = ref(false)
const guardando = ref(false)
const error = ref('')
const prueba = ref<PruebaResultado | null>(null)

// TLS cambia el puerto por defecto (8728 ↔ 8729) si seguía en el valor estándar
watch(() => f.use_tls, (t) => { if (f.port === 8728 || f.port === 8729) f.port = t ? 8729 : 8728 })
watch(() => [f.host, f.use_tls, f.port, f.username, f.password], () => { prueba.value = null; error.value = '' })

const camposOk = computed(() => !!f.nombre.trim() && !!f.host.trim() && !!f.username.trim() && (editando || !!f.password))
const conexionTocada = computed(() => !editando || !!f.password || f.host !== props.device?.host || f.username !== props.device?.username
  || f.use_tls !== props.device?.use_tls || f.port !== props.device?.port)
const puedeGuardar = computed(() => camposOk.value && !guardando.value && (!conexionTocada.value || prueba.value?.ok === true))

function cuerpo() {
  const b: Record<string, unknown> = { ...f, port: Number(f.port) }
  if (!f.password) delete b.password
  if (f.lat === '') delete b.lat
  if (f.lng === '') delete b.lng
  return b
}
async function probar() {
  probando.value = true; error.value = ''; prueba.value = null
  try { prueba.value = await store.probarDatos({ ...cuerpo(), id: props.device?.id }) }
  catch (e) { prueba.value = { ok: false, mensaje: (e as Error).message, ms: 0 } } finally { probando.value = false }
}
async function guardar() {
  guardando.value = true; error.value = ''
  try {
    if (props.device) await store.actualizar(props.device.id, cuerpo())
    else await store.crear(cuerpo())
    emit('saved')
  } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}

const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
const lbl = 'block text-sm font-medium text-slate-700'
const sec = 'text-xs font-semibold uppercase tracking-wide text-slate-400'
</script>

<template>
  <AppModal :titulo="device ? 'Editar MikroTik' : 'Agregar MikroTik'" ancho="max-w-2xl" @close="emit('close')">
    <form class="space-y-5" @submit.prevent="guardar">
      <section class="space-y-3">
        <h3 :class="sec">1 · Equipo</h3>
        <label :class="lbl">Nombre <span class="text-so-red">*</span><input v-model="f.nombre" required :class="input" placeholder="Router principal" /></label>
        <div class="grid gap-3 sm:grid-cols-2">
          <label :class="lbl">Latitud<input v-model="f.lat" type="number" step="any" min="-90" max="90" :class="input" /></label>
          <label :class="lbl">Longitud<input v-model="f.lng" type="number" step="any" min="-180" max="180" :class="input" /></label>
        </div>
      </section>

      <section class="space-y-3">
        <h3 :class="sec">2 · Acceso a la API de RouterOS</h3>
        <div class="flex overflow-hidden rounded border border-slate-300 text-sm">
          <button type="button" :class="['flex-1 px-3 py-2', !f.use_tls ? 'bg-so-blue text-white' : 'bg-white text-slate-600']" @click="f.use_tls = false">API · 8728</button>
          <button type="button" :class="['flex flex-1 items-center justify-center gap-1 px-3 py-2', f.use_tls ? 'bg-so-green text-white' : 'bg-white text-slate-600']" @click="f.use_tls = true"><LockClosedIcon class="size-4" /> API-SSL (TLS) · 8729</button>
        </div>
        <div class="grid gap-3 sm:grid-cols-3">
          <label :class="[lbl, 'sm:col-span-2']">Host / IP <span class="text-so-red">*</span><input v-model="f.host" required :class="input" placeholder="192.168.88.1" /></label>
          <label :class="lbl">Puerto<input v-model.number="f.port" type="number" min="1" max="65535" required :class="input" /></label>
          <label :class="lbl">Usuario <span class="text-so-red">*</span><input v-model="f.username" required :class="input" autocomplete="off" /></label>
          <label :class="[lbl, 'sm:col-span-2']">Contraseña <span v-if="!editando" class="text-so-red">*</span>
            <span class="relative block">
              <input v-model="f.password" :type="verPass ? 'text' : 'password'" :required="!editando" :class="[input, 'pr-10']" :placeholder="editando ? 'Vacío = conservar la actual' : ''" autocomplete="new-password" />
              <button type="button" class="absolute right-2 top-1/2 mt-0.5 -translate-y-1/2 text-slate-400 hover:text-slate-600" :aria-label="verPass ? 'Ocultar' : 'Mostrar'" @click="verPass = !verPass">
                <EyeSlashIcon v-if="verPass" class="size-5" /><EyeIcon v-else class="size-5" />
              </button>
            </span>
          </label>
        </div>
        <label class="block text-sm font-medium text-slate-700">Puerto SSH <span class="font-normal text-slate-400">(solo para descargar backups)</span>
          <input v-model.number="f.ssh_port" type="number" min="1" max="65535" class="mt-1 w-40 rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20" />
          <span class="mt-0.5 block text-xs font-normal text-slate-500">La API no puede exportar la configuración: el respaldo se pide por SSH con el mismo usuario y contraseña.</span>
        </label>
        <p class="text-xs text-slate-500">El puerto de la API solo debe ser accesible desde la red interna del servidor; nunca lo expongas a Internet.</p>
      </section>

      <section class="space-y-2 rounded border border-slate-200 bg-slate-50 p-3">
        <div class="flex flex-wrap items-center gap-3">
          <button type="button" class="flex items-center gap-1 rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50" :disabled="!camposOk || probando" @click="probar">
            <BoltIcon :class="['size-4', probando && 'animate-pulse']" /> {{ probando ? 'Conectando al router…' : 'Probar conexión' }}
          </button>
          <span v-if="!prueba && conexionTocada" class="text-xs text-slate-500">Debes probar la conexión antes de {{ editando ? 'guardar los cambios' : 'agregar el router' }}.</span>
          <span v-else-if="!prueba" class="text-xs text-slate-500">Sin cambios en la conexión: puedes guardar directamente.</span>
        </div>
        <p v-if="prueba?.ok" class="flex items-center gap-2 text-sm text-emerald-700"><CheckCircleIcon class="size-5" /> {{ prueba.mensaje }} ({{ prueba.ms }} ms)</p>
        <p v-else-if="prueba" class="flex items-start gap-2 text-sm text-red-700"><XCircleIcon class="mt-0.5 size-5 shrink-0" /> {{ prueba.mensaje }}</p>
      </section>

      <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50" @click="emit('close')">Cancelar</button>
        <button type="submit" :disabled="!puedeGuardar" :title="puedeGuardar ? '' : 'Prueba la conexión primero'" class="rounded bg-so-blue px-5 py-2 text-sm font-medium text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
          {{ guardando ? 'Guardando…' : editando ? 'Guardar cambios' : 'Agregar MikroTik' }}
        </button>
      </div>
    </form>
  </AppModal>
</template>
