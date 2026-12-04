<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { ArrowLeftIcon } from '@heroicons/vue/24/outline'
import Panel from '@/components/ui/Panel.vue'
import FormField from '@/components/ui/FormField.vue'
import { api } from '@/lib/api'
import { useCatalogosStore } from '@/stores/catalogos'
import { useClientesStore, type ClienteDetalle } from '@/stores/clientes'

const route = useRoute()
const router = useRouter()
const catalogos = useCatalogosStore()
const store = useClientesStore()

const id = computed(() => route.params.id as string | undefined)
const editando = computed(() => !!id.value)
const PAIS = 'MX'

interface Opcion { id?: string; nombre: string }
const documentos = ref<Opcion[]>([])
const estados = ref<Opcion[]>([])
const fiscal = ref<{ regimenes: Opcion[]; usos: Opcion[] }>({ regimenes: [], usos: [] })

const VACIO = {
  nombre_completo: '', telefono: '', telefono2: '', email: '',
  tipo_documento: 'RFC', documento: '',
  calle: '', num_ext: '', num_int: '', colonia: '', codigo_postal: '', municipio: '', estado_region: '', referencias: '',
  lat: '' as string | number, lng: '' as string | number,
  zona_id: '', estado: 'activo', fecha_instalacion: '', dia_pago: '' as string | number, notas: '',
  requiere_factura: false, razon_social: '', regimen_fiscal: '', uso_cfdi: 'G03', cp_fiscal: '', email_facturacion: '',
}
type Form = typeof VACIO
const form = reactive<Form>({ ...VACIO })
const errores = reactive<Partial<Record<keyof Form, string>>>({})
const cargando = ref(true)
const guardando = ref(false)
const errorGeneral = ref('')

onMounted(async () => {
  try {
    const [docs, edos, fis] = await Promise.all([
      api<Opcion[]>(`/clientes/catalogo/documentos?pais=${PAIS}`), api<Opcion[]>(`/clientes/catalogo/estados?pais=${PAIS}`),
      api<typeof fiscal.value>('/facturacion/catalogos'), catalogos.ensureLoaded(),
    ])
    documentos.value = docs; estados.value = edos; fiscal.value = fis
    if (id.value) {
      const c = await api<ClienteDetalle>(`/clientes/${id.value}`)
      for (const k of Object.keys(VACIO) as (keyof Form)[]) {
        const v = (c as unknown as Record<string, unknown>)[k]
        if (v !== null && v !== undefined) (form as Record<string, unknown>)[k] = v
      }
    }
  } catch (e) { errorGeneral.value = (e as Error).message } finally { cargando.value = false }
})

/** Asocia el mensaje del servidor con el campo que lo causó, para resaltarlo. */
function asignarError(msg: string) {
  const mapa: [RegExp, (keyof Form)[]][] = [
    [/^Nombre/i, ['nombre_completo']], [/^Teléfono/i, ['telefono']], [/^WhatsApp/i, ['telefono2']],
    [/^Correo de facturación/i, ['email_facturacion']], [/^Correo/i, ['email']],
    [/^(RFC|CURP|INE)\b|documento|necesita un RFC/i, ['documento']],
    [/^Código postal/i, ['codigo_postal']], [/^Estado inválido/i, ['estado_region']],
    [/^Fecha/i, ['fecha_instalacion']], [/^Día de pago/i, ['dia_pago']], [/^Latitud/i, ['lat']], [/^Longitud/i, ['lng']],
    [/^Régimen/i, ['regimen_fiscal']], [/^Uso de CFDI/i, ['uso_cfdi']],
  ]
  const faltan = /^Faltan datos fiscales: (.+)$/.exec(msg)
  if (faltan) {
    for (const k of faltan[1]!.split(', ')) errores[k as keyof Form] = 'Obligatorio para facturar'
    return
  }
  const hit = mapa.find(([re]) => re.test(msg))
  if (hit) for (const k of hit[1]) errores[k] = msg
  else errorGeneral.value = msg
}

function payload(): Record<string, unknown> {
  const out: Record<string, unknown> = { pais: PAIS }
  for (const k of Object.keys(VACIO) as (keyof Form)[]) {
    if (!form.requiere_factura && ['razon_social', 'regimen_fiscal', 'uso_cfdi', 'cp_fiscal', 'email_facturacion'].includes(k)) continue
    const v = form[k]
    // Al editar se envía '' para poder borrar un dato; al crear se omiten los vacíos
    if (v === '' && !editando.value) continue
    out[k] = v
  }
  return out
}

async function guardar() {
  for (const k of Object.keys(errores)) delete errores[k as keyof Form]
  errorGeneral.value = ''
  if (!form.nombre_completo.trim()) { errores.nombre_completo = 'El nombre es obligatorio'; document.getElementById('f-nombre')?.focus(); return }
  guardando.value = true
  try {
    const r = editando.value ? await store.actualizar(id.value!, payload()) : await store.crear(payload())
    await router.push(`/clientes/${r.id}`)
  } catch (e) {
    asignarError((e as Error).message)
    await Promise.resolve()
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  } finally { guardando.value = false }
}

