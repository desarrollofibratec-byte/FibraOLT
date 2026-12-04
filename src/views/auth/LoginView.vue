<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeftIcon, ArrowRightIcon, CheckCircleIcon, EnvelopeIcon, ExclamationCircleIcon, EyeIcon, EyeSlashIcon,
  LockClosedIcon, ShieldCheckIcon, EnvelopeOpenIcon,
} from '@heroicons/vue/24/outline'
import { BRAND } from '@/config/brand'
import logo from '@/assets/logo-claro.webp'
import LoginGlobe from '@/components/auth/LoginGlobe.vue'
import OtpInput from '@/components/auth/OtpInput.vue'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

type Paso = 'login' | 'codigo' | 'recuperar' | 'enviado'
const paso = ref<Paso>('login')
const email = ref('')
const password = ref('')
const codigo = ref('')
const recordar = ref(true)
const showPassword = ref(false)
const mayusculas = ref(false)
const error = ref('')
const aviso = ref('')
const loading = ref(false)
const sacudir = ref(false)
const enfriamiento = ref(0)

const inputEmail = ref<HTMLInputElement | null>(null)
const inputPass = ref<HTMLInputElement | null>(null)
const otp = ref<InstanceType<typeof OtpInput> | null>(null)

const CLAVE_EMAIL = 'fibraolt_email'
const saludo = computed(() => { const h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches' })

onMounted(() => {
  try { const g = localStorage.getItem(CLAVE_EMAIL); if (g) email.value = g } catch { /* modo privado */ }
  // Si ya hay sesión de contraseña pero falta el código (p. ej. al recargar la página), se retoma en el paso del código
  if (auth.requiereMfa) paso.value = 'codigo'
  else void nextTick(() => (email.value ? inputPass.value : inputEmail.value)?.focus())
  if (route.query.reset === 'ok') aviso.value = 'Contraseña actualizada. Ya puedes iniciar sesión con la nueva.'
})
watch(paso, () => { error.value = '' })
// El foco se da cuando el paso ya terminó de aparecer (con la transición, antes no existe el campo)
function alEntrarPaso() {
  if (paso.value === 'codigo') otp.value?.enfocar()
  else if (paso.value === 'recuperar') document.getElementById('rec-email')?.focus()
}

function falla(msg: string) {
  error.value = msg; sacudir.value = false
  void nextTick(() => { sacudir.value = true; setTimeout(() => (sacudir.value = false), 450) })
}
const traducir = (m: string) =>
  m === 'Invalid login credentials' ? 'Correo o contraseña incorrectos. Revisa tus datos e inténtalo de nuevo.'
  : /not confirmed/i.test(m) ? 'Tu correo aún no está confirmado. Revisa tu bandeja de entrada.'
  : /rate limit|too many|seconds/i.test(m) ? 'Demasiados intentos seguidos. Espera un momento antes de volver a intentar.'
  : /fetch|network|failed to/i.test(m) ? 'No pudimos conectar con el servidor. Revisa tu conexión a internet.'
  : m

async function submit() {
  error.value = ''; aviso.value = ''; loading.value = true
  try {
    const correo = email.value.trim().toLowerCase()
    const pideCodigo = await auth.login(correo, password.value)
    try { if (recordar.value) localStorage.setItem(CLAVE_EMAIL, correo); else localStorage.removeItem(CLAVE_EMAIL) } catch { /* noop */ }
    if (pideCodigo) { paso.value = 'codigo'; codigo.value = ''; return }
    await router.push({ name: 'dashboard' })
  } catch (e) { falla(traducir((e as Error).message)); password.value = ''; void nextTick(() => inputPass.value?.focus()) } finally { loading.value = false }
}

async function verificar() {
  if (loading.value || codigo.value.length !== 6) return
  error.value = ''; loading.value = true
  try {
    await auth.verificarCodigo(codigo.value)
    await router.push({ name: 'dashboard' })
  } catch (e) { falla((e as Error).message); codigo.value = ''; void nextTick(() => otp.value?.enfocar()) } finally { loading.value = false }
}
async function cancelarCodigo() {
  await auth.logout(); paso.value = 'login'; password.value = ''; codigo.value = ''
}

async function recuperar() {
  error.value = ''; loading.value = true
  try {
    await auth.pedirRecuperacion(email.value)
    // Mismo resultado exista o no la cuenta: no se revela quién tiene acceso al sistema
    paso.value = 'enviado'
    enfriamiento.value = 60
    const t = setInterval(() => { if (--enfriamiento.value <= 0) clearInterval(t) }, 1000)
  } catch (e) { falla(traducir((e as Error).message)) } finally { loading.value = false }
}

const alTeclaPass = (e: KeyboardEvent) => { mayusculas.value = e.getModifierState?.('CapsLock') ?? false }

const campo =
  'h-12 w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 text-[15px] text-slate-900 placeholder-slate-400 shadow-sm outline-none transition ' +
  'hover:border-slate-400 focus:border-acc-500 focus:ring-2 focus:ring-acc-500/25'
const boton =
  'group flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-acc-500 to-acc-600 font-semibold text-white shadow-lg shadow-acc-500/25 ' +
  'transition hover:brightness-110 active:scale-[.99] focus:outline-none focus:ring-2 focus:ring-acc-500/50 focus:ring-offset-2 focus:ring-offset-white disabled:cursor-not-allowed disabled:opacity-55'
const enlace = 'text-sm text-slate-500 transition hover:text-slate-900'
</script>

<template>
  <div class="palette-raw relative min-h-screen overflow-hidden bg-[color:var(--login-bg)]">
    <!-- Globo con pulsos de fibra óptica -->
    <div class="pointer-events-none absolute inset-y-0 left-0 w-full opacity-40 lg:w-[64%] lg:opacity-100"><LoginGlobe /></div>
    <div class="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-transparent to-[color:var(--login-bg)]/90 lg:to-[color:var(--login-bg)]" />
    <div class="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(var(--glow-halo),.10),transparent_55%)]" />

    <!-- Mensaje de marca (solo pantallas grandes) -->
    <div class="pointer-events-none absolute bottom-12 left-12 z-10 hidden max-w-md lg:block">
      <p class="mb-3 text-xs font-semibold uppercase tracking-[0.25em] text-acc-600">Gestión de fibra óptica</p>
      <h2 class="text-4xl font-bold leading-tight tracking-tight text-slate-900">Tu red FTTH,<br /><span class="bg-gradient-to-r from-acc-500 to-acc-600 bg-clip-text text-transparent">bajo control.</span></h2>
      <p class="mt-4 text-sm leading-relaxed text-slate-600">OLT, MikroTik, clientes y contratos en un solo lugar, con alertas cuando un equipo deja de responder.</p>
    </div>

    <div class="relative z-10 flex min-h-screen items-center justify-center p-4 lg:justify-end lg:pr-[7%]">
      <div class="anim-fade-up w-full max-w-[26rem]">
        <div class="mb-5 text-center lg:text-left">
          <h1 class="sr-only">{{ BRAND.name }} — {{ BRAND.tagline }}</h1>
          <img :src="logo" :alt="BRAND.name" class="mx-auto h-28 w-auto drop-shadow-[0_8px_20px_rgba(15,23,42,.18)] sm:h-32 lg:mx-0" />
        </div>

        <div :class="['relative overflow-hidden rounded-3xl border border-slate-200/80 bg-white/85 p-7 shadow-2xl shadow-slate-900/10 backdrop-blur-xl sm:p-9', sacudir && 'anim-shake']">
          <!-- Reflejo superior sutil -->
          <div class="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />

          <Transition name="paso" mode="out-in" @after-enter="alEntrarPaso">
            <!-- 1. Correo y contraseña -->
            <form v-if="paso === 'login'" key="login" class="space-y-5" novalidate @submit.prevent="submit">
              <div>
                <p class="text-sm font-medium text-acc-600">{{ saludo }}</p>
                <h2 class="mt-0.5 text-2xl font-semibold tracking-tight text-slate-900">Bienvenido de nuevo</h2>
                <p class="mt-1 text-sm text-slate-500">Ingresa para administrar tu red.</p>
              </div>

              <div v-if="aviso" role="status" class="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-700">
                <CheckCircleIcon class="mt-0.5 size-5 shrink-0" /><span>{{ aviso }}</span>
              </div>
              <div v-if="error" role="alert" class="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
                <ExclamationCircleIcon class="mt-0.5 size-5 shrink-0" /><span>{{ error }}</span>
              </div>

              <div>
                <label for="login-email" class="mb-1.5 block text-sm font-medium text-slate-700">Correo electrónico</label>
                <div class="relative">
                  <EnvelopeIcon class="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
                  <input id="login-email" ref="inputEmail" v-model="email" type="email" required autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="tu@empresa.com" :class="campo" />
                </div>
              </div>

              <div>
                <div class="mb-1.5 flex items-center justify-between">
                  <label for="login-pass" class="block text-sm font-medium text-slate-700">Contraseña</label>
                  <button type="button" class="text-sm font-medium text-acc-600 transition hover:text-acc-500 hover:underline" @click="paso = 'recuperar'">¿Olvidaste tu contraseña?</button>
                </div>
                <div class="relative">
                  <LockClosedIcon class="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
                  <input id="login-pass" ref="inputPass" v-model="password" :type="showPassword ? 'text' : 'password'" required autocomplete="current-password" placeholder="Tu contraseña" :class="[campo, 'pr-12']" @keyup="alTeclaPass" @keydown="alTeclaPass" />
                  <button type="button" class="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-xl text-slate-400 transition hover:text-slate-700"
                    :aria-label="showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'" :aria-pressed="showPassword" @click="showPassword = !showPassword">
                    <EyeSlashIcon v-if="showPassword" class="size-5" /><EyeIcon v-else class="size-5" />
                  </button>
                </div>
                <p v-if="mayusculas" class="mt-1.5 flex items-center gap-1.5 text-xs text-amber-600"><ExclamationCircleIcon class="size-4" /> Tienes activadas las mayúsculas.</p>
              </div>

              <label class="flex cursor-pointer select-none items-center gap-2.5 text-sm text-slate-600">
                <input v-model="recordar" type="checkbox" class="size-4 rounded border-slate-300 bg-white accent-[color:var(--color-acc-500)]" />
                Recordar mi correo en este equipo
              </label>

              <button type="submit" :disabled="loading || !email || !password" :class="boton">
                <svg v-if="loading" class="size-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3.5" class="opacity-25" /><path d="M4 12a8 8 0 018-8" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" /></svg>
                {{ loading ? 'Verificando…' : 'Ingresar' }}
                <ArrowRightIcon v-if="!loading" class="size-5 transition group-hover:translate-x-0.5" />
              </button>
            </form>

            <!-- 2. Verificación en dos pasos -->
            <form v-else-if="paso === 'codigo'" key="codigo" class="space-y-6" @submit.prevent="verificar">
              <div class="text-center sm:text-left">
                <span class="mb-3 grid size-12 place-items-center rounded-2xl bg-acc-500/10 text-acc-600 ring-1 ring-acc-500/20 max-sm:mx-auto"><ShieldCheckIcon class="size-7" /></span>
                <h2 class="text-2xl font-semibold tracking-tight text-slate-900">Un paso más</h2>
                <p class="mt-1 text-sm leading-relaxed text-slate-500">Abre tu app de autenticación y escribe el código de 6 dígitos de {{ BRAND.name }}.</p>
              </div>
              <div v-if="error" role="alert" class="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
                <ExclamationCircleIcon class="mt-0.5 size-5 shrink-0" /><span>{{ error }}</span>
              </div>
              <OtpInput ref="otp" v-model="codigo" :disabled="loading" :error="!!error" @completo="verificar" />
              <button type="submit" :disabled="loading || codigo.length !== 6" :class="boton">
                <svg v-if="loading" class="size-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3.5" class="opacity-25" /><path d="M4 12a8 8 0 018-8" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" /></svg>
                {{ loading ? 'Verificando…' : 'Verificar y entrar' }}
              </button>
              <div class="space-y-2 text-center">
                <button type="button" :class="[enlace, 'inline-flex items-center gap-1.5']" @click="cancelarCodigo"><ArrowLeftIcon class="size-4" /> Usar otra cuenta</button>
                <p class="text-xs text-slate-500">¿Sin acceso a tu teléfono? Pide a otro administrador que desactive la verificación de tu cuenta.</p>
              </div>
            </form>

            <!-- 3. Recuperar contraseña -->
            <form v-else-if="paso === 'recuperar'" key="recuperar" class="space-y-5" novalidate @submit.prevent="recuperar">
              <div>
                <h2 class="text-2xl font-semibold tracking-tight text-slate-900">¿Olvidaste tu contraseña?</h2>
                <p class="mt-1 text-sm leading-relaxed text-slate-500">No te preocupes. Escribe tu correo y te enviaremos un enlace para crear una nueva.</p>
              </div>
              <div v-if="error" role="alert" class="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
                <ExclamationCircleIcon class="mt-0.5 size-5 shrink-0" /><span>{{ error }}</span>
              </div>
              <div>
                <label for="rec-email" class="mb-1.5 block text-sm font-medium text-slate-700">Correo electrónico</label>
                <div class="relative">
                  <EnvelopeIcon class="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
                  <input id="rec-email" v-model="email" type="email" required autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="tu@empresa.com" :class="campo" />
                </div>
              </div>
              <button type="submit" :disabled="loading || !email" :class="boton">
                <svg v-if="loading" class="size-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3.5" class="opacity-25" /><path d="M4 12a8 8 0 018-8" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" /></svg>
                {{ loading ? 'Enviando…' : 'Enviar enlace' }}
              </button>
              <div class="text-center"><button type="button" :class="[enlace, 'inline-flex items-center gap-1.5']" @click="paso = 'login'"><ArrowLeftIcon class="size-4" /> Volver a iniciar sesión</button></div>
            </form>

            <!-- 4. Enlace enviado -->
            <div v-else key="enviado" class="space-y-5 text-center sm:text-left">
              <span class="grid size-12 place-items-center rounded-2xl bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/20 max-sm:mx-auto"><EnvelopeOpenIcon class="size-7" /></span>
              <div>
                <h2 class="text-2xl font-semibold tracking-tight text-slate-900">Revisa tu correo</h2>
                <p class="mt-1 text-sm leading-relaxed text-slate-500">Si <b class="font-semibold text-slate-800">{{ email }}</b> tiene una cuenta, te enviamos un enlace para crear una nueva contraseña. Si no lo ves en unos minutos, revisa la carpeta de spam.</p>
              </div>
              <button type="button" :disabled="loading || enfriamiento > 0" :class="boton" @click="recuperar">{{ enfriamiento > 0 ? `Reenviar en ${enfriamiento} s` : 'Reenviar enlace' }}</button>
              <div class="text-center"><button type="button" :class="[enlace, 'inline-flex items-center gap-1.5']" @click="paso = 'login'"><ArrowLeftIcon class="size-4" /> Volver a iniciar sesión</button></div>
            </div>
          </Transition>
        </div>

        <p class="mt-5 flex items-center justify-center gap-1.5 text-xs text-slate-500 lg:justify-start"><LockClosedIcon class="size-3.5" /> Conexión cifrada · Acceso solo para personal autorizado</p>
        <p class="mt-1 text-center text-xs text-slate-400 lg:text-left">Derechos reservados {{ BRAND.company }} {{ new Date().getFullYear() }}</p>
      </div>
    </div>
  </div>
</template>
