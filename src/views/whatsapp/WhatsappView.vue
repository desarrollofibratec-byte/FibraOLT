<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import QRCode from 'qrcode'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import { api } from '@/lib/api'

interface Estado { estado: 'desconectado' | 'iniciando' | 'esperando_qr' | 'conectado'; qr: string | null; error: string | null; hay_sesion: boolean }
interface Conv { id: string; telefono: string; estado: string; requiere_atencion: boolean; actualizado_at: string; clientes: { id: string; nombre_completo: string } | null; ultimo_mensaje: { texto: string | null; direccion: string; created_at: string } | null }
interface Msg { id: string; direccion: 'entrante' | 'saliente'; texto: string | null; created_at: string }

const st = ref<Estado | null>(null); const convs = ref<Conv[]>([]); const qrImg = ref('')
const error = ref(''); const ocupado = ref(false)
const abierta = ref<Conv | null>(null); const mensajes = ref<Msg[]>([])
const soloAtencion = ref(false)
let timer: ReturnType<typeof setInterval> | undefined

async function refrescar() {
  try {
    const [s, c] = await Promise.all([api<Estado>('/whatsapp/status'), api<Conv[]>('/whatsapp/conversaciones')])
    st.value = s; convs.value = c; error.value = ''
    if (abierta.value) mensajes.value = await api<Msg[]>(`/whatsapp/conversaciones/${abierta.value.telefono}/mensajes`)
  } catch (e) { error.value = (e as Error).message }
}
watch(() => st.value?.qr, async (q) => { qrImg.value = q ? await QRCode.toDataURL(q, { width: 280, margin: 1 }) : '' })
onMounted(() => { void refrescar(); timer = setInterval(refrescar, 3000) }) // el QR se renueva cada ~20 s y el estado cambia al escanear
onBeforeUnmount(() => clearInterval(timer))

async function accion(ruta: string, cuerpo?: unknown) {
  ocupado.value = true; error.value = ''
  try { st.value = await api<Estado>(ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo ?? {}) }) } catch (e) { error.value = (e as Error).message } finally { ocupado.value = false }
}
const reiniciar = () => accion('/whatsapp/restart')
const revincular = () => { if (confirm('Se olvidará la sesión actual y tendrás que escanear un QR nuevo con el teléfono del número del ISP. ¿Continuar?')) void accion('/whatsapp/restart', { borrarSesion: true }) }
async function ver(c: Conv) { abierta.value = c; mensajes.value = await api<Msg[]>(`/whatsapp/conversaciones/${c.telefono}/mensajes`).catch(() => []) }
async function atendida(c: Conv) { try { await api(`/whatsapp/conversaciones/${c.id}/atendida`, { method: 'POST' }); c.requiere_atencion = false } catch (e) { error.value = (e as Error).message } }

const ETQ = { desconectado: 'Desconectado', iniciando: 'Conectando…', esperando_qr: 'Esperando escaneo del QR', conectado: 'Conectado' } as const
const TONO = { desconectado: 'rojo', iniciando: 'amarillo', esperando_qr: 'amarillo', conectado: 'verde' } as const
const lista = computed(() => convs.value.filter((c) => !soloAtencion.value || c.requiere_atencion))
const pendientes = computed(() => convs.value.filter((c) => c.requiere_atencion).length)
const cuando = (s: string) => new Date(s).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })
</script>

