<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import AppModal from '@/components/ui/AppModal.vue'
import FormField from '@/components/ui/FormField.vue'
import { api } from '@/lib/api'
import { usePermisosStore } from '@/stores/permisos'

interface Compra { id: string; folio_fiscal: string; numero: string | null; proveedor_rfc: string; proveedor_razon_social: string; fecha_emision: string; subtotal_neto: number; iva_valor: number; valor_total: number; estado: string; cuentas_contables: { codigo: string; nombre: string } | null }
interface Cuenta { id: string; codigo: string; nombre: string; tipo: string }
const permisos = usePermisosStore()
const inp = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm'
const money = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
const json = (b: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
const lista = ref<Compra[]>([]); const cuentas = ref<Cuenta[]>([]); const error = ref(''); const info = ref('')
const modal = ref<'xml' | 'manual' | null>(null); const xml = ref('')
const man = reactive({ folio_fiscal: '', numero: '', proveedor_rfc: '', proveedor_razon_social: '', fecha_emision: '', subtotal_neto: 0, iva_valor: 0, valor_total: 0 })
const registrando = ref<{ compra: Compra; cuenta: string } | null>(null)
const cuentasDestino = computed(() => cuentas.value.filter((c) => ['activo', 'gasto'].includes(c.tipo)))

async function run(f: () => Promise<void>) { try { error.value = ''; await f() } catch (e) { error.value = (e as Error).message === 'DUPLICADA' ? 'Esa compra ya fue cargada (folio fiscal duplicado)' : (e as Error).message } }
const cargar = () => run(async () => { lista.value = await api<Compra[]>('/compras') })
onMounted(async () => { await cargar(); try { cuentas.value = await api<Cuenta[]>('/contabilidad/plan-cuentas') } catch { /* sin permiso de contabilidad: no podrá registrar */ } })
const importar = () => run(async () => { await api('/compras/importar-xml', json({ xml: xml.value })); modal.value = null; xml.value = ''; await cargar() })
const guardarManual = () => run(async () => { await api('/compras/manual', json(man)); modal.value = null; await cargar() })
const archivo = async (e: Event) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) xml.value = await f.text() }
const confirmarRegistro = () => run(async () => { await api(`/compras/${registrando.value!.compra.id}`, json({ cuenta_destino_id: registrando.value!.cuenta }, 'PATCH')); registrando.value = null; info.value = 'Compra registrada y asiento generado'; await cargar() })
const borrar = (c: Compra) => { if (confirm('¿Eliminar la compra?')) void run(async () => { await api(`/compras/${c.id}`, { method: 'DELETE' }); await cargar() }) }
</script>

<template>
  <div class="space-y-4">
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-if="info" class="rounded border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-800">{{ info }}</p>
    <Panel titulo="Compras">
      <template #acciones><template v-if="permisos.puedeEscribir('compras')"><button class="rounded border border-slate-300 px-3 py-1.5 text-sm" @click="modal = 'manual'">Carga manual</button><button class="rounded bg-so-blue px-3 py-1.5 text-sm text-white" @click="modal = 'xml'">Importar XML (CFDI)</button></template></template>
      <table class="w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Fecha</th><th>Proveedor</th><th>Número</th><th class="text-right">Subtotal</th><th class="text-right">IVA</th><th class="text-right">Total</th><th>Estado</th><th /></tr></thead>
        <tbody>
          <tr v-for="c in lista" :key="c.id" class="border-b border-slate-100"><td class="py-1.5">{{ c.fecha_emision }}</td><td>{{ c.proveedor_razon_social }}<small class="block text-slate-500">{{ c.proveedor_rfc }}</small></td><td>{{ c.numero ?? '—' }}</td><td class="text-right">{{ money(c.subtotal_neto) }}</td><td class="text-right">{{ money(c.iva_valor) }}</td><td class="text-right">{{ money(c.valor_total) }}</td>
            <td><Badge :tono="c.estado === 'registrada' ? 'verde' : 'amarillo'">{{ c.estado }}</Badge><small v-if="c.cuentas_contables" class="block text-slate-500">{{ c.cuentas_contables.codigo }}</small></td>
            <td v-if="permisos.puedeEscribir('compras') && c.estado === 'pendiente'" class="whitespace-nowrap text-right"><button class="mr-2 text-so-blue hover:underline" @click="registrando = { compra: c, cuenta: '' }">Registrar</button><button class="text-so-red" @click="borrar(c)">Eliminar</button></td><td v-else /></tr>
          <tr v-if="!lista.length"><td colspan="8" class="py-6 text-center text-slate-500">Sin compras.</td></tr>
        </tbody></table>
    </Panel>
    <AppModal v-if="modal === 'xml'" titulo="Importar CFDI del proveedor" ancho="max-w-2xl" @close="modal = null">
      <input type="file" accept=".xml,text/xml" class="mb-2 text-sm" @change="archivo" />
      <textarea v-model="xml" rows="8" :class="inp + ' font-mono text-xs'" placeholder="…o pega aquí el XML" />
      <div class="mt-3 flex justify-end gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="modal = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white" :disabled="!xml.trim()" @click="importar">Importar</button></div>
    </AppModal>
    <AppModal v-if="modal === 'manual'" titulo="Carga manual de compra" ancho="max-w-2xl" @close="modal = null">
      <form class="grid gap-3 sm:grid-cols-2" @submit.prevent="guardarManual">
        <FormField label="Folio fiscal (UUID)" required :span="2"><input v-model="man.folio_fiscal" :class="inp + ' font-mono'" required /></FormField>
        <FormField label="Serie-folio"><input v-model="man.numero" :class="inp" /></FormField>
        <FormField label="Fecha de emisión" required><input v-model="man.fecha_emision" type="date" :class="inp" required /></FormField>
        <FormField label="RFC proveedor" required><input v-model="man.proveedor_rfc" :class="inp" required /></FormField>
        <FormField label="Razón social" required><input v-model="man.proveedor_razon_social" :class="inp" required /></FormField>
        <FormField label="Subtotal"><input v-model.number="man.subtotal_neto" type="number" step="0.01" min="0" :class="inp" /></FormField>
        <FormField label="IVA"><input v-model.number="man.iva_valor" type="number" step="0.01" min="0" :class="inp" /></FormField>
        <FormField label="Total" required><input v-model.number="man.valor_total" type="number" step="0.01" min="0" :class="inp" required /></FormField>
        <div class="flex items-end justify-end gap-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="modal = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white">Guardar</button></div>
      </form>
    </AppModal>
    <AppModal v-if="registrando" titulo="Registrar compra" @close="registrando = null">
      <FormField label="Cuenta destino" required help="Se elige a mano: el sistema nunca clasifica solo."><select v-model="registrando.cuenta" :class="inp"><option value="">— Seleccionar —</option><option v-for="c in cuentasDestino" :key="c.id" :value="c.id">{{ c.codigo }} {{ c.nombre }}</option></select></FormField>
      <p class="mt-2 text-xs text-slate-500">Una compra registrada es inmutable: no se puede volver a registrar ni eliminar.</p>
      <div class="mt-3 flex justify-end gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="registrando = null">Cancelar</button><button class="rounded bg-so-blue px-4 py-2 text-sm text-white" :disabled="!registrando.cuenta" @click="confirmarRegistro">Registrar</button></div>
    </AppModal>
  </div>
</template>
