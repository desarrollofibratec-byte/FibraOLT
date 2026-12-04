<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { CheckCircleIcon, ExclamationTriangleIcon, XCircleIcon, ArrowPathIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import FormField from '@/components/ui/FormField.vue'
import OcupacionBar from '@/components/infra/OcupacionBar.vue'
import NapAsignar from '@/components/infra/NapAsignar.vue'
import { api } from '@/lib/api'
import { BRANDS, type Brand } from '@/config/olt-brands'
import { useCatalogosStore } from '@/stores/catalogos'
import { useClientesStore } from '@/stores/clientes'

// Asistente de alta de servicio: cliente → contrato y plan → OLT (preparación) → equipo → caja → registro y verificación.
// Cada paso guarda lo suyo en cuanto se confirma: si algo falla se retoma desde ?cliente=&contrato= sin repetir nada.
const route = useRoute(); const router = useRouter()
const cat = useCatalogosStore(); const store = useClientesStore()
const J = (m: string, b: unknown): RequestInit => ({ method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })

const PASOS = ['Cliente', 'Contrato y plan', 'OLT y preparación', 'Equipo', 'Caja (opcional)', 'Registro y verificación']
const paso = ref(0)
const error = ref(''); const ocupado = ref(false)
const cliente = ref<{ id: string; nombre: string } | null>(null)
const contrato = ref<{ id: string; numero: string; plan_id: string | null; nap_id: string | null; nap_puerto: number | null } | null>(null)

// ---------------- Paso 1: cliente ----------------
interface Cli { id: string; nombre_completo: string; telefono: string | null; direccion: string | null }
const modoCli = ref<'buscar' | 'nuevo'>('buscar')
const busca = ref(''); const clientes = ref<Cli[]>([])
const nuevoCli = reactive({ nombre_completo: '', telefono: '', telefono2: '', calle: '', num_ext: '', colonia: '', municipio: '', zona_id: '' })
async function buscarClientes() { try { clientes.value = await api<Cli[]>(`/clientes?q=${encodeURIComponent(busca.value)}`) } catch { clientes.value = [] } }
let tBusca: ReturnType<typeof setTimeout> | undefined
watch(busca, () => { clearTimeout(tBusca); tBusca = setTimeout(buscarClientes, 300) })
const filtrados = computed(() => clientes.value.slice(0, 8))
async function elegirCliente(c: Cli) { cliente.value = { id: c.id, nombre: c.nombre_completo }; await cargarContratosDe(c.id); paso.value = 1 }
async function crearCliente() {
  error.value = ''
  if (!nuevoCli.nombre_completo.trim()) { error.value = 'El nombre del cliente es obligatorio'; return }
  ocupado.value = true
  try {
    const datos: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(nuevoCli)) if (String(val).trim()) datos[k] = val
    const c = await store.crear(datos)
    cliente.value = { id: c.id, nombre: c.nombre_completo }; contratosCli.value = []; paso.value = 1
  } catch (e) { error.value = (e as Error).message } finally { ocupado.value = false }
}

// ---------------- Paso 2: contrato y plan ----------------
const contratosCli = ref<{ id: string; numero: string; estado: string; con_ont: boolean; plan_id: string | null }[]>([])
const planSel = ref(''); const usarExistente = ref('')
async function cargarContratosDe(id: string) {
  const d = await api<{ contratos: { id: string; numero: string; estado: string; plan_id: string | null; ont: unknown; nap_id: string | null; nap_puerto: number | null }[] }>(`/clientes/${id}`)
  contratosCli.value = d.contratos.filter((k) => k.estado !== 'finalizado').map((k) => ({ id: k.id, numero: k.numero, estado: k.estado, con_ont: !!k.ont, plan_id: k.plan_id }))
  const k = d.contratos.find((x) => x.id === contrato.value?.id)
  if (k && contrato.value) contrato.value = { ...contrato.value, nap_id: k.nap_id ?? null, nap_puerto: k.nap_puerto ?? null }
}
const libres = computed(() => contratosCli.value.filter((k) => !k.con_ont))
const planActual = computed(() => cat.planes.find((p) => p.id === (contrato.value?.plan_id ?? planSel.value)))
async function confirmarContrato() {
  error.value = ''; ocupado.value = true
  try {
    if (usarExistente.value) {
      const k = contratosCli.value.find((x) => x.id === usarExistente.value)!
      if (planSel.value && planSel.value !== k.plan_id) await store.actualizarContrato(k.id, { plan_id: planSel.value })
      contrato.value = { id: k.id, numero: k.numero, plan_id: planSel.value || k.plan_id, nap_id: null, nap_puerto: null }
    } else {
      if (!planSel.value) { error.value = 'Elige el plan del cliente'; return }
      const k = (await store.crearContrato(cliente.value!.id, planSel.value)) as { id: string; numero: string }
      contrato.value = { id: k.id, numero: k.numero, plan_id: planSel.value, nap_id: null, nap_puerto: null }
    }
    paso.value = 2; await cargarOlts()
  } catch (e) { error.value = (e as Error).message } finally { ocupado.value = false }
}

