<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { BoltIcon, CheckCircleIcon, XCircleIcon, EyeIcon, EyeSlashIcon, ExclamationTriangleIcon } from '@heroicons/vue/24/outline'
import AppModal from '@/components/ui/AppModal.vue'
import { api } from '@/lib/api'
import { BRAND_OPTIONS } from '@/config/olt-brands'

const props = defineProps<{ olt?: Record<string, unknown> | null }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const editando = !!props.olt
const ep = (props.olt?.extra_params as Record<string, unknown>) ?? {}

const f = reactive({
  nombre: String(props.olt?.nombre ?? ''),
  brand: String(props.olt?.brand ?? 'huawei'),
  host: String(props.olt?.host ?? ''),
  protocol: String(props.olt?.protocol ?? 'ssh'),
  ssh_port: Number(props.olt?.ssh_port ?? 22),
  username: String(props.olt?.username ?? ''),
  password: '', // nunca viaja al navegador; al editar, vacío = conservar la guardada
  enable_pass: '',
  pon_ports: ep.pon_ports != null ? String(ep.pon_ports) : '',
  snmp_community: String(props.olt?.snmp_community ?? 'public'),
  snmp_version: String(props.olt?.snmp_version ?? '2c'),
  zona: String(props.olt?.zona ?? ''),
})

const verPass = ref(false)
const probando = ref(false)
const guardando = ref(false)
const error = ref('')
const prueba = ref<{ ok: boolean; mensaje: string; ms: number } | null>(null)
const conExtra = computed(() => f.brand === 'vsol' || f.brand === 'zte')

// Cambiar el protocolo ajusta el puerto si seguía en el valor por defecto
watch(() => f.protocol, (p) => { if (f.ssh_port === 22 || f.ssh_port === 23) f.ssh_port = p === 'telnet' ? 23 : 22 })
// Cualquier cambio en datos de conexión invalida la prueba anterior
watch(() => [f.brand, f.host, f.protocol, f.ssh_port, f.username, f.password, f.enable_pass], () => { prueba.value = null; error.value = '' })

const camposOk = computed(() => !!f.nombre.trim() && !!f.host.trim() && !!f.username.trim() && (editando || !!f.password))
// Al editar sin tocar la conexión no hace falta volver a probar
const conexionTocada = computed(() => !editando || !!f.password || !!f.enable_pass
  || f.host !== props.olt?.host || f.username !== props.olt?.username || f.protocol !== (props.olt?.protocol ?? 'ssh')
  || f.ssh_port !== props.olt?.ssh_port || f.brand !== props.olt?.brand)
const puedeGuardar = computed(() => camposOk.value && !guardando.value && (!conexionTocada.value || prueba.value?.ok === true))

function cuerpo() {
  const b: Record<string, unknown> = { ...f, ssh_port: Number(f.ssh_port) }
  for (const k of ['password', 'enable_pass', 'pon_ports', 'zona']) if (b[k] === '') delete b[k]
  if (f.brand !== 'vsol') { delete b.pon_ports; delete b.snmp_community; delete b.snmp_version }
  if (!conExtra.value) delete b.enable_pass
  return b
}
const post = (url: string, method: string, b: unknown) => api<Record<string, unknown>>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })

async function probar() {
  probando.value = true; error.value = ''; prueba.value = null
  try { prueba.value = (await post('/olt-devices/probar', 'POST', { ...cuerpo(), id: props.olt?.id })) as never }
  catch (e) { prueba.value = { ok: false, mensaje: (e as Error).message, ms: 0 } } finally { probando.value = false }
}

async function guardar() {
  guardando.value = true; error.value = ''
  try {
    await post(props.olt ? `/olt-devices/${props.olt.id}` : '/olt-devices', props.olt ? 'PATCH' : 'POST', cuerpo())
    emit('saved')
  } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}

const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
const lbl = 'block text-sm font-medium text-slate-700'
const sec = 'text-xs font-semibold uppercase tracking-wide text-slate-400'
</script>

