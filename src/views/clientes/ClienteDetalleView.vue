<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { PlusIcon, TrashIcon, PencilSquareIcon, SignalIcon, SignalSlashIcon, LinkIcon, ClockIcon, Cog6ToothIcon } from '@heroicons/vue/24/outline'
import VincularOntModal from '@/components/clientes/VincularOntModal.vue'
import CorteModal from '@/components/clientes/CorteModal.vue'
import ServicioRedModal from '@/components/clientes/ServicioRedModal.vue'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import NapAsignar from '@/components/infra/NapAsignar.vue'
import { useClientesStore, type Contrato, type EventoContrato } from '@/stores/clientes'
import { useCatalogosStore } from '@/stores/catalogos'
import { BRANDS } from '@/config/olt-brands'

const route = useRoute()
const router = useRouter()
const store = useClientesStore()
const catalogos = useCatalogosStore()
const id = route.params.id as string

const error = ref('')
const nuevoPlan = ref('')
const creando = ref(false)

const c = computed(() => store.actual)
const aviso = ref('')
const vincularA = ref<Contrato | null>(null)
const corteA = ref<{ k: Contrato; accion: 'cortar' | 'reconectar' } | null>(null)
const servicioA = ref<Contrato | null>(null)
const historial = reactive<Record<string, EventoContrato[] | undefined>>({})
const ETIQUETA: Record<string, string> = { vinculo: 'ONU vinculada', desvinculo: 'ONU desvinculada', corte: 'Corte', reconexion: 'Reconexión', corte_fallido: 'Corte fallido', reconexion_fallida: 'Reconexión fallida', servicio: 'Servicio de red' }
async function verHistorial(k: Contrato) {
  if (historial[k.id]) { historial[k.id] = undefined; return }
  try { historial[k.id] = await store.eventos(k.id) } catch (e) { error.value = (e as Error).message }
}
async function terminado(msg: string) {
  vincularA.value = null; corteA.value = null; servicioA.value = null; aviso.value = msg
  for (const id of Object.keys(historial)) if (historial[id]) historial[id] = await store.eventos(id).catch(() => historial[id])
  await cargar()
}
const desvincular = (k: Contrato) => { if (confirm('¿Desvincular la ONU de este contrato? La ONU seguirá registrada en la OLT.')) void accion(async () => { await store.desvincularOnt(k.id); aviso.value = 'ONU desvinculada' }) }
const finalizar = (k: Contrato) => { if (confirm(`¿Finalizar el contrato ${k.numero}? Esto indica que el cliente se dio de baja.`)) void accion(() => store.actualizarContrato(k.id, { estado: 'finalizado' })) }
const fecha = (v: string) => new Date(v).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })

async function cargar() {
  error.value = ''
  try { await Promise.all([catalogos.ensureLoaded(), store.fetchDetalle(id)]) }
  catch (e) { error.value = (e as Error).message }
}
onMounted(cargar)