// ---------------- Paso 3: OLT y preparación ----------------
interface OltRow { id: string; nombre: string; brand: Brand; host: string; last_test_ok: boolean | null }
const olts = ref<OltRow[]>([]); const oltId = ref('')
const olt = computed(() => olts.value.find((o) => o.id === oltId.value) ?? null)
const cfg = computed(() => (olt.value ? BRANDS[olt.value.brand] : null))
const esHuawei = computed(() => olt.value?.brand === 'huawei')
async function cargarOlts() {
  if (olts.value.length) return
  try {
    const todas = await api<OltRow[]>('/olt-devices')
    olts.value = todas.filter((o) => (['huawei', 'vsol', 'zte'] as string[]).includes(o.brand))
    if (olts.value.length === 1) oltId.value = olts.value[0]!.id
  } catch (e) { error.value = (e as Error).message }
}
interface Chequeo { nivel: 'ok' | 'aviso' | 'error'; texto: string; ayuda?: string; ir?: string }
const chequeos = ref<Chequeo[]>([]); const verificando = ref(false)
const opciones = reactive<Record<string, { value: string | number; label: string }[]>>({})
async function lista(url: string) { try { return await api<Record<string, unknown>[]>(url) } catch { return null } }
async function verificarOlt() {
  if (!olt.value || !cfg.value) return
  verificando.value = true; chequeos.value = []; const out: Chequeo[] = []
  const volverOlt = `${cfg.value.route}/${olt.value.id}`
  out.push(olt.value.last_test_ok ? { nivel: 'ok', texto: 'La OLT responde' } : { nivel: 'aviso', texto: olt.value.last_test_ok === false ? 'La última prueba de conexión a la OLT falló' : 'La conexión a la OLT no se ha probado', ayuda: 'Prueba la conexión desde la ficha de la OLT antes de registrar.', ir: volverOlt })
  for (const f of cfg.value.registerFields.filter((x) => x.optionsUrl)) {
    const rows = await lista(f.optionsUrl!.replace('{oltId}', olt.value.id))
    opciones[f.key] = (rows ?? []).map((r) => ({ value: String(r[f.optionValue ?? 'id']), label: f.optionLabel ? f.optionLabel(r) : String(r.nombre ?? r.id) }))
    if (f.key === 'modelo_id') continue
    out.push(rows?.length ? { nivel: 'ok', texto: `${f.label}: ${rows.length} disponible(s)` } : { nivel: f.required ? 'error' : 'aviso', texto: `${f.label}: no hay ninguno registrado en el panel`, ayuda: 'Créalo en la ficha de la OLT (pestaña de perfiles) y vuelve a verificar. Debe existir también en la propia OLT.', ir: volverOlt })
  }
  if (esHuawei.value) {
    const vl = await lista(`/olt-vlans/${olt.value.id}`)
    out.push(vl?.length ? { nivel: 'ok', texto: `VLANs registradas: ${vl.map((x) => x.vlan_id).join(', ')}` } : { nivel: 'aviso', texto: 'No hay VLANs registradas en el panel', ayuda: 'Puedes escribir el ID de la VLAN a mano, pero conviene registrarla (servicio y, si usas TR-069, gestión).', ir: volverOlt })
    const lp = await lista(`/olt-line-profiles/${olt.value.id}`)
    const conAcs = (lp ?? []).filter((p) => p.acs_url)
    out.push(!lp?.length ? { nivel: 'aviso', texto: 'No hay perfiles de línea (line profile) en el panel', ayuda: 'El plan puede indicar el line profile; si no, escríbelo a mano. Deben existir en la OLT.', ir: volverOlt }
      : conAcs.length ? { nivel: 'ok', texto: `${conAcs.length} perfil(es) de línea con ACS URL (TR-069)` } : { nivel: 'aviso', texto: 'Ningún perfil de línea tiene ACS URL: las ONT no se anunciarán solas al ACS', ayuda: 'Agrega la ACS URL (http://IP-PUBLICA:7547) al perfil de línea que usarás, o configura el ACS en la ONT a mano.', ir: volverOlt })
  }
  const p = planActual.value
  if (esHuawei.value && !(opciones.speed_profile_id?.length) && !(await lista(`/olt-line-profiles/${olt.value.id}`))?.length) out.push({ nivel: 'error', texto: 'La OLT no tiene ningún speed profile ni line profile en el panel: sin uno de los dos no se puede registrar la ONT', ayuda: 'Pulsa «Crear en la OLT el perfil del plan» (abajo) para generarlo, o créalo en la ficha de la OLT.' })
  if (esHuawei.value && p) out.push(p.olt_speed_profile_id ? { nivel: 'ok', texto: `El plan «${p.nombre}» ya tiene su speed profile en la OLT` } : { nivel: 'aviso', texto: `El plan «${p.nombre}» no tiene speed profile asociado`, ayuda: 'Elegirás el perfil a mano en el paso Equipo. Asócialo al plan en Clientes → Catálogos para automatizarlo.', ir: '/clientes/catalogos' })
  try { const s = await api<{ disponible: boolean }>('/genieacs/status'); out.push(s.disponible ? { nivel: 'ok', texto: 'El servidor TR-069 (GenieACS) responde' } : { nivel: 'aviso', texto: 'GenieACS no responde', ayuda: 'Sin ACS no se podrá administrar la ONT por TR-069. Revisa docker compose y la URL en TR-069 → Servidores.', ir: '/tr069/servidores' }) } catch { out.push({ nivel: 'aviso', texto: 'No se pudo consultar GenieACS', ir: '/tr069/servidores' }) }
  chequeos.value = out; verificando.value = false
}
const creandoPerfil = ref(false)
const planSinPerfil = computed(() => esHuawei.value && !!planActual.value && !planActual.value.olt_speed_profile_id)
/** Crea EN LA OLT (por SSH) el speed profile del plan (dba-profile + line profile con el mismo ID) y lo asocia al plan. */
async function crearPerfilPlan() {
  const p = planActual.value; if (!p || !olt.value) return
  if (!confirm(`Se creará en la OLT «${olt.value.nombre}» el perfil «${p.nombre}» (${p.velocidad_bajada_mbps}/${p.velocidad_subida_mbps} Mbps): dba-profile + line profile. ¿Continuar?`)) return
  creandoPerfil.value = true; error.value = ''
  try {
    const existentes = await api<{ profile_id: number }[]>(`/olt-speed-profiles/${olt.value.id}`)
    let id = Math.max(100, ...existentes.map((x) => x.profile_id + 1)); let creado: { id: string } | null = null
    for (let i = 0; i < 5 && !creado; i++, id++) {
      try {
        creado = await api<{ id: string }>(`/olt-speed-profiles/${olt.value.id}`, J('POST', { profile_id: id, nombre: `Plan-${p.nombre}`.replace(/[^\w -]/g, '').slice(0, 40), downstream_kbps: p.velocidad_bajada_mbps * 1024, upstream_kbps: p.velocidad_subida_mbps * 1024, prioridad: 0 }))
      } catch (e) { if (!/exist|ya existe|already/i.test((e as Error).message) || i === 4) throw e }
    }
    await api(`/catalogos/planes/${p.id}`, J('PATCH', { nombre: p.nombre, velocidad_bajada_mbps: p.velocidad_bajada_mbps, velocidad_subida_mbps: p.velocidad_subida_mbps, precio_mensual: p.precio_mensual, activo: p.activo, olt_speed_profile_id: creado!.id }))
    await cat.recargar(); await verificarOlt()
  } catch (e) { error.value = `No se pudo crear el perfil en la OLT: ${(e as Error).message}` } finally { creandoPerfil.value = false }
}
watch(oltId, () => { if (oltId.value) void verificarOlt() })
const bloqueos = computed(() => chequeos.value.filter((c) => c.nivel === 'error'))
function irEquipo() {
  if (!olt.value) { error.value = 'Elige la OLT'; return }
  error.value = ''; prellenar(); paso.value = 3
  if (esHuawei.value) void cargarDetectadas()
}

