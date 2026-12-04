<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { PlusIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import { api } from '@/lib/api'

interface Servidor { id: string; nombre: string; nbi_url: string; usuario: string | null; tiene_password: boolean; activo: boolean; principal: boolean; dispositivos: number }
const servidores = ref<Servidor[]>([])
const error = ref(''); const info = ref(''); const cargando = ref(true)
const form = ref<null | { id: string; nombre: string; nbi_url: string; usuario: string; password: string; activo: boolean; tienePass: boolean }>(null)
const guardando = ref(false); const probando = ref<string | null>(null); const resultado = reactive<Record<string, { ok: boolean; mensaje: string; ms: number }>>({})
const J = (m: string, b: unknown): RequestInit => ({ method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })

async function cargar() { try { servidores.value = await api<Servidor[]>('/genieacs/servidores'); error.value = '' } catch (e) { error.value = (e as Error).message } finally { cargando.value = false } }
onMounted(cargar)

const nuevo = () => { form.value = { id: '', nombre: '', nbi_url: 'http://', usuario: '', password: '', activo: true, tienePass: false } }
const editar = (s: Servidor) => { form.value = { id: s.id, nombre: s.nombre, nbi_url: s.nbi_url, usuario: s.usuario ?? '', password: '', activo: s.activo, tienePass: s.tiene_password } }
async function guardar() {
  const f = form.value; if (!f) return
  guardando.value = true; error.value = ''
  try {
    const b = { nombre: f.nombre, nbi_url: f.nbi_url, usuario: f.usuario || null, password: f.password, activo: f.activo }
    await api(f.id ? `/genieacs/servidores/${f.id}` : '/genieacs/servidores', J(f.id ? 'PATCH' : 'POST', b))
    info.value = f.id ? 'Servidor actualizado' : 'Servidor agregado: pulsa «Probar» y luego sincroniza en TR-069'
    form.value = null; await cargar()
  } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}
async function probar(id: string | null, datos?: { nbi_url: string; usuario: string; password: string }) {
  const clave = id ?? 'form'; probando.value = clave
  try { resultado[clave] = await api(`/genieacs/servidores/probar`, J('POST', { id: id ?? undefined, nbi_url: datos?.nbi_url, usuario: datos?.usuario || null, password: datos?.password })) } catch (e) { resultado[clave] = { ok: false, mensaje: (e as Error).message, ms: 0 } } finally { probando.value = null }
}
async function eliminar(s: Servidor) {
  if (!confirm(`¿Eliminar el servidor "${s.nombre}"?`)) return
  try { await api(`/genieacs/servidores/${s.id}`, { method: 'DELETE' }); await cargar() } catch (e) { error.value = (e as Error).message }
}
async function alternar(s: Servidor) { try { await api(`/genieacs/servidores/${s.id}`, J('PATCH', { activo: !s.activo })); await cargar() } catch (e) { error.value = (e as Error).message } }
const inp = 'mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">Servidores TR-069 <small class="text-base text-slate-500">GenieACS</small></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/tr069" class="text-so-blue">TR-069</RouterLink> / Servidores</p>
      </div>
      <button class="flex items-center gap-1 rounded bg-so-blue px-4 py-2 text-sm font-medium text-white" @click="nuevo"><PlusIcon class="size-4" /> Agregar servidor</button>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-if="info" class="rounded bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{{ info }}</p>

    <Panel v-if="form" :titulo="form.id ? 'Editar servidor' : 'Nuevo servidor'">
      <form class="grid gap-3 md:grid-cols-2" @submit.prevent="guardar">
        <label class="text-sm">Nombre<input v-model="form.nombre" required :class="inp" placeholder="ACS Sucursal Norte" /></label>
        <label class="text-sm">URL de la NBI<input v-model="form.nbi_url" required :class="inp" placeholder="http://10.0.0.5:7557" /><small class="text-slate-500">Puerto NBI de GenieACS (7557 por defecto). Debe ser alcanzable desde el servidor del panel.</small></label>
        <label class="text-sm">Usuario <span class="text-slate-400">(opcional)</span><input v-model="form.usuario" autocomplete="off" :class="inp" /></label>
        <label class="text-sm">Contraseña <span class="text-slate-400">(opcional)</span><input v-model="form.password" type="password" autocomplete="new-password" :class="inp" :placeholder="form.tienePass ? 'Déjala vacía para conservar la actual' : ''" /></label>
        <label class="flex items-center gap-2 text-sm"><input v-model="form.activo" type="checkbox" /> Activo (se sincroniza y se consulta)</label>
        <div class="flex flex-wrap items-center gap-2 md:col-span-2">
          <button :disabled="guardando" class="rounded bg-so-blue px-5 py-2 text-sm text-white disabled:opacity-60">{{ guardando ? 'Guardando…' : 'Guardar' }}</button>
          <button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" :disabled="probando === 'form'" @click="probar(form.id || null, form)">{{ probando === 'form' ? 'Probando…' : 'Probar conexión' }}</button>
          <button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="form = null">Cancelar</button>
          <span v-if="resultado.form" :class="['text-sm', resultado.form.ok ? 'text-so-green' : 'text-so-red']">{{ resultado.form.mensaje }}<template v-if="resultado.form.ok"> ({{ resultado.form.ms }} ms)</template></span>
        </div>
      </form>
    </Panel>

    <Panel>
      <p v-if="cargando" class="text-sm text-slate-500">Cargando…</p>
      <table v-else class="w-full text-sm"><thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-1.5 pr-3">Servidor</th><th class="pr-3">NBI</th><th class="pr-3">Dispositivos</th><th class="pr-3">Estado</th><th /></tr></thead><tbody>
        <tr v-for="s in servidores" :key="s.id" class="border-b border-slate-100 align-top">
          <td class="py-2 pr-3 font-medium">{{ s.nombre }}<Badge v-if="s.principal" class="ml-2" tono="azul">principal</Badge></td>
          <td class="pr-3 font-mono text-xs">{{ s.nbi_url }}<small v-if="s.usuario" class="block font-sans text-slate-500">usuario: {{ s.usuario }}{{ s.tiene_password ? ' · contraseña guardada' : '' }}</small></td>
          <td class="pr-3">{{ s.dispositivos }}</td>
          <td class="pr-3"><Badge :tono="s.activo ? 'verde' : 'gris'">{{ s.activo ? 'Activo' : 'Inactivo' }}</Badge>
            <p v-if="resultado[s.id]" :class="['mt-1 text-xs', resultado[s.id]!.ok ? 'text-so-green' : 'text-so-red']">{{ resultado[s.id]!.mensaje }}</p></td>
          <td class="whitespace-nowrap text-right">
            <button class="mr-1 rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50" :disabled="probando === s.id" @click="probar(s.id)">{{ probando === s.id ? 'Probando…' : 'Probar' }}</button>
            <template v-if="!s.principal">
              <button class="mr-1 rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50" @click="editar(s)">Editar</button>
              <button class="mr-1 rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50" @click="alternar(s)">{{ s.activo ? 'Desactivar' : 'Activar' }}</button>
              <button class="rounded border border-so-red px-2 py-1 text-xs text-so-red hover:bg-red-50" @click="eliminar(s)">Eliminar</button>
            </template>
            <small v-else class="text-slate-400">se define en GENIEACS_NBI</small>
          </td>
        </tr>
      </tbody></table>
    </Panel>
  </div>
</template>
