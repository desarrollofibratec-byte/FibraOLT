<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import { api } from '@/lib/api'

interface Cuenta { id: string; codigo: string; nombre: string; tipo: string; naturaleza: string }
interface Asiento { id: string; fecha: string; concepto: string; origen: string; asiento_detalles: { debe: number; haber: number; cuentas_contables: { codigo: string; nombre: string } }[] }
interface Periodo { id: string; anio: number; mes: number; estado: string }
interface Arr { id: string; concepto: string; proveedor: string | null; monto_cuota: number; fecha_inicio: string; fecha_fin: string | null; activo: boolean }
interface Fila { codigo: string; nombre: string; debe: number; haber: number; saldo: number }
interface Balance { filas: Fila[]; total_debe: number; total_haber: number; cuadra: boolean }
interface Resultados { ingresos: Fila[]; gastos: Fila[]; total_ingresos: number; total_gastos: number; utilidad: number }
interface Politicas { depreciacion: { categoria: string; vida_util_meses: number }[]; deterioro: { dias_desde: number; dias_hasta: number | null; porcentaje: number }[] }

const TABS = [['diario', 'Diario'], ['cuentas', 'Plan de cuentas'], ['periodos', 'Períodos'], ['arrendamientos', 'Arrendamientos'], ['balance', 'Balance'], ['resultados', 'Resultados'], ['politicas', 'Políticas']] as const
const tab = ref<(typeof TABS)[number][0]>('diario')
const error = ref(''); const info = ref('')
const inp = 'rounded border border-slate-300 px-2 py-1.5 text-sm'
const btn = 'rounded bg-so-blue px-3 py-1.5 text-sm text-white disabled:opacity-60'
const money = (n: number) => n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const json = (b: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })

const asientos = ref<Asiento[]>([]); const cuentas = ref<Cuenta[]>([]); const periodos = ref<Periodo[]>([]); const arrs = ref<Arr[]>([])
const balance = ref<Balance | null>(null); const resultados = ref<Resultados | null>(null)
const pol = reactive<Politicas>({ depreciacion: [], deterioro: [] })
const ahora = new Date()
const anio = ref(ahora.getFullYear()); const mes = ref(ahora.getMonth() + 1)
const trabajando = ref('')

async function run(f: () => Promise<void>) { try { error.value = ''; await f() } catch (e) { error.value = (e as Error).message } }
const cargar = () => run(async () => {
  if (tab.value === 'diario') asientos.value = await api<Asiento[]>('/contabilidad/diario')
  if (tab.value === 'cuentas') cuentas.value = await api<Cuenta[]>('/contabilidad/plan-cuentas')
  if (tab.value === 'periodos') periodos.value = await api<Periodo[]>('/contabilidad/periodos')
  if (tab.value === 'arrendamientos') arrs.value = await api<Arr[]>('/contabilidad/arrendamientos')
  if (tab.value === 'balance') balance.value = await api<Balance>('/contabilidad/balance-comprobacion')
  if (tab.value === 'resultados') resultados.value = await api<Resultados>('/contabilidad/estado-resultados')
  if (tab.value === 'politicas') Object.assign(pol, await api<Politicas>('/contabilidad/politicas'))
})
onMounted(cargar); watch(tab, cargar)