// ---------------- Paso 4: equipo y servicio ----------------
const form = reactive<Record<string, unknown>>({}); const errores = reactive<Record<string, string>>({})
const campos = computed(() => cfg.value?.registerFields ?? [])
const visible = (f: { showIf?: (x: Record<string, unknown>) => boolean }) => !f.showIf || f.showIf(form)
function prellenar() {
  for (const k of Object.keys(form)) delete form[k]
  for (const f of campos.value) form[f.key] = f.default ?? ''
  form.descripcion = cliente.value?.nombre ?? ''
  const p = planActual.value
  if (p?.olt_speed_profile_id && opciones.speed_profile_id?.some((o) => o.value === p.olt_speed_profile_id)) form.speed_profile_id = p.olt_speed_profile_id
}
interface Detectada { frame: number; slot: number; port: number; serial: string; modelo: string | null; marca: string | null; vendor_id: string | null }
const detectadas = ref<Detectada[]>([])
async function cargarDetectadas() { try { detectadas.value = (await api<{ detectadas: Detectada[] | null }>(`/olt-live/${oltId.value}`)).detectadas ?? [] } catch { detectadas.value = [] } }
function usarDetectada(d: Detectada) { Object.assign(form, { serial: d.serial, frame: d.frame, slot: d.slot, port: d.port }) }
interface Marca { marca: string | null; vendor_id: string | null }
const marca = ref<Marca | null>(null); let tMarca: ReturnType<typeof setTimeout> | undefined
watch(() => form.serial, (val) => {
  clearTimeout(tMarca)
  const s = String(val ?? '').replace(/\s+/g, '').toUpperCase()
  if (s !== val) { form.serial = s; return }
  if (s.length < 8) { marca.value = null; return }
  tMarca = setTimeout(async () => { try { marca.value = await api<Marca>(`/olt-live/marca/${encodeURIComponent(s)}`) } catch { marca.value = null } }, 250)
})
interface Cupo { usados: number; capacidad: number; libres: number; pct: number; nivel: string; advertencia: string | null }
const cupo = ref<Cupo | null>(null); let tCupo: ReturnType<typeof setTimeout> | undefined
watch(() => [form.frame, form.slot, form.port, oltId.value], () => {
  clearTimeout(tCupo)
  const vs = olt.value?.brand === 'vsol'
  if (!olt.value || form.port === '' || form.port == null || (!vs && (form.slot === '' || form.slot == null))) { cupo.value = null; return }
  const q = `olt=${oltId.value}&frame=${vs ? 0 : form.frame ?? 0}&slot=${vs ? 0 : form.slot}&port=${form.port}`
  tCupo = setTimeout(async () => { try { cupo.value = await api<Cupo>(`/infra/capacidad-pon?${q}`) } catch { cupo.value = null } }, 350)
})
function validarEquipo() {
  for (const k of Object.keys(errores)) delete errores[k]
  for (const f of campos.value.filter((x) => x.required && visible(x))) if (form[f.key] === '' || form[f.key] == null) errores[f.key] = 'Obligatorio'
  if (esHuawei.value && !form.speed_profile_id && (form.line_profile_id === '' || form.line_profile_id == null)) {
    errores.speed_profile_id = 'Elige el plan (speed profile) o indica un Line profile'
    errores.line_profile_id = 'Obligatorio si no eliges un plan (speed profile)'
  }
  if (cupo.value?.nivel === 'lleno') errores.port = 'Ese puerto PON está lleno: elige otro'
  if (Object.keys(errores).length) { error.value = 'Completa los campos marcados'; return false }
  error.value = ''; return true
}
function irCaja() { if (validarEquipo()) paso.value = 4 }

