<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { PlusIcon, TrashIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import { api } from '@/lib/api'
import { usePermisosStore } from '@/stores/permisos'

interface Item { id: string; nombre: string; cantidad: number; unidad: string; estado: string; serial: string | null }
interface Cli { id: string; nombre_completo: string; contratos: { id: string; numero: string; estado: string }[] }
interface Linea { item: string; cantidad: number; precio: number }
const permisos = usePermisosStore()
const inp = 'mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm'
const money = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
const items = ref<Item[]>([]); const clientes = ref<Cli[]>([]); const error = ref(''); const info = ref(''); const enviando = ref(false)
const cliente = ref(''); const contrato = ref(''); const lineas = ref<Linea[]>([{ item: '', cantidad: 1, precio: 0 }])
const contratos = computed(() => clientes.value.find((c) => c.id === cliente.value)?.contratos.filter((k) => k.estado !== 'finalizado') ?? [])
const disponibles = computed(() => items.value.filter((i) => i.cantidad > 0 && !['vendido', 'baja', 'dañado'].includes(i.estado)))
const total = computed(() => lineas.value.reduce((s, l) => s + l.cantidad * l.precio, 0))
const maxDe = (id: string) => items.value.find((i) => i.id === id)?.cantidad ?? 1

onMounted(async () => {
  try { [items.value, clientes.value] = await Promise.all([api<Item[]>('/inventario/items'), api<Cli[]>('/clientes')]) } catch (e) { error.value = (e as Error).message }
})
async function vender() {
  enviando.value = true; error.value = ''; info.value = ''
  try {
    const f = await api<{ total: number; serie: string | null; folio: number | null }>('/ventas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contrato_id: contrato.value, lineas: lineas.value.map((l) => ({ inventario_item_id: l.item, cantidad: l.cantidad, precio_unitario_con_iva: l.precio })) }) })
    info.value = `Venta registrada por ${money(f.total)} (factura en borrador ${f.folio ? `${f.serie ?? ''}${f.folio}` : 'sin folio'}).`
    lineas.value = [{ item: '', cantidad: 1, precio: 0 }]; items.value = await api<Item[]>('/inventario/items')
  } catch (e) { error.value = (e as Error).message } finally { enviando.value = false }
}
</script>

<template>
  <div class="space-y-4">
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-if="info" class="rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{{ info }}</p>
    <Panel titulo="Nueva venta">
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="text-sm font-medium">Cliente<select v-model="cliente" :class="inp" @change="contrato = ''"><option value="">— Seleccionar —</option><option v-for="c in clientes" :key="c.id" :value="c.id">{{ c.nombre_completo }}</option></select></label>
        <label class="text-sm font-medium">Contrato<select v-model="contrato" :class="inp" :disabled="!cliente"><option value="">— Seleccionar —</option><option v-for="k in contratos" :key="k.id" :value="k.id">{{ k.numero }}</option></select></label>
      </div>
      <table class="mt-4 w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Producto</th><th class="w-24">Cantidad</th><th class="w-36">Precio c/IVA</th><th class="w-32 text-right">Importe</th><th /></tr></thead>
        <tbody>
          <tr v-for="(l, i) in lineas" :key="i" class="border-b border-slate-100">
            <td class="py-1.5 pr-2"><select v-model="l.item" :class="inp" @change="l.cantidad = Math.min(l.cantidad, maxDe(l.item))"><option value="">— Producto —</option><option v-for="it in disponibles" :key="it.id" :value="it.id">{{ it.nombre }} ({{ it.cantidad }} {{ it.unidad }}){{ it.serial ? ' · ' + it.serial : '' }}</option></select></td>
            <td class="pr-2"><input v-model.number="l.cantidad" type="number" min="1" :max="l.item ? maxDe(l.item) : undefined" :class="inp" /></td>
            <td class="pr-2"><input v-model.number="l.precio" type="number" min="0" step="0.01" :class="inp" /></td>
            <td class="text-right">{{ money(l.cantidad * l.precio) }}</td>
            <td class="text-right"><button v-if="lineas.length > 1" class="text-so-red" @click="lineas.splice(i, 1)"><TrashIcon class="size-4" /></button></td>
          </tr>
        </tbody></table>
      <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button class="text-sm text-so-blue hover:underline" @click="lineas.push({ item: '', cantidad: 1, precio: 0 })"><PlusIcon class="mr-1 inline size-4" />Agregar línea</button>
        <div class="text-right"><b>Total: {{ money(total) }}</b> <span class="text-xs text-slate-500">(IVA incluido)</span></div>
      </div>
      <div v-if="permisos.puedeEscribir('ventas')" class="mt-3 flex justify-end"><button class="rounded bg-so-blue px-5 py-2 text-sm text-white disabled:opacity-60" :disabled="enviando || !contrato || lineas.some((l) => !l.item || !(l.precio > 0) || l.cantidad < 1)" @click="vender">{{ enviando ? 'Procesando…' : 'Registrar venta' }}</button></div>
    </Panel>
  </div>
</template>
