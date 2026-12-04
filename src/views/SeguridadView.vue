<script setup lang="ts">
import { onMounted, ref } from 'vue'
import Panel from '@/components/ui/Panel.vue'
import { useAuthStore, type FactorTotp } from '@/stores/auth'

const auth = useAuthStore()
const factores = ref<FactorTotp[]>([])
const cargando = ref(true)
const error = ref('')
const info = ref('')

async function cargar() {
  try { factores.value = await auth.factores() } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}
onMounted(cargar)

// Alta: nombre → QR + código
const alta = ref<{ id: string; qr: string; secreto: string } | null>(null)
const nombre = ref('Mi teléfono')
const codigo = ref('')
const trabajando = ref(false)

async function empezar() {
  error.value = ''; info.value = ''; trabajando.value = true
  try { alta.value = await auth.iniciarAlta(nombre.value.trim() || 'Mi teléfono'); codigo.value = '' } catch (e) { error.value = (e as Error).message } finally { trabajando.value = false }
}
async function confirmar() {
  if (!alta.value) return
  error.value = ''; trabajando.value = true
  try {
    await auth.confirmarAlta(alta.value.id, codigo.value)
    alta.value = null; info.value = 'Verificación en dos pasos activada. Desde ahora, al iniciar sesión se pedirá el código.'
    await cargar()
  } catch (e) { error.value = (e as Error).message; codigo.value = '' } finally { trabajando.value = false }
}
async function cancelar() {
  if (alta.value) await auth.cancelarAlta(alta.value.id)
  alta.value = null; error.value = ''
}
async function quitar(f: FactorTotp) {
  const unico = factores.value.length === 1
  if (!confirm(unico
    ? `¿Desactivar la verificación en dos pasos?\n\nTu cuenta quedará protegida solo con la contraseña.`
    : `¿Quitar el autenticador «${f.friendly_name ?? 'sin nombre'}»? Ese dispositivo ya no podrá generar códigos.`)) return
  error.value = ''
  try { await auth.quitarFactor(f.id); info.value = unico ? 'Verificación en dos pasos desactivada.' : 'Autenticador quitado.'; await cargar() } catch (e) { error.value = (e as Error).message }
}
const fecha = (s: string) => new Date(s).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
const campo = 'mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm'
</script>

<template>
  <div class="space-y-5">
    <h1 class="text-2xl font-light text-slate-800">Seguridad <small class="text-base text-slate-500">{{ auth.email }}</small></h1>

    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>

    <Panel titulo="Verificación en dos pasos">
      <p class="mb-4 text-sm text-slate-600">
        Además de la contraseña, al iniciar sesión se pide un código de 6 dígitos que cambia cada 30 segundos y que solo genera <b>tu teléfono</b>.
        Aunque alguien conozca tu contraseña, no podrá entrar sin ese código.
      </p>

      <p v-if="cargando" class="text-sm text-slate-500">Cargando…</p>

      <template v-else>
        <div class="mb-4 flex items-center gap-2 text-sm">
          <span :class="['inline-block size-2.5 rounded-full', factores.length ? 'bg-so-green' : 'bg-slate-300']" />
          <b>{{ factores.length ? 'Activada' : 'Desactivada' }}</b>
          <span v-if="!factores.length" class="text-slate-500">· tu cuenta está protegida solo con contraseña</span>
        </div>

        <ul v-if="factores.length" class="mb-4 divide-y divide-slate-100 rounded border border-slate-200">
          <li v-for="f in factores" :key="f.id" class="flex items-center justify-between px-4 py-2.5 text-sm">
            <span><b>{{ f.friendly_name || 'Autenticador' }}</b> <span class="text-slate-400">· agregado el {{ fecha(f.created_at) }}</span></span>
            <button class="text-so-red hover:underline" @click="quitar(f)">Quitar</button>
          </li>
        </ul>

        <!-- Alta -->
        <div v-if="alta" class="rounded border border-slate-200 bg-slate-50 p-4">
          <ol class="mb-3 list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>Instala una app de autenticación en tu teléfono (Google Authenticator, Microsoft Authenticator o Authy).</li>
            <li>En la app elige «Agregar cuenta» y <b>escanea este código QR</b>.</li>
            <li>Escribe aquí el código de 6 dígitos que muestra la app.</li>
          </ol>
          <div class="flex flex-col gap-4 sm:flex-row">
            <img :src="alta.qr" alt="Código QR para la app de autenticación" class="size-44 rounded border bg-white p-1" />
            <div class="min-w-0 flex-1 space-y-3 text-sm">
              <p class="text-xs text-slate-500">¿No puedes escanear? Escribe esta clave en la app: <code class="break-all rounded bg-white px-1.5 py-0.5 font-mono text-slate-800">{{ alta.secreto }}</code></p>
              <form class="space-y-3" @submit.prevent="confirmar">
                <label class="block">Código de la app
                  <input v-model="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" :class="[campo, 'max-w-48 text-center font-mono text-lg tracking-widest']" />
                </label>
                <div class="flex gap-2">
                  <button type="submit" class="rounded bg-so-blue px-4 py-1.5 text-sm text-white disabled:opacity-50" :disabled="trabajando || codigo.replace(/\D/g, '').length !== 6">{{ trabajando ? 'Verificando…' : 'Activar' }}</button>
                  <button type="button" class="rounded border border-slate-300 px-4 py-1.5 text-sm" @click="cancelar">Cancelar</button>
                </div>
              </form>
            </div>
          </div>
        </div>

        <div v-else class="flex flex-wrap items-end gap-3">
          <label class="text-sm">Nombre del dispositivo
            <input v-model="nombre" maxlength="40" :class="[campo, 'w-56']" placeholder="Mi teléfono" />
          </label>
          <button class="rounded bg-so-blue px-4 py-1.5 text-sm text-white disabled:opacity-60" :disabled="trabajando" @click="empezar">
            {{ factores.length ? 'Agregar otro autenticador' : 'Activar verificación en dos pasos' }}
          </button>
        </div>

        <div class="mt-5 rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
          <b>Recomendación:</b> agrega un segundo dispositivo (por ejemplo, el teléfono de otro administrador de confianza o una tablet).
          Si pierdes el único teléfono con la app, otro administrador deberá quitarte la verificación para que puedas volver a entrar.
        </div>
      </template>
    </Panel>
  </div>
</template>
