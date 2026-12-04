<script setup lang="ts">
import { ref } from 'vue'
import { EyeIcon, EyeSlashIcon } from '@heroicons/vue/24/outline'
import AppModal from '@/components/ui/AppModal.vue'
import MkReadTab from './MkReadTab.vue'
import { useMikrotikNetworkStore, type Fila } from '@/stores/mikrotikNetwork'

const props = defineProps<{ deviceId: string }>()
const net = useMikrotikNetworkStore()

const editando = ref<Fila | null>(null)
const nueva = ref('')
const ver = ref(false) // toggle mostrar/ocultar para verificar lo que se escribe antes de guardar
const guardando = ref(false)
const error = ref('')
const info = ref('')

function abrir(u: Fila) { editando.value = u; nueva.value = ''; ver.value = false; error.value = '' }
async function guardar() {
  if (!editando.value?.['.id']) return
  guardando.value = true; error.value = ''
  try {
    const r = await net.cambiarPassword(props.deviceId, editando.value['.id'], nueva.value)
    info.value = r.actualizada_en_sistema
      ? `Contraseña de «${editando.value.name}» cambiada. Era el usuario de conexión del sistema: también se actualizó la guardada.`
      : `Contraseña de «${editando.value.name}» cambiada.`
    editando.value = null
  } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}
async function alternar(u: Fila, recargar: () => Promise<void>) {
  error.value = ''; info.value = ''
  const deshabilitar = u.disabled !== 'true'
  if (deshabilitar && !confirm(`¿Deshabilitar al usuario «${u.name}»?`)) return
  try { await net.estadoUsuario(props.deviceId, u['.id']!, deshabilitar); await recargar() }
  catch (e) { info.value = ''; error.value = (e as Error).message }
}
</script>

<template>
  <div class="space-y-3">
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>
    <p v-if="error && !editando" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <MkReadTab :device-id="deviceId" ruta="users" titulo="Usuarios administradores del router"
      :columnas="[{ key: 'name', label: 'Usuario' }, { key: 'group', label: 'Grupo' }, { key: 'address', label: 'Permitido desde' }, { key: 'last-logged-in', label: 'Último acceso' }, { key: 'disabled', label: 'Deshabilitado', bool: true }]">
      <template #acciones="{ row, recargar }">
        <button class="text-xs text-so-blue hover:underline" @click="abrir(row)">Cambiar contraseña</button>
        <button class="text-xs text-slate-500 hover:underline" @click="alternar(row, recargar)">{{ row.disabled === 'true' ? 'Habilitar' : 'Deshabilitar' }}</button>
      </template>
    </MkReadTab>

    <AppModal v-if="editando" :titulo="`Cambiar contraseña — ${editando.name}`" @close="editando = null">
      <form class="space-y-3" @submit.prevent="guardar">
        <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{{ error }}</p>
        <label class="block text-sm font-medium text-slate-700">Nueva contraseña
          <span class="relative mt-1 block">
            <input v-model="nueva" :type="ver ? 'text' : 'password'" required minlength="4" maxlength="128" autocomplete="new-password"
              class="w-full rounded border border-slate-300 px-3 py-2 pr-10 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20" />
            <button type="button" class="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" :aria-label="ver ? 'Ocultar' : 'Mostrar'" @click="ver = !ver">
              <EyeSlashIcon v-if="ver" class="size-5" /><EyeIcon v-else class="size-5" />
            </button>
          </span>
        </label>
        <div class="flex justify-end gap-2">
          <button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="editando = null">Cancelar</button>
          <button type="submit" :disabled="guardando || nueva.length < 4" class="rounded bg-so-blue px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{{ guardando ? 'Guardando…' : 'Cambiar contraseña' }}</button>
        </div>
      </form>
    </AppModal>
  </div>
</template>