// ---------------- Paso 6: registro y verificación ----------------
interface Resultado { creada: Record<string, unknown>; serial: string }
const res = ref<Resultado | null>(null)
const esNum = (x: unknown) => x !== '' && x != null && Number.isFinite(Number(x))
async function registrar() {
  if (!validarEquipo() || !olt.value || !cfg.value || !contrato.value) return
  ocupado.value = true; error.value = ''
  try {
    const body: Record<string, unknown> = {}
    for (const f of campos.value) { const x = form[f.key]; if (!visible(f) || x === '' || x == null) continue; body[f.key] = f.type === 'number' && esNum(x) ? Number(x) : x }
    if (esHuawei.value) body.contrato_id = contrato.value.id
    const base = esHuawei.value ? `/olt/${oltId.value}` : `${cfg.value.route}/${oltId.value}`
    const creada = await api<Record<string, unknown>>(`${base}/onts`, J('POST', body))
    res.value = { creada, serial: String(creada.serial ?? form.serial) }
    await cargarContratosDe(cliente.value!.id)
    void verificar(); iniciarPolling()
  } catch (e) { error.value = (e as Error).message; paso.value = 3 } finally { ocupado.value = false }
}
const v = reactive({ registrada: false, vinculada: false, linea: 'pendiente' as 'pendiente' | 'online' | 'offline', rx: null as number | null, tr069: 'pendiente' as 'pendiente' | 'ok', tr069Id: '' })
let timer: ReturnType<typeof setInterval> | undefined; let intentos = 0
async function verificar() {
  if (!res.value || !cfg.value) return
  v.registrada = true
  try {
    const o = await api<Record<string, unknown>>(cfg.value.ontUrl(oltId.value, res.value.creada))
    const st = String(o.run_state ?? o.estado ?? '').toLowerCase()
    v.linea = st === 'online' ? 'online' : 'offline'
    const rx = o.rx_power_dbm ?? o.rx_power ?? o.rxPowerDbm; v.rx = rx == null || rx === '' ? null : Number(rx)
  } catch { /* la caché aún no tiene la ONT */ }
  if (esHuawei.value) v.vinculada = contratosCli.value.some((k) => k.id === contrato.value?.id && k.con_ont)
  try {
    const d = await api<{ id: string }>(`/tr069-devices/by-serial/${encodeURIComponent(res.value.serial)}`)
    v.tr069 = 'ok'; v.tr069Id = d.id
  } catch { /* todavía no está en el ACS */ }
}
function iniciarPolling() { clearInterval(timer); intentos = 0; timer = setInterval(async () => { intentos++; await verificar(); if (intentos >= 40 || (v.linea === 'online' && v.tr069 === 'ok')) clearInterval(timer) }, 8000) }
onBeforeUnmount(() => { clearInterval(timer); clearTimeout(tBusca); clearTimeout(tMarca); clearTimeout(tCupo) })
const refrescando = ref(false)
async function actualizarEstado() {
  if (!cfg.value) return; refrescando.value = true
  try { await api(cfg.value.syncOntsUrl(oltId.value), J('POST', {})).catch(() => undefined); await cargarContratosDe(cliente.value!.id); await verificar() } finally { refrescando.value = false }
}
async function sincronizarAcs() {
  refrescando.value = true; error.value = ''
  try { await api('/tr069-sync', J('POST', {})); await verificar(); if (v.tr069 !== 'ok') error.value = 'GenieACS aún no tiene esta ONT. Verifica que tenga la ACS URL y alcance el puerto 7547; reinicia la ONT y vuelve a intentar.' } catch (e) { error.value = (e as Error).message } finally { refrescando.value = false }
}
const rxTono = computed(() => (v.rx == null ? '' : v.rx > -8 ? 'text-so-amber' : v.rx >= -25 ? 'text-so-green' : v.rx >= -27 ? 'text-so-amber' : 'text-so-red'))
const terminado = computed(() => v.registrada && v.linea === 'online')
const alCaja = async () => { await cargarContratosDe(cliente.value!.id) }