<template>
  <AppModal :titulo="olt ? 'Editar OLT' : 'Agregar OLT'" ancho="max-w-2xl" @close="emit('close')">
    <form class="space-y-5" @submit.prevent="guardar">
      <section class="space-y-3">
        <h3 :class="sec">1 · Equipo</h3>
        <div class="grid grid-cols-3 gap-2">
          <button v-for="b in BRAND_OPTIONS" :key="String(b.value)" type="button"
            :class="['rounded border-2 px-3 py-2 text-sm font-medium transition', f.brand === b.value ? 'border-so-blue bg-blue-50 text-so-blue' : 'border-slate-200 text-slate-600 hover:border-slate-300']"
            @click="f.brand = String(b.value)">{{ b.label }}</button>
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <label :class="lbl">Nombre <span class="text-so-red">*</span><input v-model="f.nombre" required :class="input" placeholder="OLT Centro" /></label>
          <label :class="lbl">Zona / ubicación<input v-model="f.zona" :class="input" /></label>
        </div>
      </section>

      <section class="space-y-3">
        <h3 :class="sec">2 · Acceso</h3>
        <div class="flex overflow-hidden rounded border border-slate-300 text-sm">
          <button type="button" :class="['flex-1 px-3 py-2', f.protocol === 'ssh' ? 'bg-so-blue text-white' : 'bg-white text-slate-600']" @click="f.protocol = 'ssh'">SSH · cifrado</button>
          <button type="button" :class="['flex-1 px-3 py-2', f.protocol === 'telnet' ? 'bg-so-amber text-white' : 'bg-white text-slate-600']" @click="f.protocol = 'telnet'">Telnet · texto plano</button>
        </div>
        <p v-if="f.protocol === 'telnet'" class="flex items-start gap-2 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">
          <ExclamationTriangleIcon class="mt-0.5 size-4 shrink-0" /> Telnet envía usuario y contraseña sin cifrar. Úsalo solo dentro de una red de gestión confiable.
        </p>
        <div class="grid gap-3 sm:grid-cols-3">
          <label :class="[lbl, 'sm:col-span-2']">Host / IP <span class="text-so-red">*</span><input v-model="f.host" required :class="input" placeholder="10.100.0.2" /></label>
          <label :class="lbl">Puerto<input v-model.number="f.ssh_port" type="number" min="1" max="65535" required :class="input" /></label>
          <label :class="lbl">Usuario <span class="text-so-red">*</span><input v-model="f.username" required :class="input" autocomplete="off" /></label>
          <label :class="[lbl, 'sm:col-span-2']">Contraseña <span v-if="!editando" class="text-so-red">*</span>
            <span class="relative block">
              <input v-model="f.password" :type="verPass ? 'text' : 'password'" :required="!editando" :class="[input, 'pr-10']" :placeholder="editando ? 'Vacío = conservar la actual' : ''" autocomplete="new-password" />
              <button type="button" class="absolute right-2 top-1/2 mt-0.5 -translate-y-1/2 text-slate-400 hover:text-slate-600" :aria-label="verPass ? 'Ocultar' : 'Mostrar'" @click="verPass = !verPass">
                <EyeSlashIcon v-if="verPass" class="size-5" /><EyeIcon v-else class="size-5" />
              </button>
            </span>
          </label>
          <label v-if="conExtra" :class="[lbl, 'sm:col-span-3']">Contraseña de enable
            <input v-model="f.enable_pass" type="password" :class="input" autocomplete="new-password" :placeholder="editando ? 'Vacío = conservar la actual' : 'Vacío = la misma contraseña de acceso'" />
          </label>
        </div>
      </section>

      <section v-if="f.brand === 'vsol'" class="space-y-3">
        <h3 :class="sec">3 · V-SOL</h3>
        <div class="grid gap-3 sm:grid-cols-3">
          <label :class="lbl">Puertos GPON<input v-model="f.pon_ports" type="number" min="1" max="64" :class="input" placeholder="8" /></label>
          <label :class="lbl">Comunidad SNMP<input v-model="f.snmp_community" :class="input" /></label>
          <label :class="lbl">Versión SNMP
            <select v-model="f.snmp_version" :class="input"><option value="1">v1</option><option value="2c">v2c</option></select>
          </label>
        </div>
      </section>

      <section class="space-y-2 rounded border border-slate-200 bg-slate-50 p-3">
        <div class="flex flex-wrap items-center gap-3">
          <button type="button" class="flex items-center gap-1 rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50" :disabled="!camposOk || probando" @click="probar">
            <BoltIcon :class="['size-4', probando && 'animate-pulse']" /> {{ probando ? 'Conectando a la OLT…' : 'Probar conexión' }}
          </button>
          <span v-if="!prueba && conexionTocada" class="text-xs text-slate-500">Debes probar la conexión antes de {{ editando ? 'guardar los cambios' : 'agregar la OLT' }}.</span>
          <span v-else-if="!prueba" class="text-xs text-slate-500">Sin cambios en la conexión: puedes guardar directamente.</span>
        </div>
        <p v-if="prueba?.ok" class="flex items-center gap-2 text-sm text-emerald-700"><CheckCircleIcon class="size-5" /> {{ prueba.mensaje }} ({{ prueba.ms }} ms)</p>
        <p v-else-if="prueba" class="flex items-start gap-2 text-sm text-red-700"><XCircleIcon class="mt-0.5 size-5 shrink-0" /> {{ prueba.mensaje }}</p>
      </section>

      <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>

      <div class="flex justify-end gap-2">
        <button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50" @click="emit('close')">Cancelar</button>
        <button type="submit" :disabled="!puedeGuardar" :title="puedeGuardar ? '' : 'Prueba la conexión primero'" class="rounded bg-so-blue px-5 py-2 text-sm font-medium text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
          {{ guardando ? 'Guardando…' : editando ? 'Guardar cambios' : 'Agregar OLT' }}
        </button>
      </div>
    </form>
  </AppModal>
</template>
