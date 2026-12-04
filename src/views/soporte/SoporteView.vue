<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { PlusIcon, TrashIcon, PencilSquareIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import AppModal from '@/components/ui/AppModal.vue'
import FormField from '@/components/ui/FormField.vue'
import { api } from '@/lib/api'

interface Grupo { id: string; nombre: string; activo: boolean }
interface Problema { id: string; titulo: string; descripcion_cliente: string; solucion_autogestionable: string | null; requiere_visita: boolean; orden: number; activo: boolean }
interface Ticket { id: string; problema_titulo: string | null; canal: string; telefono: string | null; estado: string; grupo_id: string | null; fecha_visita: string | null; hora_visita: number | null; notas: string | null; created_at: string; clientes: { id: string; nombre_completo: string } | null; contratos: { numero: string } | null; soporte_grupos: { id: string; nombre: string } | null }
interface Slot { fecha: string; hora: number; etiqueta: string }

const ESTADOS = ['pendiente', 'resuelto_autogestion', 'agendado', 'en_proceso', 'resuelto', 'cancelado']
const ETIQ: Record<string, string> = { pendiente: 'Pendiente', resuelto_autogestion: 'Resuelto (autogestión)', agendado: 'Agendado', en_proceso: 'En proceso', resuelto: 'Resuelto', cancelado: 'Cancelado' }
const TONO: Record<string, 'verde' | 'azul' | 'rojo' | 'gris' | 'amarillo'> = { pendiente: 'amarillo', resuelto_autogestion: 'verde', agendado: 'azul', en_proceso: 'azul', resuelto: 'verde', cancelado: 'gris' }
const inp = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm'
const json = (m: string, b?: unknown): RequestInit => ({ method: m, headers: { 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })

const tab = ref<'tickets' | 'problemas' | 'grupos'>('tickets')
const error = ref('')
const tickets = ref<Ticket[]>([]); const problemas = ref<Problema[]>([]); const grupos = ref<Grupo[]>([])
const filtroEstado = ref('')

async function cargarTickets() { try { tickets.value = await api<Ticket[]>(`/soporte/tickets${filtroEstado.value ? `?estado=${filtroEstado.value}` : ''}`); error.value = '' } catch (e) { error.value = (e as Error).message } }
async function cargarProblemas() { try { problemas.value = await api<Problema[]>('/soporte/problemas') } catch (e) { error.value = (e as Error).message } }
async function cargarGrupos() { try { grupos.value = await api<Grupo[]>('/soporte/grupos') } catch (e) { error.value = (e as Error).message } }
watch(filtroEstado, cargarTickets)
onMounted(() => { void cargarTickets(); void cargarProblemas(); void cargarGrupos() })

const fechaVisita = (t: Ticket) => (t.fecha_visita ? `${t.fecha_visita.split('-').reverse().slice(0, 2).join('/')} ${String(t.hora_visita).padStart(2, '0')}:00` : '—')
const cuando = (s: string) => new Date(s).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })
async function cambiar(t: Ticket, campo: 'estado' | 'grupo_id', valor: string) {
  try { Object.assign(t, await api<Ticket>(`/soporte/tickets/${t.id}`, json('PATCH', { [campo]: valor || null }))); error.value = '' }
  catch (e) { error.value = (e as Error).message; await cargarTickets() }
}

// ---- Agendar con los mismos cupos que ve el bot ----
const agendando = ref<{ t: Ticket; slots: Slot[]; elegido: string; err: string } | null>(null)
async function abrirAgendar(t: Ticket) {
  try { agendando.value = { t, slots: await api<Slot[]>('/soporte/disponibilidad?cantidad=24'), elegido: '', err: '' } } catch (e) { error.value = (e as Error).message }
}
async function confirmarAgenda() {
  const a = agendando.value; if (!a) return
  const s = a.slots.find((x) => `${x.fecha}|${x.hora}` === a.elegido); if (!s) { a.err = 'Elige un horario'; return }
  try { await api(`/soporte/tickets/${a.t.id}/agendar`, json('POST', { fecha: s.fecha, hora: s.hora })); agendando.value = null; await cargarTickets() }
  catch (e) { a.err = (e as Error).message; try { a.slots = await api<Slot[]>('/soporte/disponibilidad?cantidad=24'); a.elegido = '' } catch { /* se queda la lista previa */ } }
}

