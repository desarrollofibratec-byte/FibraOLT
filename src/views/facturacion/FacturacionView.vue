<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { CheckCircleIcon, ExclamationTriangleIcon, ClockIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import AppModal from '@/components/ui/AppModal.vue'
import DynForm from '@/components/ui/DynForm.vue'
import Badge from '@/components/ui/Badge.vue'
import type { Field } from '@/components/ui/types'
import { api } from '@/lib/api'

interface Opcion { id: string; nombre: string }
interface Config { rfc_emisor: string | null; razon_social: string | null; regimen_fiscal: string | null; cp_expedicion: string | null; serie: string; siguiente_folio: number; pac: string | null; ambiente: string }
interface Resumen { emisor_configurado: boolean; pac_conectado: boolean; clientes_con_factura: number; clientes_incompletos: { id: string; nombre_completo: string }[]; facturas: Record<string, number> }
interface Factura { id: string; serie: string | null; folio: number | null; periodo: string | null; concepto: string | null; total: number; moneda: string; estado: string; uuid_cfdi: string | null; created_at: string; clientes: { nombre_completo: string; documento: string | null } | null }

const error = ref('')
const loading = ref(false)
const modal = ref(false)
const config = ref<Config | null>(null)
const resumen = ref<Resumen | null>(null)
const facturas = ref<Factura[]>([])
const regimenes = ref<Opcion[]>([])

const json = (body: unknown, method = 'PUT'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const dinero = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })

async function cargar() {
  error.value = ''
  try {
    const [cat, cfg, res, fac] = await Promise.all([
      api<{ regimenes: Opcion[] }>('/facturacion/catalogos'), api<Config>('/facturacion/config'),
      api<Resumen>('/facturacion/resumen'), api<Factura[]>('/facturacion'),
    ])
    regimenes.value = cat.regimenes; config.value = cfg; resumen.value = res; facturas.value = fac
  } catch (e) { error.value = (e as Error).message }
}
onMounted(cargar)

const campos = computed<Field[]>(() => [
  { key: 'rfc_emisor', label: 'RFC del emisor', required: true, placeholder: 'ABC010101AB1' },
  { key: 'razon_social', label: 'Razón social', required: true, help: 'Tal como aparece en tu constancia de situación fiscal' },
  { key: 'regimen_fiscal', label: 'Régimen fiscal', type: 'select', required: true, options: regimenes.value.map((r) => ({ value: r.id, label: r.nombre })) },
  { key: 'cp_expedicion', label: 'Código postal de expedición', required: true, placeholder: '44100' },
  { key: 'serie', label: 'Serie', default: 'A' },
  { key: 'siguiente_folio', label: 'Siguiente folio', type: 'number', default: 1, min: 1 },
  { key: 'ambiente', label: 'Ambiente', type: 'select', default: 'pruebas', required: true, options: [{ value: 'pruebas', label: 'Pruebas' }, { value: 'produccion', label: 'Producción' }] },
])

async function guardar(d: Record<string, unknown>) {
  loading.value = true; error.value = ''
  try { await api('/facturacion/config', json(d)); modal.value = false; await cargar() }
  catch (e) { error.value = (e as Error).message } finally { loading.value = false }
}
const folio = (f: Factura) => (f.folio != null ? `${f.serie ?? ''}${f.folio}` : '—')
const pasos = computed(() => [
  { ok: resumen.value?.emisor_configurado, texto: 'Datos del emisor (RFC, razón social, régimen, CP)', accion: 'Configurar' },
  { ok: resumen.value && resumen.value.clientes_con_factura > 0 && !resumen.value.clientes_incompletos.length, texto: `Clientes con datos fiscales completos (${resumen.value?.clientes_con_factura ?? 0} piden factura)` },
  { ok: resumen.value?.pac_conectado, texto: 'Proveedor de timbrado (PAC) conectado', pendiente: true },
])
</script>

