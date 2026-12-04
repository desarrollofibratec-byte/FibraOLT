<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ExclamationCircleIcon, EyeIcon, EyeSlashIcon } from '@heroicons/vue/24/outline'
import { BRAND } from '@/config/brand'
import logo from '@/assets/logo-claro.webp'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()
const nueva = ref('')
const repetir = ref('')
const codigo = ref('')
const ver = ref(false)
const error = ref('')
const loading = ref(false)
const listo = ref(false)

// El enlace del correo inicia una sesión temporal; si no hay sesión, el enlace venció o ya se usó
onMounted(async () => {
  await new Promise((r) => setTimeout(r, 400)) // da tiempo a que Supabase procese el enlace
  listo.value = auth.isLoggedIn
})

const necesitaCodigo = computed(() => auth.requiereMfa)
const coincide = computed(() => nueva.value === repetir.value)
const valida = computed(() => nueva.value.length >= 8 && coincide.value)

async function guardar() {
  error.value = ''
  if (!valida.value) { error.value = nueva.value.length < 8 ? 'La contraseña debe tener al menos 8 caracteres' : 'Las contraseñas no coinciden'; return }
  loading.value = true
  try {
    await auth.cambiarPassword(nueva.value)
    await auth.logout() // por seguridad se vuelve a iniciar sesión con la contraseña nueva
    await router.push({ name: 'login', query: { reset: 'ok' } })
  } catch (e) {
    const m = (e as Error).message
    error.value = /same|different/i.test(m) ? 'La nueva contraseña debe ser distinta a la anterior' : /weak|short|at least/i.test(m) ? 'La contraseña es muy débil: usa más caracteres, mezcla letras y números' : m
  } finally { loading.value = false }
}
async function verificar() {
  error.value = ''; loading.value = true
  try { await auth.verificarCodigo(codigo.value); codigo.value = '' } catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}

const input =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-slate-900 placeholder-slate-400 shadow-sm outline-none transition hover:border-slate-400 focus:border-acc-500 focus:ring-2 focus:ring-acc-500/25'
const boton =
  'flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-acc-500 to-acc-600 font-semibold text-white shadow-lg shadow-acc-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-55'
</script>

<template>
  <div class="palette-raw relative flex min-h-screen items-center justify-center overflow-hidden bg-[color:var(--login-bg)] p-4">
    <div class="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-acc-500/15 blur-3xl" />
    <div class="relative w-full max-w-md">
      <div class="mb-8 text-center">
        <h1 class="sr-only">{{ BRAND.name }}</h1>
        <img :src="logo" :alt="BRAND.name" class="mx-auto h-24 w-auto drop-shadow-[0_8px_20px_rgba(15,23,42,.18)]" />
      </div>

      <div class="space-y-5 rounded-3xl border border-slate-200/80 bg-white/85 p-7 shadow-2xl shadow-slate-900/10 backdrop-blur-xl sm:p-9">
        <div role="alert" v-if="error" class="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700">
          <ExclamationCircleIcon class="mt-0.5 size-5 shrink-0" /><span>{{ error }}</span>
        </div>

        <!-- Enlace inválido o vencido -->
        <div v-if="!listo" class="space-y-4">
          <h2 class="text-xl font-semibold tracking-tight text-slate-900">Enlace no válido</h2>
          <p class="text-sm text-slate-500">Este enlace ya se usó o venció. Los enlaces de recuperación duran poco tiempo y sirven una sola vez. Solicita uno nuevo.</p>
          <button :class="boton" @click="router.push({ name: 'login' })">Volver a iniciar sesión</button>
        </div>

        <!-- Cuenta con verificación en dos pasos: primero el código -->
        <form v-else-if="necesitaCodigo" class="space-y-5" @submit.prevent="verificar">
          <div>
            <h2 class="text-xl font-semibold tracking-tight text-slate-900">Confirma que eres tú</h2>
            <p class="text-sm text-slate-500">Tu cuenta tiene verificación en dos pasos. Escribe el código de 6 dígitos de tu app de autenticación para continuar.</p>
          </div>
          <input v-model="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" aria-label="Código de 6 dígitos" :class="[input, 'text-center font-mono text-2xl tracking-[0.5em]']" />
          <button type="submit" :disabled="loading || codigo.replace(/\D/g, '').length !== 6" :class="boton">{{ loading ? 'Verificando…' : 'Verificar' }}</button>
        </form>

        <!-- Nueva contraseña -->
        <form v-else class="space-y-5" @submit.prevent="guardar">
          <div>
            <h2 class="text-xl font-semibold tracking-tight text-slate-900">Crea tu nueva contraseña</h2>
            <p class="text-sm text-slate-500">Mínimo 8 caracteres. Usa letras y números para que sea más segura.</p>
          </div>
          <label class="block text-sm font-medium text-slate-700">
            Nueva contraseña
            <div class="relative mt-1.5">
              <input v-model="nueva" :type="ver ? 'text' : 'password'" required minlength="8" autocomplete="new-password" :class="[input, 'pr-11']" />
              <button type="button" class="absolute inset-y-0 right-0 grid w-11 place-items-center text-slate-400 hover:text-slate-700" :aria-label="ver ? 'Ocultar' : 'Mostrar'" @click="ver = !ver">
                <EyeSlashIcon v-if="ver" class="size-5" /><EyeIcon v-else class="size-5" />
              </button>
            </div>
          </label>
          <label class="block text-sm font-medium text-slate-700">
            Repite la contraseña
            <input v-model="repetir" :type="ver ? 'text' : 'password'" required autocomplete="new-password" :class="[input, 'mt-1.5']" />
            <span v-if="repetir && !coincide" class="mt-1 block text-xs text-red-600">No coinciden</span>
          </label>
          <button type="submit" :disabled="loading || !valida" :class="boton">{{ loading ? 'Guardando…' : 'Guardar contraseña' }}</button>
        </form>
      </div>
    </div>
  </div>
</template>