<template>
  <div class="space-y-4">
    <header><h1 class="text-2xl font-light text-slate-800">WhatsApp <small class="text-base text-slate-500">bot de atención</small></h1></header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <div class="grid gap-4 lg:grid-cols-[22rem_1fr]">
      <Panel titulo="Conexión">
        <div class="flex items-center gap-2"><span class="text-sm text-slate-500">Estado:</span><Badge v-if="st" :tono="TONO[st.estado]">{{ ETQ[st.estado] }}</Badge></div>
        <p v-if="st?.error" class="mt-2 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">{{ st.error }}</p>
        <div v-if="qrImg" class="mt-3 text-center"><img :src="qrImg" alt="Código QR para vincular WhatsApp" class="mx-auto size-64 rounded border" /><p class="mt-2 text-xs text-slate-500">En el teléfono del número del ISP: WhatsApp → Dispositivos vinculados → Vincular un dispositivo.</p></div>
        <div class="mt-3 flex flex-wrap gap-2">
          <button v-if="st?.estado === 'desconectado'" class="rounded bg-so-blue px-3 py-2 text-sm text-white disabled:opacity-60" :disabled="ocupado" @click="accion('/whatsapp/start')">{{ st.hay_sesion ? 'Conectar' : 'Vincular número (mostrar QR)' }}</button>
          <button v-if="st && st.estado !== 'desconectado'" class="rounded border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-60" :disabled="ocupado" @click="reiniciar">Reiniciar sesión</button>
          <button v-if="st && st.estado !== 'desconectado'" class="rounded border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-60" :disabled="ocupado" @click="accion('/whatsapp/stop')">Desconectar</button>
          <button v-if="st?.hay_sesion || st?.estado === 'esperando_qr'" class="rounded border border-so-red px-3 py-2 text-sm text-so-red hover:bg-red-50 disabled:opacity-60" :disabled="ocupado" @click="revincular">Vincular otro número</button>
        </div>
        <p class="mt-3 text-xs text-slate-500">Un solo número atiende a todo el sistema. Solo debe haber <b>un</b> proceso del backend corriendo: dos conexiones con la misma sesión hacen que WhatsApp expulse el dispositivo.</p>
        <p class="mt-2 text-xs text-slate-500">El bot identifica al cliente por el número desde el que escribe: el teléfono de la ficha debe ser su WhatsApp real.</p>
      </Panel>

      <Panel :titulo="`Conversaciones${pendientes ? ` · ${pendientes} requieren atención` : ''}`">
        <template #acciones><label class="flex items-center gap-1.5 text-sm"><input v-model="soloAtencion" type="checkbox" /> Solo las que requieren atención</label></template>
        <div class="grid gap-4 md:grid-cols-2">
          <ul class="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto">
            <li v-for="c in lista" :key="c.id" :class="['cursor-pointer px-2 py-2 hover:bg-slate-50', abierta?.id === c.id && 'bg-slate-100']" @click="ver(c)">
              <div class="flex items-center justify-between gap-2"><span class="font-medium">{{ c.clientes?.nombre_completo ?? c.telefono }}</span><Badge v-if="c.requiere_atencion" tono="amarillo">Atención</Badge></div>
              <p class="truncate text-xs text-slate-500">{{ c.clientes ? c.telefono + ' · ' : '' }}{{ c.ultimo_mensaje?.direccion === 'saliente' ? '🤖 ' : '' }}{{ c.ultimo_mensaje?.texto ?? '' }}</p>
              <p class="text-xs text-slate-400">{{ cuando(c.actualizado_at) }} · {{ c.estado }}</p>
            </li>
            <li v-if="!lista.length" class="py-6 text-center text-sm text-slate-500">Sin conversaciones.</li>
          </ul>
          <div class="rounded border border-slate-200 p-2">
            <template v-if="abierta">
              <div class="mb-2 flex items-center justify-between text-sm"><b>{{ abierta.clientes?.nombre_completo ?? abierta.telefono }}</b><button v-if="abierta.requiere_atencion" class="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50" @click="atendida(abierta)">Marcar atendida</button></div>
              <div class="max-h-[28rem] space-y-1.5 overflow-y-auto">
                <div v-for="m in mensajes" :key="m.id" :class="['max-w-[85%] whitespace-pre-wrap rounded px-2 py-1 text-xs', m.direccion === 'entrante' ? 'bg-slate-100' : 'ml-auto bg-emerald-100']">{{ m.texto }}<small class="block text-right text-slate-400">{{ cuando(m.created_at) }}</small></div>
              </div>
            </template>
            <p v-else class="py-10 text-center text-sm text-slate-400">Elige una conversación.</p>
          </div>
        </div>
      </Panel>
    </div>
  </div>
</template>