<template>
  <div class="space-y-4">
    <header>
      <h1 class="text-2xl font-light text-slate-800">Facturación (CFDI 4.0)</h1>
      <p class="mt-0.5 text-xs text-slate-500">Inicio / Facturación · <Badge tono="amarillo">Preapertura</Badge></p>
    </header>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>

    <div class="grid gap-4 lg:grid-cols-2">
      <Panel titulo="Preparación">
        <ul class="space-y-2 text-sm">
          <li v-for="p in pasos" :key="p.texto" class="flex items-start gap-2">
            <CheckCircleIcon v-if="p.ok" class="mt-0.5 size-5 shrink-0 text-so-green" />
            <ClockIcon v-else-if="p.pendiente" class="mt-0.5 size-5 shrink-0 text-slate-400" />
            <ExclamationTriangleIcon v-else class="mt-0.5 size-5 shrink-0 text-so-amber" />
            <span :class="p.ok ? 'text-slate-700' : 'text-slate-600'">{{ p.texto }}<small v-if="p.pendiente && !p.ok" class="block text-slate-400">Pendiente de integrar: aún no se pueden timbrar facturas.</small></span>
          </li>
        </ul>
        <div v-if="resumen?.clientes_incompletos.length" class="mt-3 rounded bg-amber-50 p-3 text-xs text-amber-800">
          Clientes que piden factura pero les faltan datos:
          <RouterLink v-for="c in resumen.clientes_incompletos.slice(0, 8)" :key="c.id" :to="`/clientes/${c.id}`" class="ml-1 text-so-blue hover:underline">{{ c.nombre_completo }}</RouterLink>
          <span v-if="resumen.clientes_incompletos.length > 8"> y {{ resumen.clientes_incompletos.length - 8 }} más</span>
        </div>
      </Panel>

      <Panel titulo="Emisor">
        <template #acciones><button class="rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="modal = true">{{ resumen?.emisor_configurado ? 'Editar' : 'Configurar' }}</button></template>
        <dl v-if="config" class="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt class="text-xs text-slate-500">RFC</dt><dd>{{ config.rfc_emisor ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Razón social</dt><dd>{{ config.razon_social ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Régimen fiscal</dt><dd>{{ config.regimen_fiscal ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">CP de expedición</dt><dd>{{ config.cp_expedicion ?? '—' }}</dd></div>
          <div><dt class="text-xs text-slate-500">Serie / siguiente folio</dt><dd>{{ config.serie }} / {{ config.siguiente_folio }}</dd></div>
          <div><dt class="text-xs text-slate-500">Ambiente</dt><dd><Badge :tono="config.ambiente === 'produccion' ? 'verde' : 'amarillo'">{{ config.ambiente }}</Badge></dd></div>
        </dl>
      </Panel>
    </div>

    <Panel titulo="Facturas">
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-2 pr-3">Folio</th><th class="pr-3">Cliente</th><th class="pr-3">Periodo</th><th class="pr-3 text-right">Total</th><th class="pr-3">Estado</th><th>UUID</th></tr></thead>
          <tbody>
            <tr v-for="f in facturas" :key="f.id" class="border-b border-slate-100">
              <td class="py-2 pr-3 font-medium">{{ folio(f) }}</td>
              <td class="pr-3">{{ f.clientes?.nombre_completo ?? '—' }}<small v-if="f.clientes?.documento" class="block text-slate-400">{{ f.clientes.documento }}</small></td>
              <td class="pr-3">{{ f.periodo ?? '—' }}</td>
              <td class="pr-3 text-right">{{ dinero(f.total) }}</td>
              <td class="pr-3"><Badge :tono="f.estado === 'timbrada' ? 'verde' : f.estado === 'cancelada' ? 'rojo' : 'gris'">{{ f.estado }}</Badge></td>
              <td class="font-mono text-xs text-slate-500">{{ f.uuid_cfdi ?? '—' }}</td>
            </tr>
            <tr v-if="!facturas.length"><td colspan="6" class="py-6 text-center text-slate-500">Aún no hay facturas. La emisión se habilitará al conectar el proveedor de timbrado.</td></tr>
          </tbody>
        </table>
      </div>
    </Panel>

    <AppModal v-if="modal" titulo="Datos del emisor" @close="modal = false">
      <DynForm :fields="campos" :initial="(config as unknown as Record<string, unknown>) ?? undefined" :loading="loading" @submit="guardar" @cancel="modal = false" />
    </AppModal>
  </div>
</template>