// ---- Asistente de cierre (7 pasos)
const base = computed(() => `/contabilidad/periodos/${anio.value}/${mes.value}`)
const PASOS: { clave: string; titulo: string; ejecutar: () => Promise<unknown> }[] = [
  { clave: 'validar', titulo: '1. Validar', ejecutar: () => api(`${base.value}/validar`, json({})) },
  { clave: 'depreciar', titulo: '2. Depreciación', ejecutar: () => api(`${base.value}/depreciar`, json({})) },
  { clave: 'devengo', titulo: '3. Devengo de ingresos', ejecutar: () => api(`${base.value}/reconocer-devengo`, json({})) },
  { clave: 'provision', titulo: '4. Provisión de cartera', ejecutar: () => api(`${base.value}/provision-cartera`, json({})) },
  { clave: 'arrendamientos', titulo: '5. Arrendamientos', ejecutar: () => api(`${base.value}/arrendamientos`, json({})) },
  { clave: 'balance', titulo: '6. Balance de comprobación', ejecutar: () => api(`${base.value}/balance-comprobacion`) },
  { clave: 'cerrar', titulo: '7. Bloquear período', ejecutar: () => api(`${base.value}/cerrar`, json({})) },
]
const resultadosPaso = reactive<Record<string, string>>({})
async function ejecutarPaso(p: (typeof PASOS)[number]) {
  trabajando.value = p.clave
  await run(async () => { const r = await p.ejecutar(); resultadosPaso[p.clave] = JSON.stringify(r); if (p.clave === 'cerrar') { info.value = 'Período cerrado'; await cargar() } })
  trabajando.value = ''
}
const reabrir = (p: Periodo) => { if (confirm(`¿Reabrir el período ${p.anio}-${p.mes}?`)) void run(async () => { await api(`/contabilidad/periodos/${p.anio}/${p.mes}/reabrir`, json({})); await cargar() }) }

