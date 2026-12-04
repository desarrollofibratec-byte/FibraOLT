<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Panel from '@/components/ui/Panel.vue'
import Badge from '@/components/ui/Badge.vue'
import InfraTabs from '@/components/infra/InfraTabs.vue'
import OcupacionBar from '@/components/infra/OcupacionBar.vue'
import { api } from '@/lib/api'
import type { Nivel } from '@/lib/infra-tipos'

interface Tarjeta { slot: number; tarjeta: string; estado: string; cpu: number | null; mem: number | null; temp: number | null }
interface Olt { id: string; nombre: string; brand: string; host: string; last_test_ok: boolean | null; sitio_id: string | null; rack: string | null; salud_boards: Tarjeta[] | null }
interface Puerto { olt_id: string; frame: number; slot: number; port: number; capacidad: number; usados: number; libres: number; pct: number | null; nivel: Nivel; en_linea: number; fuera_de_linea: number; oper_state: string | null; modulo: string | null; tx_power_dbm: number | null; temperatura_c: number | null; vlan: number | null; perfil: string | null; notas: string | null; elementos: { id: string; nombre: string }[] }
const olts = ref<Olt[]>([]); const sitios = ref<{ id: string; nombre: string }[]>([]); const puertos = ref<Puerto[]>([])
const sel = ref(''); const error = ref(''); const cargando = ref(true)
const edit = ref<Puerto | null>(null); const form = ref({ capacidad: 128, vlan: '' as number | '', perfil: '', notas: '' }); const guardando = ref(false)

async function cargar() {
  try {
    [olts.value, sitios.value] = await Promise.all([api<Olt[]>('/infra/olts'), api<{ id: string; nombre: string }[]>('/infra/sitios')])
    if (!sel.value && olts.value[0]) sel.value = olts.value[0].id
    await puertosDe()
  } catch (e) { error.value = (e as Error).message } finally { cargando.value = false }
}
async function puertosDe() { puertos.value = sel.value ? await api<Puerto[]>(`/infra/puertos-pon?olt_id=${sel.value}`) : [] }
const olt = computed(() => olts.value.find((o) => o.id === sel.value) ?? null)
const resumen = computed(() => ({ usados: puertos.value.reduce((a, p) => a + p.usados, 0), cap: puertos.value.reduce((a, p) => a + p.capacidad, 0), criticos: puertos.value.filter((p) => ['alto', 'critico', 'lleno'].includes(p.nivel)).length }))
async function elegir() { try { await puertosDe(); error.value = '' } catch (e) { error.value = (e as Error).message } }
async function guardarSitio(campo: 'sitio_id' | 'rack', valor: string) {
  try { await api(`/infra/olts/${sel.value}/sitio`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [campo]: valor || null }) }); error.value = ''; await cargar() } catch (e) { error.value = (e as Error).message }
}
function editar(p: Puerto) { edit.value = p; form.value = { capacidad: p.capacidad, vlan: p.vlan ?? '', perfil: p.perfil ?? '', notas: p.notas ?? '' } }
async function guardar() {
  const p = edit.value; if (!p) return
  guardando.value = true
  try {
    await api('/infra/puertos-pon', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ olt_id: p.olt_id, frame: p.frame, slot: p.slot, port: p.port, capacidad: form.value.capacidad, vlan: form.value.vlan === '' ? null : form.value.vlan, perfil: form.value.perfil || null, notas: form.value.notas || null }) })
    edit.value = null; error.value = ''; await puertosDe()
  } catch (e) { error.value = (e as Error).message } finally { guardando.value = false }
}
const celda = (n: number | null, s: string) => (n == null ? '—' : `${n}${s}`)
// Tarjetas agrupadas con los puertos PON de ese slot
const porSlot = computed(() => {
  const m = new Map<number, Puerto[]>()
  for (const p of puertos.value) m.set(p.slot, [...(m.get(p.slot) ?? []), p])
  return m
})
onMounted(cargar)
const inp = 'mt-1 w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm focus:border-so-blue focus:outline-none focus:ring-2 focus:ring-so-blue/20'
</script>