const editar = () => router.push(`/clientes/${id}/editar`)
const waLink = (t: string) => `https://wa.me/52${t}`
const mapaLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`
async function accion(fn: () => Promise<unknown>) {
  error.value = ''
  try { await fn(); await cargar() } catch (e) { error.value = (e as Error).message }
}
const crearContrato = () => accion(async () => { await store.crearContrato(id, nuevoPlan.value || null); creando.value = false; nuevoPlan.value = '' })
const cambiarPlan = (k: Contrato, plan_id: string) => accion(() => store.actualizarContrato(k.id, { plan_id: plan_id || null }))
const eliminar = (k: Contrato) => { if (confirm(`¿Eliminar el contrato ${k.numero}?`)) void accion(() => store.eliminarContrato(k.id)) }
// Solo Huawei guarda posición en contratos (03 §3.4)
const ontRuta = (k: Contrato) => k.ont ? BRANDS.huawei.ontRoute(k.ont.olt_id, k.ont as unknown as Record<string, unknown>) : ''
</script>

<template>
  <div class="space-y-4">
    <header>
      <h1 class="text-2xl font-light text-slate-800">{{ c?.nombre_completo ?? 'Cliente' }}</h1>
      <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/clientes" class="text-so-blue">Clientes</RouterLink> / Detalle</p>
    </header>
    <p v-if="aviso" class="flex justify-between rounded border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"><span>{{ aviso }}</span><button aria-label="Cerrar" @click="aviso = ''">✕</button></p>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="store.loading && !c" class="text-slate-500">Cargando…</p>

    <template v-if="c">
      <Panel titulo="Datos del cliente">
        <template #acciones>
          <button class="flex items-center gap-1 text-sm text-so-blue" @click="editar"><PencilSquareIcon class="size-4" /> Editar</button>
        </template>
        <dl class="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt class="text-xs text-slate-500">{{ c.tipo_documento ?? 'RFC / Documento' }}</dt><dd>{{ c.documento ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Teléfono</dt><dd>{{ c.telefono ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">WhatsApp / alterno</dt><dd><a v-if="c.telefono2" :href="waLink(c.telefono2)" target="_blank" rel="noopener" class="text-so-blue hover:underline">{{ c.telefono2 }}</a><template v-else>—</template></dd></div>
          <div><dt class="text-xs text-slate-500">Correo</dt><dd>{{ c.email ?? '—' }}</dd></div>
          <div class="sm:col-span-2"><dt class="text-xs text-slate-500">Domicilio</dt><dd>{{ c.direccion ?? '—' }}<template v-if="c.referencias"><br /><span class="text-xs text-slate-500">{{ c.referencias }}</span></template></dd></div>
          <div><dt class="text-xs text-slate-500">Zona</dt><dd>{{ c.zonas?.nombre ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Estado</dt><dd><Badge :valor="c.estado" /></dd></div>
          <div><dt class="text-xs text-slate-500">Instalación</dt><dd>{{ c.fecha_instalacion ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Día de pago</dt><dd>{{ c.dia_pago ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Ubicación</dt><dd><a v-if="c.lat != null && c.lng != null" :href="mapaLink(c.lat, c.lng)" target="_blank" rel="noopener" class="text-so-blue hover:underline">{{ c.lat }}, {{ c.lng }}</a><template v-else>—</template></dd></div>
          <div v-if="c.requiere_factura" class="sm:col-span-2 lg:col-span-3"><dt class="text-xs text-slate-500">Facturación (CFDI)</dt><dd>{{ c.razon_social ?? '—' }} · Régimen {{ c.regimen_fiscal ?? '—' }} · Uso {{ c.uso_cfdi ?? '—' }} · CP {{ c.cp_fiscal ?? '—' }}<template v-if="c.email_facturacion"> · {{ c.email_facturacion }}</template></dd></div>
          <div v-if="c.notas" class="sm:col-span-2 lg:col-span-3"><dt class="text-xs text-slate-500">Notas</dt><dd class="whitespace-pre-line">{{ c.notas }}</dd></div>
        </dl>
      </Panel>

      <Panel titulo="Contratos">
        <template #acciones>
          <button v-if="!creando" class="flex items-center gap-1 rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="creando = true"><PlusIcon class="size-4" /> Nuevo contrato</button>
          <template v-else>
            <select v-model="nuevoPlan" class="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">Sin plan</option>
              <option v-for="p in catalogos.planes.filter((x) => x.activo)" :key="p.id" :value="p.id">{{ p.nombre }} — ${{ p.precio_mensual }}</option>
            </select>
            <button class="rounded bg-so-green px-3 py-1 text-sm text-white" @click="crearContrato">Crear</button>
            <button class="rounded border px-3 py-1 text-sm" @click="creando = false">Cancelar</button>
          </template>
        </template>

        <p v-if="!c.contratos.length" class="text-sm text-slate-500">Este cliente no tiene contratos. El número se genera automáticamente al crearlo.</p>
        <div class="space-y-3">
          <article v-for="k in c.contratos" :key="k.id" :class="['rounded border p-3', k.estado === 'suspendido' ? 'border-red-300 bg-red-50/40' : 'border-slate-200']">
            <div class="flex flex-wrap items-center gap-3">
              <span class="font-semibold text-slate-800">{{ k.numero }}</span>
              <Badge :valor="k.estado" />
              <span class="text-xs text-slate-500">Inicio: {{ k.fecha_inicio }}</span>
              <div class="ml-auto flex flex-wrap items-center gap-2">
                <button v-if="k.estado === 'activo'" class="flex items-center gap-1 rounded bg-so-red px-3 py-1.5 text-xs font-medium text-white hover:brightness-110" @click="corteA = { k, accion: 'cortar' }"><SignalSlashIcon class="size-4" /> Cortar servicio</button>
                <button v-if="k.estado === 'suspendido'" class="flex items-center gap-1 rounded bg-so-green px-3 py-1.5 text-xs font-medium text-white hover:brightness-110" @click="corteA = { k, accion: 'reconectar' }"><SignalIcon class="size-4" /> Reconectar</button>
                <button v-if="k.estado !== 'finalizado'" class="rounded border border-slate-300 px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50" @click="finalizar(k)">Dar de baja</button>
                <button class="text-so-red" aria-label="Eliminar contrato" @click="eliminar(k)"><TrashIcon class="size-4" /></button>
              </div>
            </div>
            <p v-if="k.estado === 'suspendido' && k.corte_at" class="mt-2 text-xs text-red-700">Cortado el {{ fecha(k.corte_at) }}{{ k.corte_motivo ? ' · ' + k.corte_motivo : '' }}</p>
            <p v-if="(k as Record<string, any>).inventario_item" class="mt-2 text-xs"><RouterLink :to="`/inventario?item=${(k as Record<string, any>).inventario_item.id}`" class="text-so-blue hover:underline">📦 Inventario: {{ (k as Record<string, any>).inventario_item.nombre }}</RouterLink></p>
            <div class="mt-2 grid gap-2 text-sm sm:grid-cols-2">
              <label class="text-xs text-slate-500">Plan
                <select :value="k.plan_id ?? ''" class="w-full rounded border border-slate-300 px-2 py-1 text-sm" @change="cambiarPlan(k, ($event.target as HTMLSelectElement).value)">
                  <option value="">Sin plan</option>
                  <option v-for="p in catalogos.planes" :key="p.id" :value="p.id">{{ p.nombre }} — {{ p.velocidad_bajada_mbps }}/{{ p.velocidad_subida_mbps }} Mbps</option>
                </select>
              </label>
              <div class="text-xs text-slate-500">Precio mensual<p class="text-sm text-slate-800">{{ k.planes ? `$${k.planes.precio_mensual}` : '—' }}</p></div>
            </div>

            <div class="mt-3 grid gap-3 rounded bg-slate-50 p-3 text-sm sm:grid-cols-2">
              <div>
                <p class="text-xs font-medium uppercase text-slate-500">ONU</p>
                <p v-if="k.ont" class="mt-1">
                  <RouterLink :to="ontRuta(k)" class="text-so-blue hover:underline">{{ k.ont.tipo ?? 'ONU' }} · <span class="font-mono text-xs">{{ k.ont.serial }}</span></RouterLink>
                  <Badge class="ml-1" :valor="k.ont.run_state" />
                </p>
                <p v-else class="mt-1 text-so-amber">Sin ONU vinculada</p>
                <div class="mt-1.5 flex gap-3 text-xs">
                  <button v-if="k.estado !== 'finalizado'" class="flex items-center gap-1 text-so-blue hover:underline" @click="vincularA = k"><LinkIcon class="size-3.5" /> {{ k.ont ? 'Cambiar ONU' : 'Vincular ONU' }}</button>
                  <button v-if="k.ont && k.estado !== 'finalizado'" class="text-slate-500 hover:text-so-red" @click="desvincular(k)">Desvincular</button>
                </div>
              </div>
              <div>
                <p class="text-xs font-medium uppercase text-slate-500">Red (MikroTik)</p>
                <p class="mt-1">{{ k.ip_servicio ? k.ip_servicio : 'Sin IP configurada' }}</p>
                <NapAsignar v-if="k.estado !== 'finalizado'" :contrato-id="k.id" :nap-id="k.nap_id ?? null" :nap-puerto="k.nap_puerto ?? null" @done="terminado('Caja y puerto actualizados')" />
                <button v-if="k.estado !== 'finalizado'" class="mt-1.5 flex items-center gap-1 text-xs text-so-blue hover:underline" @click="servicioA = k"><Cog6ToothIcon class="size-3.5" /> Configurar IP y router</button>
              </div>
            </div>

            <button class="mt-2 flex items-center gap-1 text-xs text-slate-500 hover:text-so-blue" @click="verHistorial(k)"><ClockIcon class="size-3.5" /> {{ historial[k.id] ? 'Ocultar historial' : 'Ver historial' }}</button>
            <ul v-if="historial[k.id]" class="mt-2 space-y-1 border-l-2 border-slate-200 pl-3 text-xs">
              <li v-for="e in historial[k.id]" :key="e.id" class="text-slate-600">
                <span class="text-slate-400">{{ fecha(e.created_at) }}</span> · <b :class="e.tipo.endsWith('fallido') ? 'text-so-red' : 'text-slate-800'">{{ ETIQUETA[e.tipo] ?? e.tipo }}</b>
                <span v-if="e.detalle"> — {{ e.detalle }}</span><span v-if="e.motivo" class="text-slate-400"> ({{ e.motivo }})</span>
              </li>
              <li v-if="!historial[k.id]!.length" class="text-slate-400">Sin movimientos todavía.</li>
            </ul>
          </article>
        </div>
      </Panel>
    </template>
    <VincularOntModal v-if="vincularA" :contrato-id="vincularA.id" :numero="vincularA.numero" @close="vincularA = null" @done="terminado('ONU vinculada al contrato')" />
    <CorteModal v-if="corteA" :contrato="corteA.k" :accion="corteA.accion" @close="corteA = null" @done="terminado" />
    <ServicioRedModal v-if="servicioA" :contrato="servicioA" @close="servicioA = null" @done="terminado('Datos de red guardados')" />
    <button class="text-sm text-slate-500 hover:text-so-blue" @click="router.push('/clientes')">← Volver a clientes</button>
  </div>
</template>