// ---- Arrendamientos / políticas
const nuevoArr = reactive({ concepto: '', proveedor: '', monto_cuota: 0, fecha_inicio: '', fecha_fin: '' })
const crearArr = () => run(async () => { await api('/contabilidad/arrendamientos', json({ ...nuevoArr, fecha_fin: nuevoArr.fecha_fin || null })); Object.assign(nuevoArr, { concepto: '', proveedor: '', monto_cuota: 0, fecha_inicio: '', fecha_fin: '' }); await cargar() })
const toggleArr = (a: Arr) => run(async () => { await api(`/contabilidad/arrendamientos/${a.id}`, json({ activo: !a.activo }, 'PATCH')); await cargar() })
const guardarPol = (cual: 'depreciacion' | 'deterioro') => run(async () => { await api(`/contabilidad/politicas/${cual}`, json({ items: pol[cual] }, 'PUT')); info.value = 'Política guardada'; await cargar() })
const CATS = ['ont', 'router', 'antena', 'cable', 'conector', 'herramienta', 'otro']
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap gap-1 border-b border-slate-300">
      <button v-for="[k, l] in TABS" :key="k" :class="['px-4 py-2 text-sm', tab === k ? 'border-b-2 border-so-blue font-semibold text-so-blue' : 'text-slate-600 hover:text-slate-900']" @click="tab = k">{{ l }}</button>
    </div>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-if="info" class="rounded border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-800">{{ info }}</p>

    <Panel v-if="tab === 'diario'" titulo="Libro diario">
      <div v-for="a in asientos" :key="a.id" class="mb-3 rounded border border-slate-200">
        <div class="flex justify-between bg-slate-50 px-3 py-1.5 text-sm"><b>{{ a.concepto }}</b><span class="text-slate-500">{{ a.fecha }} · <Badge tono="gris">{{ a.origen }}</Badge></span></div>
        <table class="w-full text-sm"><tbody><tr v-for="(d, i) in a.asiento_detalles" :key="i" class="border-t border-slate-100"><td class="px-3 py-1 font-mono text-xs">{{ d.cuentas_contables.codigo }}</td><td>{{ d.cuentas_contables.nombre }}</td><td class="w-28 text-right">{{ d.debe ? money(d.debe) : '' }}</td><td class="w-28 px-3 text-right">{{ d.haber ? money(d.haber) : '' }}</td></tr></tbody></table>
      </div>
      <p v-if="!asientos.length" class="py-6 text-center text-slate-500">Sin asientos todavía. Se generan al facturar, cobrar o cerrar períodos.</p>
    </Panel>

    <Panel v-if="tab === 'cuentas'" titulo="Plan de cuentas">
      <table class="w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Código</th><th>Nombre</th><th>Tipo</th><th>Naturaleza</th></tr></thead>
        <tbody><tr v-for="c in cuentas" :key="c.id" class="border-b border-slate-100"><td class="py-1.5 font-mono text-xs">{{ c.codigo }}</td><td>{{ c.nombre }}</td><td>{{ c.tipo }}</td><td>{{ c.naturaleza }}</td></tr></tbody></table>
    </Panel>

    <div v-if="tab === 'periodos'" class="grid gap-4 lg:grid-cols-2">
      <Panel titulo="Asistente de cierre">
        <div class="mb-3 flex items-center gap-2 text-sm"><input v-model.number="anio" type="number" :class="inp + ' w-24'" /><select v-model.number="mes" :class="inp"><option v-for="m in 12" :key="m" :value="m">{{ m }}</option></select></div>
        <ol class="space-y-2">
          <li v-for="p in PASOS" :key="p.clave" class="rounded border border-slate-200 p-2">
            <div class="flex items-center justify-between"><span class="text-sm font-medium">{{ p.titulo }}</span><button :class="btn" :disabled="!!trabajando" @click="ejecutarPaso(p)">{{ trabajando === p.clave ? 'Ejecutando…' : 'Ejecutar' }}</button></div>
            <pre v-if="resultadosPaso[p.clave]" class="mt-1 overflow-x-auto rounded bg-slate-50 p-1.5 text-xs">{{ resultadosPaso[p.clave] }}</pre>
          </li>
        </ol>
        <p class="mt-2 text-xs text-slate-500">El período solo se cierra si el balance de comprobación cuadra.</p>
      </Panel>
      <Panel titulo="Períodos">
        <ul class="divide-y divide-slate-100 text-sm"><li v-for="p in periodos" :key="p.id" class="flex items-center justify-between py-1.5"><span>{{ p.anio }}-{{ String(p.mes).padStart(2, '0') }} <Badge :tono="p.estado === 'abierto' ? 'verde' : 'gris'">{{ p.estado }}</Badge></span><button v-if="p.estado === 'cerrado'" class="text-xs text-so-blue hover:underline" @click="reabrir(p)">Reabrir</button></li><li v-if="!periodos.length" class="py-4 text-center text-slate-500">Sin períodos todavía.</li></ul>
      </Panel>
    </div>

    <Panel v-if="tab === 'arrendamientos'" titulo="Arrendamientos (gasto mensual directo)">
      <form class="mb-3 grid gap-2 sm:grid-cols-6" @submit.prevent="crearArr"><input v-model="nuevoArr.concepto" :class="inp + ' sm:col-span-2'" placeholder="Concepto" required /><input v-model="nuevoArr.proveedor" :class="inp" placeholder="Proveedor" /><input v-model.number="nuevoArr.monto_cuota" type="number" step="0.01" min="0.01" :class="inp" placeholder="Cuota" required /><input v-model="nuevoArr.fecha_inicio" type="date" :class="inp" required /><input v-model="nuevoArr.fecha_fin" type="date" :class="inp" /><button :class="btn + ' sm:col-span-6 sm:w-32'">Agregar</button></form>
      <table class="w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Concepto</th><th>Proveedor</th><th>Cuota</th><th>Desde</th><th>Hasta</th><th>Activo</th></tr></thead>
        <tbody><tr v-for="a in arrs" :key="a.id" class="border-b border-slate-100"><td class="py-1.5">{{ a.concepto }}</td><td>{{ a.proveedor ?? '—' }}</td><td>{{ money(a.monto_cuota) }}</td><td>{{ a.fecha_inicio }}</td><td>{{ a.fecha_fin ?? '—' }}</td><td><input type="checkbox" :checked="a.activo" @change="toggleArr(a)" /></td></tr></tbody></table>
    </Panel>

    <Panel v-if="tab === 'balance' && balance" titulo="Balance de comprobación">
      <table class="w-full text-left text-sm"><thead class="border-b text-xs uppercase text-slate-500"><tr><th class="py-2">Cuenta</th><th class="text-right">Debe</th><th class="text-right">Haber</th><th class="text-right">Saldo</th></tr></thead>
        <tbody><tr v-for="f in balance.filas" :key="f.codigo" class="border-b border-slate-100"><td class="py-1.5"><span class="font-mono text-xs">{{ f.codigo }}</span> {{ f.nombre }}</td><td class="text-right">{{ money(f.debe) }}</td><td class="text-right">{{ money(f.haber) }}</td><td class="text-right">{{ money(f.saldo) }}</td></tr></tbody>
        <tfoot><tr class="font-semibold"><td class="py-2">Totales <Badge :tono="balance.cuadra ? 'verde' : 'rojo'">{{ balance.cuadra ? 'cuadra' : 'descuadrado' }}</Badge></td><td class="text-right">{{ money(balance.total_debe) }}</td><td class="text-right">{{ money(balance.total_haber) }}</td><td /></tr></tfoot></table>
    </Panel>

    <Panel v-if="tab === 'resultados' && resultados" titulo="Estado de resultados (año en curso)">
      <div class="grid gap-4 md:grid-cols-2">
        <div><h4 class="mb-1 font-semibold">Ingresos</h4><p v-for="f in resultados.ingresos" :key="f.codigo" class="flex justify-between text-sm"><span>{{ f.nombre }}</span><span>{{ money(f.saldo) }}</span></p><p class="mt-1 flex justify-between border-t pt-1 font-semibold"><span>Total</span><span>{{ money(resultados.total_ingresos) }}</span></p></div>
        <div><h4 class="mb-1 font-semibold">Gastos</h4><p v-for="f in resultados.gastos" :key="f.codigo" class="flex justify-between text-sm"><span>{{ f.nombre }}</span><span>{{ money(f.saldo) }}</span></p><p class="mt-1 flex justify-between border-t pt-1 font-semibold"><span>Total</span><span>{{ money(resultados.total_gastos) }}</span></p></div>
      </div>
      <p class="mt-3 text-right text-lg font-semibold">Utilidad: {{ money(resultados.utilidad) }}</p>
    </Panel>

    <div v-if="tab === 'politicas'" class="grid gap-4 lg:grid-cols-2">
      <Panel titulo="Depreciación (vida útil por categoría)">
        <div v-for="(p, i) in pol.depreciacion" :key="i" class="mb-1 flex gap-2"><select v-model="p.categoria" :class="inp"><option v-for="c in CATS" :key="c" :value="c">{{ c }}</option></select><input v-model.number="p.vida_util_meses" type="number" min="1" :class="inp + ' w-24'" /><span class="self-center text-xs text-slate-500">meses</span><button class="text-so-red" @click="pol.depreciacion.splice(i, 1)">✕</button></div>
        <div class="mt-2 flex gap-2"><button :class="btn + ' !bg-slate-500'" @click="pol.depreciacion.push({ categoria: 'ont', vida_util_meses: 36 })">+ Fila</button><button :class="btn" @click="guardarPol('depreciacion')">Guardar</button></div>
        <p class="mt-2 text-xs text-slate-500">Solo se deprecian ítems con costo, fecha de inicio y una política de su categoría.</p>
      </Panel>
      <Panel titulo="Deterioro de cartera (matriz de antigüedad)">
        <div v-for="(p, i) in pol.deterioro" :key="i" class="mb-1 flex items-center gap-2 text-sm"><input v-model.number="p.dias_desde" type="number" min="0" :class="inp + ' w-20'" />–<input v-model.number="p.dias_hasta" type="number" min="0" :class="inp + ' w-20'" placeholder="∞" /> días<input v-model.number="p.porcentaje" type="number" min="0" max="100" step="0.01" :class="inp + ' w-20'" />%<button class="text-so-red" @click="pol.deterioro.splice(i, 1)">✕</button></div>
        <div class="mt-2 flex gap-2"><button :class="btn + ' !bg-slate-500'" @click="pol.deterioro.push({ dias_desde: 0, dias_hasta: null, porcentaje: 0 })">+ Tramo</button><button :class="btn" @click="guardarPol('deterioro')">Guardar</button></div>
      </Panel>
    </div>
  </div>
</template>