// ---- Alta manual ----
const nuevo = ref<{ problema_id: string; cliente_id: string; contrato_id: string; telefono: string; notas: string; err: string } | null>(null)
const clientes = ref<{ id: string; nombre_completo: string; contratos: { id: string; numero: string }[] }[]>([])
async function abrirNuevo() { if (!clientes.value.length) { try { clientes.value = await api('/clientes') } catch { /* opcional */ } } nuevo.value = { problema_id: '', cliente_id: '', contrato_id: '', telefono: '', notas: '', err: '' } }
const contratosNuevo = computed(() => clientes.value.find((c) => c.id === nuevo.value?.cliente_id)?.contratos ?? [])
async function crearTicket() {
  const n = nuevo.value; if (!n) return
  if (!n.problema_id) { n.err = 'Elige el problema'; return }
  try { await api('/soporte/tickets', json('POST', { problema_id: n.problema_id, cliente_id: n.cliente_id || undefined, contrato_id: n.contrato_id || undefined, telefono: n.telefono || undefined, notas: n.notas || undefined })); nuevo.value = null; await cargarTickets() } catch (e) { n.err = (e as Error).message }
}

// ---- Problemas y grupos ----
const pForm = ref<(Partial<Problema> & { err?: string }) | null>(null)
async function guardarProblema() {
  const f = pForm.value; if (!f) return
  try {
    const cuerpo = { titulo: f.titulo, descripcion_cliente: f.descripcion_cliente, solucion_autogestionable: f.solucion_autogestionable || null, requiere_visita: f.requiere_visita ?? true, orden: Number(f.orden ?? 0), activo: f.activo ?? true }
    await api(f.id ? `/soporte/problemas/${f.id}` : '/soporte/problemas', json(f.id ? 'PATCH' : 'POST', cuerpo)); pForm.value = null; await cargarProblemas()
  } catch (e) { f.err = (e as Error).message }
}
async function borrar(ruta: string, nombre: string, recargar: () => Promise<void>) {
  if (!confirm(`¿Eliminar "${nombre}"?`)) return
  try { await api(ruta, { method: 'DELETE' }); await recargar() } catch (e) { error.value = (e as Error).message }
}
const gForm = ref<(Partial<Grupo> & { err?: string }) | null>(null)
async function guardarGrupo() {
  const f = gForm.value; if (!f) return
  try { await api(f.id ? `/soporte/grupos/${f.id}` : '/soporte/grupos', json(f.id ? 'PATCH' : 'POST', { nombre: f.nombre, activo: f.activo ?? true })); gForm.value = null; await cargarGrupos() } catch (e) { f.err = (e as Error).message }
}
async function alternarGrupo(g: Grupo) { try { await api(`/soporte/grupos/${g.id}`, json('PATCH', { activo: !g.activo })); await cargarGrupos() } catch (e) { error.value = (e as Error).message } }
const activos = computed(() => grupos.value.filter((g) => g.activo).length)
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-2xl font-light text-slate-800">Soporte técnico</h1>
      <button v-if="tab === 'tickets'" class="flex items-center gap-1 rounded bg-so-blue px-3 py-2 text-sm text-white" @click="abrirNuevo"><PlusIcon class="size-4" /> Nuevo ticket</button>
      <button v-else-if="tab === 'problemas'" class="flex items-center gap-1 rounded bg-so-blue px-3 py-2 text-sm text-white" @click="pForm = { titulo: '', descripcion_cliente: '', solucion_autogestionable: '', requiere_visita: true, orden: (problemas.at(-1)?.orden ?? 0) + 1, activo: true }"><PlusIcon class="size-4" /> Nuevo problema</button>
      <button v-else class="flex items-center gap-1 rounded bg-so-blue px-3 py-2 text-sm text-white" @click="gForm = { nombre: `Grupo ${grupos.length + 1}`, activo: true }"><PlusIcon class="size-4" /> Nuevo grupo</button>
    </header>
    <nav class="flex gap-1 border-b border-slate-300">
      <button v-for="[id, l] in ([['tickets', 'Tickets'], ['problemas', 'Problemas comunes'], ['grupos', 'Grupos de coordinación']] as const)" :key="id" :class="['-mb-px border-b-2 px-4 py-2 text-sm', tab === id ? 'border-so-blue font-semibold text-so-blue' : 'border-transparent text-slate-500 hover:text-slate-800']" @click="tab = id">{{ l }}</button>
    </nav>
    <p v-if="error" class="flex justify-between rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700"><span>{{ error }}</span><button aria-label="Cerrar" @click="error = ''">✕</button></p>

    <Panel v-if="tab === 'tickets'">
      <template #acciones><select v-model="filtroEstado" class="rounded border border-slate-300 px-2 py-1.5 text-sm" aria-label="Estado"><option value="">Todos los estados</option><option v-for="e in ESTADOS" :key="e" :value="e">{{ ETIQ[e] }}</option></select></template>
      <div class="overflow-x-auto"><table class="w-full text-sm">
        <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-2 pr-3">Creado</th><th class="pr-3">Cliente</th><th class="pr-3">Problema</th><th class="pr-3">Canal</th><th class="pr-3">Estado</th><th class="pr-3">Visita</th><th class="pr-3">Grupo</th><th /></tr></thead>
        <tbody>
          <tr v-for="t in tickets" :key="t.id" class="border-b border-slate-100 align-top">
            <td class="whitespace-nowrap py-2 pr-3 text-xs">{{ cuando(t.created_at) }}</td>
            <td class="pr-3"><RouterLink v-if="t.clientes" :to="`/clientes/${t.clientes.id}`" class="text-so-blue hover:underline">{{ t.clientes.nombre_completo }}</RouterLink><span v-else class="text-slate-400">{{ t.telefono ?? 'Sin cliente' }}</span><small v-if="t.contratos" class="block text-slate-400">{{ t.contratos.numero }}</small></td>
            <td class="pr-3">{{ t.problema_titulo ?? '—' }}<small v-if="t.notas" class="block text-slate-500">{{ t.notas }}</small></td>
            <td class="pr-3"><Badge :tono="t.canal === 'whatsapp' ? 'verde' : 'gris'">{{ t.canal === 'whatsapp' ? 'WhatsApp' : 'Panel' }}</Badge></td>
            <td class="pr-3"><select :value="t.estado" class="rounded border border-slate-300 px-1.5 py-1 text-xs" :aria-label="`Estado del ticket`" @change="cambiar(t, 'estado', ($event.target as HTMLSelectElement).value)"><option v-for="e in ESTADOS.filter((x) => x !== 'agendado' || t.estado === 'agendado')" :key="e" :value="e">{{ ETIQ[e] }}</option></select> <Badge :tono="TONO[t.estado] ?? 'gris'" class="ml-1">{{ ETIQ[t.estado] }}</Badge></td>
            <td class="whitespace-nowrap pr-3">{{ fechaVisita(t) }}</td>
            <td class="pr-3"><select :value="t.grupo_id ?? ''" class="rounded border border-slate-300 px-1.5 py-1 text-xs" aria-label="Grupo" @change="cambiar(t, 'grupo_id', ($event.target as HTMLSelectElement).value)"><option value="">—</option><option v-for="g in grupos" :key="g.id" :value="g.id">{{ g.nombre }}</option></select></td>
            <td class="whitespace-nowrap text-right"><button v-if="!['resuelto', 'resuelto_autogestion', 'cancelado'].includes(t.estado)" class="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50" @click="abrirAgendar(t)">{{ t.estado === 'agendado' ? 'Reagendar' : 'Agendar' }}</button></td>
          </tr>
          <tr v-if="!tickets.length"><td colspan="8" class="py-6 text-center text-slate-500">Sin tickets.</td></tr>
        </tbody></table></div>
    </Panel>

    <Panel v-else-if="tab === 'problemas'">
      <p class="mb-3 text-xs text-slate-500">Lo que ve el cliente en el menú de «Reportar una falla». Sin solución autogestionable, el bot va directo a agendar la visita.</p>
      <table class="w-full text-sm"><thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="w-12 py-2">Orden</th><th>Título</th><th>Solución autogestionable</th><th>Estado</th><th /></tr></thead>
        <tbody><tr v-for="p in problemas" :key="p.id" class="border-b border-slate-100 align-top"><td class="py-2">{{ p.orden }}</td><td class="pr-3 font-medium">{{ p.titulo }}<small class="block font-normal text-slate-500">{{ p.descripcion_cliente }}</small></td><td class="pr-3 text-slate-600">{{ p.solucion_autogestionable ?? 'Siempre va a visita' }}</td><td><Badge :tono="p.activo ? 'verde' : 'gris'">{{ p.activo ? 'Activo' : 'Inactivo' }}</Badge></td>
          <td class="whitespace-nowrap text-right"><button class="mr-2 text-slate-500 hover:text-so-blue" title="Editar" @click="pForm = { ...p }"><PencilSquareIcon class="inline size-4" /></button><button class="text-so-red" title="Eliminar" @click="borrar(`/soporte/problemas/${p.id}`, p.titulo, cargarProblemas)"><TrashIcon class="inline size-4" /></button></td></tr></tbody></table>
    </Panel>

    <Panel v-else>
      <p class="mb-3 text-xs text-slate-500">Cada bloque de 1 hora (08:00–20:00) admite tantas visitas como grupos activos: <b>{{ activos }}</b> ahora. Un grupo inactivo libera su capacidad.</p>
      <ul class="divide-y divide-slate-100"><li v-for="g in grupos" :key="g.id" class="flex items-center gap-3 py-2"><span class="font-medium">{{ g.nombre }}</span><Badge :tono="g.activo ? 'verde' : 'gris'">{{ g.activo ? 'Activo' : 'Inactivo' }}</Badge>
        <span class="ml-auto flex items-center gap-3 text-sm"><button class="text-slate-600 hover:text-so-blue" @click="alternarGrupo(g)">{{ g.activo ? 'Desactivar' : 'Activar' }}</button><button class="text-slate-500 hover:text-so-blue" title="Renombrar" @click="gForm = { ...g }"><PencilSquareIcon class="size-4" /></button><button class="text-so-red" title="Eliminar" @click="borrar(`/soporte/grupos/${g.id}`, g.nombre, cargarGrupos)"><TrashIcon class="size-4" /></button></span></li></ul>
    </Panel>

    <AppModal v-if="agendando" :titulo="`Agendar visita — ${agendando.t.problema_titulo ?? 'ticket'}`" @close="agendando = null">
      <p v-if="agendando.err" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ agendando.err }}</p>
      <p v-if="!agendando.slots.length" class="text-sm text-slate-500">No hay horarios disponibles (¿hay grupos activos?).</p>
      <div class="grid max-h-80 gap-1.5 overflow-y-auto sm:grid-cols-2"><label v-for="s in agendando.slots" :key="`${s.fecha}${s.hora}`" class="flex cursor-pointer items-center gap-2 rounded border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50"><input v-model="agendando.elegido" type="radio" :value="`${s.fecha}|${s.hora}`" />{{ s.etiqueta }}</label></div>
      <p class="mt-2 text-xs text-slate-500">El sistema asigna el grupo automáticamente.</p>
      <div class="mt-3 flex justify-end gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="agendando = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white" @click="confirmarAgenda">Agendar</button></div>
    </AppModal>

    <AppModal v-if="nuevo" titulo="Nuevo ticket" @close="nuevo = null">
      <p v-if="nuevo.err" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ nuevo.err }}</p>
      <form class="grid gap-3" @submit.prevent="crearTicket">
        <FormField label="Problema" required><select v-model="nuevo.problema_id" :class="inp"><option value="">— Seleccionar —</option><option v-for="p in problemas.filter((x) => x.activo)" :key="p.id" :value="p.id">{{ p.titulo }}</option></select></FormField>
        <FormField label="Cliente"><select v-model="nuevo.cliente_id" :class="inp" @change="nuevo!.contrato_id = ''"><option value="">— Sin cliente —</option><option v-for="c in clientes" :key="c.id" :value="c.id">{{ c.nombre_completo }}</option></select></FormField>
        <FormField label="Contrato"><select v-model="nuevo.contrato_id" :disabled="!nuevo.cliente_id" :class="inp"><option value="">—</option><option v-for="k in contratosNuevo" :key="k.id" :value="k.id">{{ k.numero }}</option></select></FormField>
        <FormField label="Teléfono de contacto"><input v-model="nuevo.telefono" inputmode="tel" :class="inp" /></FormField>
        <FormField label="Notas"><textarea v-model="nuevo.notas" rows="2" :class="inp" /></FormField>
        <div class="flex justify-end gap-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="nuevo = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">Crear</button></div>
      </form>
    </AppModal>

    <AppModal v-if="pForm" :titulo="pForm.id ? 'Editar problema' : 'Nuevo problema'" @close="pForm = null">
      <p v-if="pForm.err" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ pForm.err }}</p>
      <form class="grid gap-3" @submit.prevent="guardarProblema">
        <FormField label="Título (lo que ve el cliente)" required><input v-model="pForm.titulo" :class="inp" /></FormField>
        <FormField label="Descripción para el cliente" required><textarea v-model="pForm.descripcion_cliente" rows="2" :class="inp" /></FormField>
        <FormField label="Solución autogestionable" help="Vacío = el bot agenda la visita directo."><textarea v-model="pForm.solucion_autogestionable" rows="3" :class="inp" /></FormField>
        <div class="grid grid-cols-2 gap-3"><FormField label="Orden"><input v-model.number="pForm.orden" type="number" min="0" :class="inp" /></FormField><FormField label="Estado"><select v-model="pForm.activo" :class="inp"><option :value="true">Activo</option><option :value="false">Inactivo</option></select></FormField></div>
        <div class="flex justify-end gap-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="pForm = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">Guardar</button></div>
      </form>
    </AppModal>

    <AppModal v-if="gForm" :titulo="gForm.id ? 'Renombrar grupo' : 'Nuevo grupo'" @close="gForm = null">
      <p v-if="gForm.err" class="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ gForm.err }}</p>
      <form class="grid gap-3" @submit.prevent="guardarGrupo"><FormField label="Nombre" required><input v-model="gForm.nombre" :class="inp" /></FormField>
        <div class="flex justify-end gap-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="gForm = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">Guardar</button></div></form>
    </AppModal>
  </div>
</template>
