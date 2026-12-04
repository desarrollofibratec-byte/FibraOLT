<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { ArrowLeftIcon, CheckCircleIcon, ExclamationTriangleIcon, SignalIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import FormField from '@/components/ui/FormField.vue'
import OcupacionBar from '@/components/infra/OcupacionBar.vue'
import type { Field } from '@/components/ui/types'
import { api } from '@/lib/api'
import { BRANDS, type Brand } from '@/config/olt-brands'

// Registro de una ONT/ONU en una OLT (Huawei, V-SOL o ZTE) en una página propia, igual que el alta de un cliente.
const props = defineProps<{ brand: Brand }>()
const cfg = BRANDS[props.brand]
const route = useRoute()
const router = useRouter()
const oltId = route.params.oltId as string
const esHuawei = props.brand === 'huawei'
const eq = props.brand === 'huawei' ? 'ONT' : 'ONU'

const oltNombre = ref('')
const error = ref('')
const guardando = ref(false)
const errores = reactive<Record<string, string>>({})

// ---------------- Formulario a partir de la definición de la marca ----------------
const campos = cfg.registerFields
const GRUPOS: { id: string; titulo: string; claves: string[] }[] = [
  { id: 'equipo', titulo: `Equipo (${eq})`, claves: ['serial', 'descripcion', 'nombre', 'modelo', 'modelo_id'] },
  { id: 'ubicacion', titulo: 'Ubicación en la OLT', claves: ['frame', 'slot', 'port'] },
  { id: 'servicio', titulo: 'Servicio', claves: [] }, // el resto
]
const grupoDe = (k: string) => GRUPOS.find((g) => g.claves.includes(k))?.id ?? 'servicio'
const delGrupo = (id: string) => campos.filter((f) => grupoDe(f.key) === id && f.key !== 'serial')

const form = reactive<Record<string, unknown>>({})
for (const f of campos) form[f.key] = route.query[f.key] !== undefined ? String(route.query[f.key]) : f.default ?? ''

const opciones = reactive<Record<string, { value: string | number; label: string }[]>>({})
const visible = (f: Field) => !f.showIf || f.showIf(form)

onMounted(async () => {
  const base = cfg.route === '/olt' ? `/olt-devices/${oltId}` : `/olt-devices/${oltId}`
  void api<{ nombre?: string }>(base).then((o) => { oltNombre.value = o.nombre ?? '' }).catch(() => undefined)
  await Promise.all(campos.filter((f) => f.optionsUrl).map(async (f) => {
    try {
      const rows = await api<Record<string, unknown>[]>(f.optionsUrl!.replace('{oltId}', oltId))
      opciones[f.key] = rows.map((r) => ({ value: String(r[f.optionValue ?? 'id']), label: f.optionLabel ? f.optionLabel(r) : String(r.nombre ?? r.id) }))
    } catch { opciones[f.key] = [] }
  }))
  if (esHuawei) { void cargarDetectadas(); void cargarClientes() }
})

// ---------------- Marca: se detecta mientras se escribe el serial ----------------
interface Marca { vendor_id: string | null; marca: string | null; reconocida: boolean }
const marca = ref<Marca | null>(null)
let tMarca: ReturnType<typeof setTimeout> | undefined
function normalizarSerial() { form.serial = String(form.serial ?? '').replace(/\s+/g, '').toUpperCase() }
watch(() => form.serial, (v) => {
  clearTimeout(tMarca)
  const s = String(v ?? '')
  if (s.length < 8) { marca.value = null; return }
  tMarca = setTimeout(async () => { try { marca.value = await api<Marca>(`/olt-live/marca/${encodeURIComponent(s)}`) } catch { marca.value = null } }, 250)
}, { immediate: true })
onBeforeUnmount(() => { clearTimeout(tId); clearTimeout(tMarca) })

// ---------------- ID que se asignará (se calcula solo desde el inventario) ----------------
const siguiente = ref<number | null>(null)
let tId: ReturnType<typeof setTimeout> | undefined
function urlSiguiente(): string | null {
  const port = form.port
  if (port === '' || port == null) return null
  if (props.brand === 'vsol') return `/vsol-olt/${oltId}/onts-siguiente-id?port=${port}`
  if (form.slot === '' || form.slot == null) return null
  const q = `frame=${form.frame ?? 0}&slot=${form.slot}&port=${port}`
  return esHuawei ? `/olt/${oltId}/onts-siguiente-id?${q}` : `/zte-olt/${oltId}/onts-siguiente-id?${q}`
}
watch(() => [form.frame, form.slot, form.port], () => {
  clearTimeout(tId); const u = urlSiguiente()
  if (!u) { siguiente.value = null; return }
  tId = setTimeout(async () => { try { const r = await api<{ ont_id?: number; onu_id?: number }>(u); siguiente.value = r.ont_id ?? r.onu_id ?? null } catch { siguiente.value = null } }, 300)
}, { immediate: true })

// ---------------- Cupo del puerto PON ----------------
interface Cupo { usados: number; capacidad: number; libres: number; pct: number; nivel: string; advertencia: string | null }
const cupo = ref<Cupo | null>(null)
let tCupo: ReturnType<typeof setTimeout> | undefined
watch(() => [form.frame, form.slot, form.port], () => {
  clearTimeout(tCupo)
  const vsol = props.brand === 'vsol'
  if (form.port === '' || form.port == null || (!vsol && (form.slot === '' || form.slot == null))) { cupo.value = null; return }
  const q = `olt=${oltId}&frame=${vsol ? 0 : form.frame ?? 0}&slot=${vsol ? 0 : form.slot}&port=${form.port}`
  tCupo = setTimeout(async () => { try { cupo.value = await api<Cupo>(`/infra/capacidad-pon?${q}`) } catch { cupo.value = null } }, 350)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(tCupo))

// ---------------- ONUs detectadas sin registrar (Huawei) ----------------
interface Detectada { frame: number; slot: number; port: number; serial: string; modelo: string | null; detectada: string | null; marca: string | null; vendor_id: string | null }
const detectadas = ref<Detectada[]>([])
async function cargarDetectadas() {
  try { detectadas.value = (await api<{ detectadas: Detectada[] | null }>(`/olt-live/${oltId}`)).detectadas ?? [] } catch { detectadas.value = [] }
}
function usar(d: Detectada) {
  Object.assign(form, { serial: d.serial, frame: d.frame, slot: d.slot, port: d.port })
  if (!form.descripcion) form.descripcion = ''
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

// ---------------- Cliente / contrato (solo Huawei: la posición vive en `contratos`) ----------------
interface Cli { id: string; nombre_completo: string; contratos?: { id: string; numero: string; estado: string; con_ont: boolean }[] }
const clientes = ref<Cli[]>([])
const selCliente = ref('')
const selContrato = ref('')
async function cargarClientes() { try { clientes.value = await api<Cli[]>('/clientes') } catch { clientes.value = [] } }
const contratosLibres = computed(() => (clientes.value.find((c) => c.id === selCliente.value)?.contratos ?? []).filter((k) => !k.con_ont && k.estado !== 'finalizado'))
watch(selCliente, (id) => {
  selContrato.value = ''
  const c = clientes.value.find((x) => x.id === id)
  if (c && !form.descripcion) form.descripcion = c.nombre_completo
  if (contratosLibres.value.length === 1) selContrato.value = contratosLibres.value[0]!.id
})

// ---------------- Envío ----------------
const num = (v: unknown) => v !== '' && v != null && Number.isFinite(Number(v))
function payload(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of campos) {
    if (!visible(f)) continue
    const v = form[f.key]
    if (v === '' || v == null) continue
    out[f.key] = f.type === 'number' && num(v) ? Number(v) : v
  }
  if (esHuawei && selContrato.value) out.contrato_id = selContrato.value
  return out
}
const PISTAS: [RegExp, string[]][] = [
  [/serial|ya existe una ont/i, ['serial']], [/VLAN/i, ['vlan', 'vlan_id', 'vlan_usuario', 'vlan_nucleo']], [/Puerto|port/i, ['port']], [/Slot/i, ['slot']], [/Frame/i, ['frame']],
  [/Speed profile|Line profile/i, ['speed_profile_id', 'line_profile_id']], [/Srv profile/i, ['srv_profile_id']], [/Perfil ONU/i, ['onu_profile_id']],
  [/Perfil DBA/i, ['dba_profile_id']], [/Tipo de ONU|modelo/i, ['modelo', 'modelo_id']], [/TCONT/i, ['tcont_profile']], [/descripci/i, ['descripcion']],
]
function asignarError(msg: string) {
  for (const [re, claves] of PISTAS) {
    const k = claves.find((x) => campos.some((f) => f.key === x && visible(f)))
    if (re.test(msg) && k) { errores[k] = msg; return }
  }
  error.value = msg
}
async function registrar() {
  for (const k of Object.keys(errores)) delete errores[k]
  error.value = ''
  const falta = campos.filter((f) => f.required && visible(f) && (form[f.key] === '' || form[f.key] == null))
  if (falta.length) {
    for (const f of falta) errores[f.key] = 'Obligatorio'
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    return
  }
  guardando.value = true
  try {
    const creada = await api<Record<string, unknown>>(`${esHuawei ? `/olt/${oltId}` : `${cfg.route}/${oltId}`}/onts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload()) })
    await router.push(cfg.ontRoute(oltId, creada))
  } catch (e) {
    asignarError((e as Error).message)
    await Promise.resolve()
    ;(document.querySelector('[aria-invalid="true"]') as HTMLElement | null)?.focus()
    if (error.value) window.scrollTo({ top: 0, behavior: 'smooth' })
  } finally { guardando.value = false }
}

const base = 'mt-1 w-full rounded border bg-white px-3 py-2 text-sm font-normal text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2'
const cls = (k: string) => [base, errores[k] ? 'border-so-red focus:border-so-red focus:ring-so-red/20' : 'border-slate-300 focus:border-so-blue focus:ring-so-blue/20']
const paso = 'inline-flex size-6 items-center justify-center rounded-full bg-so-blue text-xs font-semibold text-white'
const volver = `${cfg.route}/${oltId}`
const numero = (i: number) => i + 1
const hayServicio = computed(() => delGrupo('servicio').some(visible))
</script>

<template>
  <div class="space-y-4 pb-2">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">Registrar {{ eq }} <small class="text-base text-slate-500">{{ cfg.label }}</small></h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink :to="cfg.route" class="text-so-blue">OLT</RouterLink> / <RouterLink :to="volver" class="text-so-blue">{{ oltNombre || 'OLT' }}</RouterLink> / Registrar</p>
      </div>
      <RouterLink :to="volver" class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50"><ArrowLeftIcon class="size-4" /> Volver</RouterLink>
    </header>

    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{{ error }}</p>

    <!-- ONUs conectadas que la OLT ve pero no están registradas -->
    <div v-if="esHuawei && detectadas.length" class="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
      <p class="mb-2 font-medium text-amber-800">{{ detectadas.length }} ONU(s) conectada(s) sin registrar — elige una para rellenar el formulario</p>
      <ul class="space-y-1.5">
        <li v-for="d in detectadas" :key="d.serial" class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span class="font-mono text-xs">{{ d.serial }}</span>
          <span class="font-medium">{{ d.marca ?? d.vendor_id ?? '—' }}</span><span class="text-slate-600">{{ d.modelo ?? '' }}</span>
          <span>Puerto {{ d.frame }}/{{ d.slot }}/{{ d.port }}</span>
          <button type="button" class="ml-auto rounded bg-so-blue px-3 py-1 text-xs font-medium text-white hover:brightness-110" @click="usar(d)">Usar este equipo</button>
        </li>
      </ul>
    </div>

    <form id="form-ont" class="space-y-4" novalidate @submit.prevent="registrar">
      <!-- 1. Equipo -->
      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">1</span> {{ GRUPOS[0]!.titulo }}</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField :label="campos.find((f) => f.key === 'serial')?.label ?? 'Serial'" required :error="errores.serial" :help="errores.serial ? '' : campos.find((f) => f.key === 'serial')?.help" :span="2">
            <input v-model="form.serial" :class="[...cls('serial'), 'font-mono']" :aria-invalid="!!errores.serial" :placeholder="campos.find((f) => f.key === 'serial')?.placeholder" autocomplete="off" spellcheck="false" @input="normalizarSerial" />
          </FormField>
          <!-- Marca detectada por el serial -->
          <div aria-live="polite">
            <p class="text-sm font-medium text-slate-700">Marca detectada</p>
            <div v-if="marca?.marca" class="mt-1 flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"><CheckCircleIcon class="size-5 shrink-0" /><span><b>{{ marca.marca }}</b> <small class="font-mono text-emerald-600">{{ marca.vendor_id }}</small></span></div>
            <div v-else-if="marca?.vendor_id" class="mt-1 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"><ExclamationTriangleIcon class="size-5 shrink-0" /><span>Marca no reconocida <small class="font-mono">({{ marca.vendor_id }})</small></span></div>
            <div v-else-if="String(form.serial ?? '').length >= 8" class="mt-1 flex items-center gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"><ExclamationTriangleIcon class="size-5 shrink-0" />No se puede deducir del serial</div>
            <div v-else class="mt-1 flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"><SignalIcon class="size-5 shrink-0" />Escribe el serial</div>
          </div>

          <template v-for="f in delGrupo('equipo')" :key="f.key">
            <FormField v-if="visible(f)" :label="f.label" :required="f.required" :error="errores[f.key]" :help="f.help" :span="f.key === 'descripcion' || f.key === 'nombre' ? undefined : undefined">
              <select v-if="f.type === 'select'" v-model="form[f.key]" :class="cls(f.key)" :aria-invalid="!!errores[f.key]"><option value="">— Seleccionar —</option><option v-for="o in f.options ?? opciones[f.key] ?? []" :key="o.value" :value="o.value">{{ o.label }}</option></select>
              <input v-else v-model="form[f.key]" :type="f.type === 'number' ? 'number' : 'text'" :placeholder="f.placeholder" :class="cls(f.key)" :aria-invalid="!!errores[f.key]" autocomplete="off" />
            </FormField>
          </template>
        </div>
      </Panel>

      <!-- 2. Ubicación -->
      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">2</span> {{ GRUPOS[1]!.titulo }}</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <template v-for="f in delGrupo('ubicacion')" :key="f.key">
            <FormField v-if="visible(f)" :label="f.label" :required="f.required" :error="errores[f.key]" :help="f.help">
              <input v-model="form[f.key]" type="number" :min="f.min" :class="cls(f.key)" :aria-invalid="!!errores[f.key]" />
            </FormField>
          </template>
          <div>
            <p class="text-sm font-medium text-slate-700">{{ esHuawei ? 'ONT-ID' : 'ONU-ID' }} que se asignará</p>
            <p class="mt-1 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm"><b v-if="siguiente !== null">{{ siguiente }}</b><span v-else class="text-slate-400">Se calcula al indicar el puerto</span></p>
            <p class="mt-1 text-xs text-slate-500">Es el primer ID libre del puerto.</p>
          </div>
          <div v-if="cupo" class="md:col-span-2 lg:col-span-3">
            <p class="text-sm font-medium text-slate-700">Ocupación del puerto PON</p>
            <div :class="['mt-1 flex flex-wrap items-center gap-3 rounded border px-3 py-2 text-sm', cupo.nivel === 'lleno' ? 'border-red-300 bg-red-50 text-red-700' : cupo.nivel === 'alto' || cupo.nivel === 'critico' ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50']">
              <OcupacionBar :usados="cupo.usados" :capacidad="cupo.capacidad" :nivel="cupo.nivel" :pct="cupo.pct" />
              <span v-if="cupo.nivel === 'lleno'">Puerto lleno: no se puede registrar otra ONU aquí. Elige otro puerto PON.</span>
              <span v-else-if="cupo.advertencia">{{ cupo.advertencia }}</span>
              <span v-else>{{ cupo.libres }} lugar(es) libre(s).</span>
            </div>
          </div>
        </div>
      </Panel>

      <!-- 3. Servicio -->
      <Panel v-if="hayServicio">
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">3</span> {{ GRUPOS[2]!.titulo }}</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <template v-for="f in delGrupo('servicio')" :key="f.key">
            <FormField v-if="visible(f)" :label="f.label" :required="f.required" :error="errores[f.key]" :help="f.help">
              <select v-if="f.type === 'select'" v-model="form[f.key]" :class="cls(f.key)" :aria-invalid="!!errores[f.key]"><option value="">— Seleccionar —</option><option v-for="o in f.options ?? opciones[f.key] ?? []" :key="o.value" :value="o.value">{{ o.label }}</option></select>
              <input v-else v-model="form[f.key]" :type="f.type === 'number' ? 'number' : 'text'" :placeholder="f.placeholder" :class="cls(f.key)" :aria-invalid="!!errores[f.key]" autocomplete="off" />
            </FormField>
          </template>
        </div>
        <p v-if="Object.values(opciones).some((o) => !o.length)" class="mt-3 text-xs text-amber-700">Algún catálogo está vacío: da de alta los perfiles o VLANs en la pestaña correspondiente de la OLT.</p>
      </Panel>

      <!-- 4. Cliente (Huawei) -->
      <Panel v-if="esHuawei">
        <h2 class="mb-1 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">{{ numero(hayServicio ? 3 : 2) }}</span> Cliente y contrato <small class="font-normal text-slate-400">(opcional)</small></h2>
        <p class="mb-3 text-xs text-slate-500">Si eliges un contrato sin ONU, queda vinculado a este equipo al registrarlo. También se puede hacer después.</p>
        <div class="grid gap-4 md:grid-cols-2">
          <FormField label="Cliente">
            <select v-model="selCliente" :class="cls('cliente')"><option value="">— Sin vincular —</option><option v-for="c in clientes" :key="c.id" :value="c.id">{{ c.nombre_completo }}</option></select>
          </FormField>
          <FormField label="Contrato" :help="selCliente && !contratosLibres.length ? 'Este cliente no tiene contratos libres (sin ONU).' : undefined">
            <select v-model="selContrato" :disabled="!selCliente" :class="cls('contrato')"><option value="">— Seleccionar —</option><option v-for="k in contratosLibres" :key="k.id" :value="k.id">{{ k.numero }}</option></select>
          </FormField>
        </div>
      </Panel>
    </form>

    <div class="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.05)] backdrop-blur sm:mx-0 sm:rounded sm:border">
      <p class="text-xs text-slate-500"><span class="text-so-red">*</span> Campo obligatorio · se envía a la OLT y puede tardar unos segundos</p>
      <div class="flex gap-2">
        <RouterLink :to="volver" class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">Cancelar</RouterLink>
        <button type="submit" form="form-ont" :disabled="guardando || cupo?.nivel === 'lleno'" class="rounded bg-so-blue px-5 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60">{{ guardando ? 'Registrando en la OLT…' : `Registrar ${eq}` }}</button>
      </div>
    </div>
  </div>
</template>