onMounted(async () => {
  await cat.ensureLoaded()
  const qc = route.query.cliente as string | undefined, qk = route.query.contrato as string | undefined
  if (qc) {
    try {
      const d = await api<{ id: string; nombre_completo: string; contratos: { id: string; numero: string; plan_id: string | null; nap_id: string | null; nap_puerto: number | null }[] }>(`/clientes/${qc}`)
      cliente.value = { id: d.id, nombre: d.nombre_completo }; await cargarContratosDe(d.id)
      const k = d.contratos.find((x) => x.id === qk)
      if (k) { contrato.value = { id: k.id, numero: k.numero, plan_id: k.plan_id, nap_id: k.nap_id ?? null, nap_puerto: k.nap_puerto ?? null }; planSel.value = k.plan_id ?? ''; paso.value = 2; await cargarOlts() } else paso.value = 1
    } catch (e) { error.value = (e as Error).message }
  }
  void buscarClientes()
})
const inp = 'mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
const cls = (k: string) => [inp, errores[k] ? '!border-so-red' : '']
const IC = { ok: CheckCircleIcon, aviso: ExclamationTriangleIcon, error: XCircleIcon }
const COL = { ok: 'text-so-green', aviso: 'text-so-amber', error: 'text-so-red' }
function reiniciar() {
  clearInterval(timer); res.value = null
  Object.assign(v, { registrada: false, vinculada: false, linea: 'pendiente', rx: null, tr069: 'pendiente', tr069Id: '' })
  cliente.value = null; contrato.value = null; paso.value = 0; planSel.value = ''; usarExistente.value = ''; error.value = ''
  void router.replace('/alta-servicio')
}
</script>

