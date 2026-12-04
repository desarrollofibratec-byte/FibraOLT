<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { PlusIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import AppModal from '@/components/ui/AppModal.vue'
import FormField from '@/components/ui/FormField.vue'
import Badge from '@/components/ui/Badge.vue'
import { api } from '@/lib/api'

type Nivel = 'ninguno' | 'lectura' | 'escritura'
interface Usuario { id: string; nombre: string | null; email: string | null; rol: string; permisos: Record<string, Nivel> }
const NIVELES: [Nivel, string][] = [['ninguno', 'Sin acceso'], ['lectura', 'Ver'], ['escritura', 'Ver y editar']]
const OPERADOR = ['olt', 'tr069', 'infraestructura', 'mikrotik', 'streaming', 'soporte']
const inp = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm'
const json = (b: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })

const lista = ref<Usuario[]>([]); const modulos = ref<{ id: string; nombre: string }[]>([])
const error = ref(''); const info = ref(''); const cambios = reactive<Record<string, Record<string, Nivel>>>({})
const nuevo = ref<{ nombre: string; email: string; password: string; rol: string; permisos: Record<string, Nivel> } | null>(null)

const vacia = () => Object.fromEntries(modulos.value.map((m) => [m.id, 'ninguno'])) as Record<string, Nivel>
const porRol = (rol: string) => { const p = vacia(); if (rol === 'operador') for (const m of OPERADOR) p[m] = 'escritura'; return p }
async function cargar() {
  try { error.value = ''
    const [m, u] = await Promise.all([api<{ modulos: { id: string; nombre: string }[] }>('/permisos/modulos'), api<Usuario[]>('/usuarios')])
    modulos.value = m.modulos; lista.value = u; for (const x of u) cambios[x.id] = { ...x.permisos }
  } catch (e) { error.value = (e as Error).message }
}
onMounted(cargar)
async function guardar(u: Usuario) {
  try { error.value = ''; await api(`/usuarios/${u.id}/permisos`, json({ permisos: cambios[u.id] }, 'PATCH')); info.value = `Permisos de ${u.nombre ?? u.email} guardados`; await cargar() } catch (e) { error.value = (e as Error).message }
}
async function cambiarRol(u: Usuario, rol: string) {
  try { error.value = ''; await api(`/me/usuarios/${u.id}`, json({ rol }, 'PATCH')); await cargar() } catch (e) { error.value = (e as Error).message; await cargar() }
}
async function crear() {
  try { error.value = ''; await api('/usuarios', json(nuevo.value)); nuevo.value = null; info.value = 'Usuario creado'; await cargar() } catch (e) { error.value = (e as Error).message }
}
const abrirNuevo = () => { nuevo.value = { nombre: '', email: '', password: '', rol: 'operador', permisos: porRol('operador') } }
</script>

<template>
  <div class="space-y-4">
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-if="info" class="rounded border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-800">{{ info }}</p>
    <Panel titulo="Usuarios y privilegios">
      <template #acciones><button class="rounded bg-so-blue px-4 py-2 text-sm text-white" @click="abrirNuevo"><PlusIcon class="mr-1 inline size-4" />Nuevo usuario</button></template>
      <div class="overflow-x-auto">
        <table class="w-full text-left text-sm">
          <thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2 pr-3">Usuario</th><th class="pr-3">Rol</th><th v-for="m in modulos" :key="m.id" class="pr-2">{{ m.nombre }}</th><th /></tr></thead>
          <tbody>
            <tr v-for="u in lista" :key="u.id" class="border-b border-slate-100 align-top">
              <td class="py-2 pr-3"><b>{{ u.nombre ?? '—' }}</b><small class="block text-slate-500">{{ u.email }}</small></td>
              <td class="pr-3"><select :value="u.rol" class="rounded border border-slate-300 px-1 py-1 text-xs" @change="cambiarRol(u, ($event.target as HTMLSelectElement).value)"><option value="admin">admin</option><option value="contador">contador</option><option value="operador">operador</option><option v-if="!['admin','contador','operador'].includes(u.rol)" :value="u.rol">{{ u.rol }}</option></select></td>
              <template v-if="u.rol === 'admin'"><td :colspan="modulos.length" class="pr-2 text-xs text-slate-500"><Badge tono="verde">Acceso total</Badge></td></template>
              <template v-else><td v-for="m in modulos" :key="m.id" class="pr-2"><select v-model="cambios[u.id]![m.id]" class="rounded border border-slate-300 px-1 py-1 text-xs"><option v-for="[v, l] in NIVELES" :key="v" :value="v">{{ l }}</option></select></td></template>
              <td><button v-if="u.rol !== 'admin'" class="rounded bg-so-blue px-3 py-1 text-xs text-white" @click="guardar(u)">Guardar</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
    <AppModal v-if="nuevo" titulo="Nuevo usuario" ancho="max-w-3xl" @close="nuevo = null">
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="crear">
        <FormField label="Nombre" required><input v-model="nuevo.nombre" :class="inp" required /></FormField>
        <FormField label="Correo" required><input v-model="nuevo.email" type="email" :class="inp" required /></FormField>
        <FormField label="Contraseña temporal" required help="Mínimo 8 caracteres. Se la entregas tú; no depende del envío de correos."><input v-model="nuevo.password" type="text" minlength="8" :class="inp" required /></FormField>
        <FormField label="Rol"><select v-model="nuevo.rol" :class="inp" @change="nuevo!.permisos = porRol(nuevo!.rol)"><option value="operador">operador</option><option value="contador">contador</option><option value="admin">admin</option></select></FormField>
        <div v-if="nuevo.rol !== 'admin'" class="grid gap-2 sm:col-span-2 sm:grid-cols-2">
          <label v-for="m in modulos" :key="m.id" class="flex items-center justify-between gap-2 text-sm">{{ m.nombre }}<select v-model="nuevo.permisos[m.id]" class="rounded border border-slate-300 px-1 py-1 text-xs"><option v-for="[v, l] in NIVELES" :key="v" :value="v">{{ l }}</option></select></label>
        </div>
        <div class="flex justify-end gap-2 sm:col-span-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="nuevo = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">Crear</button></div>
      </form>
    </AppModal>
  </div>
</template>