<template>
  <div class="space-y-4">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-2xl font-light text-slate-800">Infraestructura <small class="text-base text-slate-500">OLTs y puertos PON</small></h1>
      <select v-model="sel" class="rounded border border-slate-300 bg-white px-3 py-2 text-sm" @change="elegir"><option v-for="o in olts" :key="o.id" :value="o.id">{{ o.nombre }} ({{ o.brand }})</option></select>
    </header>
    <InfraTabs />
    <p v-if="error" class="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">{{ error }}</p>
    <p v-if="!cargando && !olts.length" class="py-10 text-center text-sm text-slate-500">Aún no hay OLT registradas.</p>

    <template v-if="olt">
      <section class="grid gap-3 rounded border-t-2 border-so-blue bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
        <div><p class="text-xs text-slate-500">Equipo</p><p class="font-medium">{{ olt.nombre }}</p><small class="text-slate-500">{{ olt.host }}</small></div>
        <div><p class="text-xs text-slate-500">Conexión</p><Badge :tono="olt.last_test_ok ? 'verde' : olt.last_test_ok === false ? 'rojo' : 'gris'">{{ olt.last_test_ok ? 'OK' : olt.last_test_ok === false ? 'Sin respuesta' : 'Sin probar' }}</Badge></div>
        <label class="text-xs text-slate-500">Sitio / PoP<select :value="olt.sitio_id ?? ''" :class="inp" @change="guardarSitio('sitio_id', ($event.target as HTMLSelectElement).value)"><option value="">— Sin asignar —</option><option v-for="s in sitios" :key="s.id" :value="s.id">{{ s.nombre }}</option></select></label>
        <label class="text-xs text-slate-500">Rack / chasis<input :value="olt.rack ?? ''" :class="inp" placeholder="Rack 1 · U12" @change="guardarSitio('rack', ($event.target as HTMLInputElement).value)" /></label>
        <div><p class="text-xs text-slate-500">Capacidad total PON</p><OcupacionBar :usados="resumen.usados" :capacidad="resumen.cap || null" :nivel="resumen.cap && resumen.usados / resumen.cap >= 0.9 ? 'critico' : resumen.cap && resumen.usados / resumen.cap >= 0.7 ? 'alto' : 'ok'" /><small v-if="resumen.criticos" class="text-so-amber">{{ resumen.criticos }} puerto(s) en alerta</small></div>
      </section>

      <Panel titulo="Tarjetas (slots)">
        <p v-if="!olt.salud_boards?.length" class="text-sm text-slate-500">Sin datos de tarjetas todavía (se llenan con la revisión de salud de la OLT).</p>
        <div v-else class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-1.5">Slot</th><th>Tarjeta</th><th>Estado</th><th>CPU</th><th>Mem</th><th>Temp</th><th>Puertos PON</th></tr></thead><tbody>
          <tr v-for="t in olt.salud_boards" :key="t.slot" class="border-b border-slate-100"><td class="py-1.5">{{ t.slot }}</td><td>{{ t.tarjeta }}</td><td><Badge :valor="t.estado" /></td><td>{{ celda(t.cpu, ' %') }}</td><td>{{ celda(t.mem, ' %') }}</td><td>{{ celda(t.temp, ' °C') }}</td><td>{{ porSlot.get(t.slot)?.length ?? 0 }}</td></tr>
        </tbody></table></div>
      </Panel>

      <Panel titulo="Puertos PON">
        <div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="border-b text-left text-xs uppercase text-slate-500"><th class="py-1.5 pr-3">Puerto</th><th class="pr-3">Ocupación</th><th class="pr-3">En línea</th><th class="pr-3">Fuera</th><th class="pr-3">Óptica</th><th class="pr-3">VLAN / perfil</th><th class="pr-3">Conectado a</th><th /></tr></thead><tbody>
          <tr v-for="p in puertos" :key="`${p.frame}/${p.slot}/${p.port}`" class="border-b border-slate-100 align-top">
            <td class="py-1.5 pr-3 font-mono">{{ p.frame }}/{{ p.slot }}/{{ p.port }}<Badge v-if="p.oper_state" class="ml-2" :valor="p.oper_state" /></td>
            <td class="pr-3"><OcupacionBar :usados="p.usados" :capacidad="p.capacidad" :nivel="p.nivel" :pct="p.pct" /></td>
            <td class="pr-3 text-so-green">{{ p.en_linea }}</td><td :class="['pr-3', p.fuera_de_linea && 'text-so-red']">{{ p.fuera_de_linea }}</td>
            <td class="pr-3 text-xs text-slate-600">{{ p.modulo ?? '—' }}<span v-if="p.tx_power_dbm != null"> · Tx {{ p.tx_power_dbm }} dBm</span><span v-if="p.temperatura_c != null"> · {{ p.temperatura_c }} °C</span></td>
            <td class="pr-3 text-xs">{{ p.vlan ?? '—' }}<span v-if="p.perfil"> · {{ p.perfil }}</span></td>
            <td class="pr-3 text-xs"><RouterLink v-for="e in p.elementos" :key="e.id" :to="`/infraestructura/elementos/${e.id}/editar`" class="mr-2 text-so-blue hover:underline">{{ e.nombre }}</RouterLink><span v-if="!p.elementos.length" class="text-slate-400">—</span></td>
            <td><button class="rounded border border-slate-300 px-2 py-1 text-xs hover:bg-slate-50" @click="editar(p)">Editar</button></td>
          </tr>
          <tr v-if="!puertos.length"><td colspan="8" class="py-6 text-center text-slate-500">Sin puertos conocidos. Sincroniza la OLT desde su página para detectarlos.</td></tr>
        </tbody></table></div>
      </Panel>
    </template>

    <div v-if="edit" class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" @click.self="edit = null">
      <form class="w-full max-w-md space-y-3 rounded bg-white p-5 shadow-xl" @submit.prevent="guardar">
        <h3 class="text-lg font-semibold">Puerto {{ edit.frame }}/{{ edit.slot }}/{{ edit.port }}</h3>
        <p class="text-xs text-slate-500">Actualmente {{ edit.usados }} ONU(s). La capacidad no puede ser menor.</p>
        <label class="block text-sm">Capacidad de ONUs<input v-model.number="form.capacidad" type="number" min="1" max="1024" :class="inp" /></label>
        <label class="block text-sm">VLAN<input v-model.number="form.vlan" type="number" min="1" max="4094" :class="inp" /></label>
        <label class="block text-sm">Perfil de servicio<input v-model="form.perfil" :class="inp" /></label>
        <label class="block text-sm">Notas<textarea v-model="form.notas" rows="2" :class="inp" /></label>
        <div class="flex justify-end gap-2"><button type="button" class="rounded border border-slate-300 px-4 py-2 text-sm" @click="edit = null">Cancelar</button><button :disabled="guardando" class="rounded bg-so-blue px-4 py-2 text-sm text-white disabled:opacity-60">{{ guardando ? 'Guardando…' : 'Guardar' }}</button></div>
      </form>
    </div>
  </div>
</template>