const base = 'mt-1 w-full rounded border bg-white px-3 py-2 text-sm font-normal text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2'
const cls = (k: keyof Form) => [base, errores[k] ? 'border-so-red focus:border-so-red focus:ring-so-red/20' : 'border-slate-300 focus:border-so-blue focus:ring-so-blue/20']
const diasPago = Array.from({ length: 31 }, (_, i) => i + 1)
const paso = 'inline-flex size-6 items-center justify-center rounded-full bg-so-blue text-xs font-semibold text-white'
</script>

<template>
  <div class="space-y-4 pb-2">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 class="text-2xl font-light text-slate-800">{{ editando ? 'Editar cliente' : 'Nuevo cliente' }}</h1>
        <p class="mt-0.5 text-xs text-slate-500">Inicio / <RouterLink to="/clientes" class="text-so-blue">Clientes</RouterLink> / {{ editando ? 'Editar' : 'Nuevo' }}</p>
      </div>
      <RouterLink :to="editando ? `/clientes/${id}` : '/clientes'" class="flex items-center gap-1 rounded border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50">
        <ArrowLeftIcon class="size-4" /> Volver
      </RouterLink>
    </header>

    <p v-if="errorGeneral" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">{{ errorGeneral }}</p>
    <p v-if="cargando" class="text-slate-500">Cargando…</p>

    <form v-else id="form-cliente" class="space-y-4" novalidate @submit.prevent="guardar">
      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">1</span> Datos personales y contacto</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField label="Nombre completo" required :error="errores.nombre_completo" :span="3">
            <input id="f-nombre" v-model="form.nombre_completo" :class="cls('nombre_completo')" :aria-invalid="!!errores.nombre_completo" autocomplete="off" />
          </FormField>
          <FormField label="Teléfono" :error="errores.telefono" help="10 dígitos">
            <input v-model="form.telefono" :class="cls('telefono')" :aria-invalid="!!errores.telefono" inputmode="tel" placeholder="33 1234 5678" />
          </FormField>
          <FormField label="WhatsApp / alterno" :error="errores.telefono2" help="10 dígitos">
            <input v-model="form.telefono2" :class="cls('telefono2')" :aria-invalid="!!errores.telefono2" inputmode="tel" placeholder="33 1234 5678" />
          </FormField>
          <FormField label="Correo electrónico" :error="errores.email">
            <input v-model="form.email" type="email" :class="cls('email')" :aria-invalid="!!errores.email" placeholder="cliente@correo.com" />
          </FormField>
          <FormField label="Tipo de documento" :error="errores.tipo_documento">
            <select v-model="form.tipo_documento" :class="cls('tipo_documento')">
              <option v-for="d in documentos" :key="d.id" :value="d.id">{{ d.nombre }}</option>
            </select>
          </FormField>
          <FormField label="Número de documento" :error="errores.documento" :span="2" help="RFC de 12 o 13 caracteres · CURP de 18 · INE: clave de elector">
            <input v-model="form.documento" :class="cls('documento')" :aria-invalid="!!errores.documento" autocomplete="off" placeholder="XAXX010101000" />
          </FormField>
        </div>
      </Panel>

      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">2</span> Domicilio de instalación</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField label="Calle" :span="2"><input v-model="form.calle" :class="cls('calle')" /></FormField>
          <div class="grid grid-cols-2 gap-4">
            <FormField label="Núm. ext."><input v-model="form.num_ext" :class="cls('num_ext')" /></FormField>
            <FormField label="Núm. int."><input v-model="form.num_int" :class="cls('num_int')" /></FormField>
          </div>
          <FormField label="Colonia"><input v-model="form.colonia" :class="cls('colonia')" /></FormField>
          <FormField label="Código postal" :error="errores.codigo_postal">
            <input v-model="form.codigo_postal" :class="cls('codigo_postal')" :aria-invalid="!!errores.codigo_postal" inputmode="numeric" maxlength="5" placeholder="44100" />
          </FormField>
          <FormField label="Municipio / alcaldía"><input v-model="form.municipio" :class="cls('municipio')" /></FormField>
          <FormField label="Estado" :error="errores.estado_region">
            <select v-model="form.estado_region" :class="cls('estado_region')" :aria-invalid="!!errores.estado_region">
              <option value="">— Seleccionar —</option>
              <option v-for="e in estados" :key="e.nombre" :value="e.nombre">{{ e.nombre }}</option>
            </select>
          </FormField>
          <FormField label="Referencias" :span="2" help="Entre calles, color de fachada, punto de referencia">
            <input v-model="form.referencias" :class="cls('referencias')" />
          </FormField>
        </div>
      </Panel>

      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">3</span> Servicio y ubicación</h2>
        <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField label="Zona">
            <select v-model="form.zona_id" :class="cls('zona_id')">
              <option value="">— Sin zona —</option>
              <option v-for="z in catalogos.zonas" :key="z.id" :value="z.id">{{ z.nombre }}</option>
            </select>
          </FormField>
          <FormField label="Estado del cliente" required>
            <select v-model="form.estado" :class="cls('estado')">
              <option value="activo">Activo</option><option value="suspendido">Suspendido</option>
              <option value="cortado">Cortado</option><option value="retirado">Retirado</option>
            </select>
          </FormField>
          <FormField label="Día de pago" :error="errores.dia_pago">
            <select v-model="form.dia_pago" :class="cls('dia_pago')">
              <option value="">— Sin definir —</option>
              <option v-for="d in diasPago" :key="d" :value="d">{{ d }}</option>
            </select>
          </FormField>
          <FormField label="Fecha de instalación" :error="errores.fecha_instalacion">
            <input v-model="form.fecha_instalacion" type="date" :class="cls('fecha_instalacion')" :aria-invalid="!!errores.fecha_instalacion" />
          </FormField>
          <FormField label="Latitud" :error="errores.lat">
            <input v-model="form.lat" type="number" step="any" :class="cls('lat')" :aria-invalid="!!errores.lat" placeholder="20.6597" />
          </FormField>
          <FormField label="Longitud" :error="errores.lng">
            <input v-model="form.lng" type="number" step="any" :class="cls('lng')" :aria-invalid="!!errores.lng" placeholder="-103.3496" />
          </FormField>
          <FormField label="Notas internas" :span="3"><textarea v-model="form.notas" rows="2" :class="cls('notas')" /></FormField>
        </div>
        <p class="mt-3 text-xs text-slate-500">La ONU, la IP de servicio y el router se asignan desde la ficha del cliente, en su contrato.</p>
      </Panel>

      <Panel>
        <h2 class="mb-3 flex items-center gap-2 text-base font-semibold text-slate-700"><span :class="paso">4</span> Facturación (CFDI)</h2>
        <label class="flex items-center gap-2 text-sm text-slate-700"><input v-model="form.requiere_factura" type="checkbox" class="size-4 rounded" /> El cliente requiere factura</label>
        <div v-if="form.requiere_factura" class="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <FormField label="Razón social" required :error="errores.razon_social" :span="2" help="Tal como aparece en su constancia de situación fiscal. Requiere un RFC en el paso 1.">
            <input v-model="form.razon_social" :class="cls('razon_social')" :aria-invalid="!!errores.razon_social" />
          </FormField>
          <FormField label="CP fiscal" required :error="errores.cp_fiscal">
            <input v-model="form.cp_fiscal" :class="cls('cp_fiscal')" :aria-invalid="!!errores.cp_fiscal" inputmode="numeric" maxlength="5" />
          </FormField>
          <FormField label="Régimen fiscal" required :error="errores.regimen_fiscal" :span="2">
            <select v-model="form.regimen_fiscal" :class="cls('regimen_fiscal')" :aria-invalid="!!errores.regimen_fiscal">
              <option value="">— Seleccionar —</option>
              <option v-for="r in fiscal.regimenes" :key="r.id" :value="r.id">{{ r.nombre }}</option>
            </select>
          </FormField>
          <FormField label="Uso de CFDI" required :error="errores.uso_cfdi">
            <select v-model="form.uso_cfdi" :class="cls('uso_cfdi')" :aria-invalid="!!errores.uso_cfdi">
              <option v-for="u in fiscal.usos" :key="u.id" :value="u.id">{{ u.nombre }}</option>
            </select>
          </FormField>
          <FormField label="Correo para enviar la factura" :error="errores.email_facturacion" :span="2">
            <input v-model="form.email_facturacion" type="email" :class="cls('email_facturacion')" :aria-invalid="!!errores.email_facturacion" />
          </FormField>
        </div>
      </Panel>
    </form>

    <div v-if="!cargando" class="sticky bottom-0 -mx-4 flex items-center justify-between gap-3 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.05)] backdrop-blur sm:mx-0 sm:rounded sm:border">
      <p class="text-xs text-slate-500"><span class="text-so-red">*</span> Campo obligatorio</p>
      <div class="flex gap-2">
        <RouterLink :to="editando ? `/clientes/${id}` : '/clientes'" class="rounded border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">Cancelar</RouterLink>
        <button type="submit" form="form-cliente" :disabled="guardando" class="rounded bg-so-blue px-5 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-60">
          {{ guardando ? 'Guardando…' : editando ? 'Guardar cambios' : 'Guardar cliente' }}
        </button>
      </div>
    </div>
  </div>
</template>