<template>
  <div class="space-y-4 pb-2">
    <header>
      <h1 class="text-2xl font-light text-slate-800">Alta de servicio <small class="text-base text-slate-500">cliente · plan · ONT · TR-069</small></h1>
      <p class="mt-0.5 text-xs text-slate-500">Inicio / Alta de servicio</p>
    </header>

    <ol class="flex flex-wrap gap-2 text-xs">
      <li v-for="(n, i) in PASOS" :key="n" :class="['flex items-center gap-1.5 rounded-full px-3 py-1', i === paso ? 'bg-so-blue text-white' : i < paso ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500']">
        <span class="font-semibold">{{ i < paso ? '✓' : i + 1 }}</span> {{ n }}
      </li>
    </ol>
    <p v-if="cliente" class="text-sm text-slate-600">Cliente: <b>{{ cliente.nombre }}</b><template v-if="contrato"> · Contrato <b>{{ contrato.numero }}</b></template><template v-if="planActual"> · Plan <b>{{ planActual.nombre }}</b> ({{ planActual.velocidad_bajada_mbps }}/{{ planActual.velocidad_subida_mbps }} Mbps)</template></p>
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{{ error }}</p>

    <!-- 1. Cliente -->
    <Panel v-if="paso === 0" titulo="1 · ¿Quién es el cliente?">
      <div class="mb-3 flex gap-2 text-sm"><button :class="['rounded px-3 py-1.5', modoCli === 'buscar' ? 'bg-so-blue text-white' : 'border border-slate-300']" @click="modoCli = 'buscar'">Cliente existente</button><button :class="['rounded px-3 py-1.5', modoCli === 'nuevo' ? 'bg-so-blue text-white' : 'border border-slate-300']" @click="modoCli = 'nuevo'">Cliente nuevo</button></div>
      <template v-if="modoCli === 'buscar'">
        <input v-model="busca" :class="inp" placeholder="Buscar por nombre, teléfono o documento…" />
        <ul class="mt-2 divide-y divide-slate-100">
          <li v-for="c in filtrados" :key="c.id" class="flex items-center gap-3 py-2 text-sm"><div><b>{{ c.nombre_completo }}</b><small class="block text-slate-500">{{ c.telefono ?? 'sin teléfono' }} · {{ c.direccion ?? 'sin dirección' }}</small></div><button class="ml-auto rounded bg-so-blue px-3 py-1 text-xs text-white" @click="elegirCliente(c)">Elegir</button></li>
          <li v-if="!filtrados.length" class="py-4 text-center text-sm text-slate-500">Sin resultados. Crea un cliente nuevo.</li>
        </ul>
      </template>
      <form v-else class="grid gap-3 md:grid-cols-2 lg:grid-cols-3" @submit.prevent="crearCliente">
        <FormField label="Nombre completo" required :span="2"><input v-model="nuevoCli.nombre_completo" :class="inp" /></FormField>
        <FormField label="Zona"><select v-model="nuevoCli.zona_id" :class="inp"><option value="">— Sin zona —</option><option v-for="z in cat.zonas" :key="z.id" :value="z.id">{{ z.nombre }}</option></select></FormField>
        <FormField label="Teléfono (10 dígitos)"><input v-model="nuevoCli.telefono" :class="inp" inputmode="tel" /></FormField>
        <FormField label="WhatsApp"><input v-model="nuevoCli.telefono2" :class="inp" inputmode="tel" /></FormField>
        <span />
        <FormField label="Calle"><input v-model="nuevoCli.calle" :class="inp" /></FormField>
        <FormField label="Número"><input v-model="nuevoCli.num_ext" :class="inp" /></FormField>
        <FormField label="Colonia"><input v-model="nuevoCli.colonia" :class="inp" /></FormField>
        <FormField label="Municipio"><input v-model="nuevoCli.municipio" :class="inp" /></FormField>
        <div class="flex items-end"><button :disabled="ocupado" class="rounded bg-so-blue px-5 py-2 text-sm text-white disabled:opacity-60">{{ ocupado ? 'Creando…' : 'Crear y continuar' }}</button></div>
        <p class="text-xs text-slate-500 md:col-span-3">Los datos fiscales, la ubicación en el mapa y lo demás se completan después en la ficha del cliente.</p>
      </form>
    </Panel>

    <!-- 2. Contrato y plan -->
    <Panel v-if="paso === 1" titulo="2 · Contrato y plan">
      <div class="grid gap-3 md:grid-cols-2">
        <FormField label="Plan comercial" required><select v-model="planSel" :class="inp"><option value="">— Seleccionar —</option><option v-for="p in cat.planes.filter((x) => x.activo)" :key="p.id" :value="p.id">{{ p.nombre }} — {{ p.velocidad_bajada_mbps }}/{{ p.velocidad_subida_mbps }} Mbps · ${{ p.precio_mensual }}</option></select></FormField>
        <FormField v-if="libres.length" label="Contrato"><select v-model="usarExistente" :class="inp"><option value="">Crear un contrato nuevo</option><option v-for="k in libres" :key="k.id" :value="k.id">Usar {{ k.numero }} (sin ONU)</option></select></FormField>
      </div>
      <p v-if="!cat.planes.length" class="mt-2 text-sm text-so-amber">No hay planes. Créalos en <RouterLink to="/clientes/catalogos" class="underline">Clientes → Catálogos</RouterLink>.</p>
      <div class="mt-4 flex gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="paso = 0">Atrás</button><button :disabled="ocupado" class="rounded bg-so-blue px-5 py-2 text-sm text-white disabled:opacity-60" @click="confirmarContrato">{{ ocupado ? 'Guardando…' : 'Continuar' }}</button></div>
    </Panel>

    <!-- 3. OLT -->
    <Panel v-if="paso === 2" titulo="3 · OLT y preparación">
      <FormField label="OLT donde se instalará"><select v-model="oltId" :class="inp"><option value="">— Seleccionar —</option><option v-for="o in olts" :key="o.id" :value="o.id">{{ o.nombre }} ({{ BRANDS[o.brand].label }})</option></select></FormField>
      <p v-if="!olts.length" class="mt-2 text-sm text-so-amber">No hay OLT registradas en el panel.</p>
      <div v-if="olt" class="mt-4">
        <div class="mb-2 flex items-center gap-2"><h3 class="text-sm font-semibold text-slate-700">Verificación previa</h3><button class="flex items-center gap-1 text-xs text-so-blue" @click="verificarOlt"><ArrowPathIcon :class="['size-3.5', verificando && 'animate-spin']" /> Volver a verificar</button></div>
        <ul class="space-y-1.5 text-sm"><li v-for="(c, i) in chequeos" :key="i" class="flex gap-2"><component :is="IC[c.nivel]" :class="['mt-0.5 size-5 shrink-0', COL[c.nivel]]" /><div>{{ c.texto }}<p v-if="c.ayuda" class="text-xs text-slate-500">{{ c.ayuda }} <RouterLink v-if="c.ir" :to="c.ir" target="_blank" class="text-so-blue underline">Abrir</RouterLink></p></div></li></ul>
      </div>
      <div v-if="planSinPerfil && olt && !verificando" class="mt-3 rounded border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
        <p>El plan <b>{{ planActual?.nombre }}</b> aún no tiene perfil en la OLT. El panel puede crearlo por ti (velocidad {{ planActual?.velocidad_bajada_mbps }}/{{ planActual?.velocidad_subida_mbps }} Mbps) y dejarlo asociado al plan.</p>
        <button :disabled="creandoPerfil" class="mt-2 rounded bg-so-blue px-4 py-2 text-xs font-medium text-white disabled:opacity-60" @click="crearPerfilPlan">{{ creandoPerfil ? 'Creando en la OLT…' : 'Crear en la OLT el perfil del plan' }}</button>
      </div>
      <div class="mt-4 flex gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="paso = 1">Atrás</button><button :disabled="!olt || verificando || bloqueos.length > 0" class="rounded bg-so-blue px-5 py-2 text-sm text-white disabled:opacity-60" @click="irEquipo">Continuar</button><span v-if="bloqueos.length" class="self-center text-xs text-so-red">Resuelve los puntos en rojo para continuar.</span></div>
    </Panel>

    <!-- 4. Equipo -->
    <Panel v-if="paso === 3 && cfg" :titulo="`4 · Equipo y servicio (${cfg.label})`">
      <div v-if="esHuawei && detectadas.length" class="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm"><p class="mb-1 font-medium text-amber-800">{{ detectadas.length }} ONU(s) conectada(s) sin registrar</p>
        <ul class="space-y-1"><li v-for="d in detectadas" :key="d.serial" class="flex flex-wrap items-center gap-x-4"><span class="font-mono text-xs">{{ d.serial }}</span><b>{{ d.marca ?? d.vendor_id ?? '—' }}</b><span class="text-slate-600">{{ d.modelo }}</span><span>Puerto {{ d.frame }}/{{ d.slot }}/{{ d.port }}</span><button class="ml-auto rounded bg-so-blue px-3 py-1 text-xs text-white" @click="usarDetectada(d)">Usar</button></li></ul></div>
      <div class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <template v-for="f in campos" :key="f.key">
          <FormField v-if="visible(f)" :label="f.label" :required="f.required" :error="errores[f.key]" :help="f.help">
            <select v-if="f.type === 'select'" v-model="form[f.key]" :class="cls(f.key)"><option value="">— Seleccionar —</option><option v-for="o in f.options ?? opciones[f.key] ?? []" :key="o.value" :value="o.value">{{ o.label }}</option></select>
            <input v-else v-model="form[f.key]" :type="f.type === 'number' ? 'number' : 'text'" :placeholder="f.placeholder" :class="[...cls(f.key), f.key === 'serial' && 'font-mono']" autocomplete="off" />
          </FormField>
        </template>
      </div>
      <p v-if="marca?.marca" class="mt-2 text-sm text-emerald-700">Marca detectada: <b>{{ marca.marca }}</b></p>
      <div v-if="cupo" :class="['mt-3 flex flex-wrap items-center gap-3 rounded border px-3 py-2 text-sm', cupo.nivel === 'lleno' ? 'border-red-300 bg-red-50 text-red-700' : cupo.advertencia ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50']">Puerto PON: <OcupacionBar :usados="cupo.usados" :capacidad="cupo.capacidad" :nivel="cupo.nivel" :pct="cupo.pct" /><span v-if="cupo.nivel === 'lleno'">lleno, elige otro puerto</span><span v-else-if="cupo.advertencia">{{ cupo.advertencia }}</span></div>
      <div class="mt-4 flex gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="paso = 2">Atrás</button><button class="rounded bg-so-blue px-5 py-2 text-sm text-white" @click="irCaja">Continuar</button></div>
    </Panel>

    <!-- 5. Caja -->
    <Panel v-if="paso === 4" titulo="5 · Caja / splitter del cliente (opcional)">
      <p class="mb-2 text-sm text-slate-600">Indica en qué caja y puerto físico se conectará el cliente. Sirve para saber después qué clientes dependen de cada caja. <b>No es obligatorio</b>: si aún no tienes cajas, pulsa «Omitir» y asígnala después desde la ficha del cliente.</p>
      <NapAsignar v-if="contrato" :contrato-id="contrato.id" :nap-id="contrato.nap_id" :nap-puerto="contrato.nap_puerto" @done="alCaja" />
      <div class="mt-4 flex gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="paso = 3">Atrás</button><button class="rounded bg-so-blue px-5 py-2 text-sm text-white" @click="paso = 5">{{ contrato?.nap_id ? 'Continuar' : 'Omitir este paso' }}</button></div>
    </Panel>

    <!-- 6. Registro y verificación -->
    <Panel v-if="paso === 5 && cfg" titulo="6 · Registro en la OLT y verificación">
      <template v-if="!res">
        <dl class="grid gap-2 text-sm sm:grid-cols-2">
          <div><dt class="text-xs text-slate-500">Cliente / contrato</dt><dd>{{ cliente?.nombre }} · {{ contrato?.numero }}</dd></div>
          <div><dt class="text-xs text-slate-500">OLT</dt><dd>{{ olt?.nombre }} ({{ cfg.label }})</dd></div>
          <div><dt class="text-xs text-slate-500">Serial</dt><dd class="font-mono">{{ form.serial }}</dd></div>
          <div><dt class="text-xs text-slate-500">Puerto</dt><dd>{{ olt?.brand === 'vsol' ? form.port : `${form.frame}/${form.slot}/${form.port}` }}</dd></div>
          <div><dt class="text-xs text-slate-500">VLAN</dt><dd>{{ form.vlan ?? form.vlan_id ?? '—' }}</dd></div>
        </dl>
        <p v-if="!esHuawei" class="mt-2 text-xs text-slate-500">En {{ cfg.label }} el panel no guarda el vínculo contrato↔ONU (solo Huawei lo hace); el cliente queda con su contrato y plan.</p>
        <div class="mt-4 flex gap-2"><button class="rounded border border-slate-300 px-4 py-2 text-sm" @click="paso = 4">Atrás</button><button :disabled="ocupado" class="rounded bg-so-green px-5 py-2 text-sm font-medium text-white disabled:opacity-60" @click="registrar">{{ ocupado ? 'Registrando en la OLT…' : 'Registrar en la OLT' }}</button></div>
      </template>
      <template v-else>
        <ul class="space-y-2 text-sm">
          <li class="flex gap-2"><CheckCircleIcon class="size-5 text-so-green" /> ONT registrada en la OLT (serial <span class="font-mono">{{ res.serial }}</span>)</li>
          <li v-if="esHuawei" class="flex gap-2"><component :is="v.vinculada ? CheckCircleIcon : ExclamationTriangleIcon" :class="['size-5', v.vinculada ? 'text-so-green' : 'text-so-amber']" /> {{ v.vinculada ? 'Vinculada al contrato' : 'Aún sin vincular al contrato' }}</li>
          <li class="flex gap-2"><component :is="v.linea === 'online' ? CheckCircleIcon : ExclamationTriangleIcon" :class="['size-5', v.linea === 'online' ? 'text-so-green' : 'text-so-amber']" />
            <span>{{ v.linea === 'online' ? 'ONT en línea' : 'Esperando que la ONT se conecte (enciéndela y verifica la fibra)…' }}<template v-if="v.rx != null"> · Rx <b :class="rxTono">{{ v.rx.toFixed(1) }} dBm</b></template></span></li>
          <li class="flex gap-2"><component :is="v.tr069 === 'ok' ? CheckCircleIcon : ExclamationTriangleIcon" :class="['size-5', v.tr069 === 'ok' ? 'text-so-green' : 'text-so-amber']" />
            <span v-if="v.tr069 === 'ok'">TR-069 activo: el equipo ya se anunció al ACS. <RouterLink :to="`/tr069/${v.tr069Id}`" class="text-so-blue underline">Administrar</RouterLink></span>
            <span v-else>TR-069 pendiente: la ONT aún no aparece en el ACS (tarda unos minutos tras conectarse). Si no aparece: revisa la ACS URL del perfil de línea, que la ONT alcance el puerto 7547 y pulsa «Sincronizar ACS».</span></li>
        </ul>
        <div class="mt-4 flex flex-wrap gap-2">
          <button :disabled="refrescando" class="flex items-center gap-1 rounded border border-slate-300 px-3 py-2 text-sm" @click="actualizarEstado"><ArrowPathIcon :class="['size-4', refrescando && 'animate-spin']" /> Actualizar estado</button>
          <button :disabled="refrescando" class="rounded border border-slate-300 px-3 py-2 text-sm" @click="sincronizarAcs">Sincronizar ACS</button>
          <RouterLink :to="`/clientes/${cliente?.id}`" class="rounded bg-so-blue px-4 py-2 text-sm text-white">Ver cliente</RouterLink>
          <RouterLink :to="cfg.ontRoute(oltId, res.creada)" class="rounded border border-slate-300 px-3 py-2 text-sm">Administrar ONT</RouterLink>
          <button class="rounded border border-slate-300 px-3 py-2 text-sm" @click="reiniciar">Otro alta</button>
        </div>
        <p v-if="terminado" class="mt-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">Servicio instalado y en línea.<template v-if="v.tr069 !== 'ok'"> TR-069 puede tardar en aparecer.</template></p>
      </template>
    </Panel>
  </div>
</template>
