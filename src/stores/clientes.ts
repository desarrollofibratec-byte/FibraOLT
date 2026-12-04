import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '@/lib/api'
import type { Plan } from './catalogos'

export interface ClienteResumen {
  id: string; nombre_completo: string; documento: string | null; tipo_documento: string | null; telefono: string | null; telefono2: string | null; email: string | null
  direccion: string | null; colonia: string | null; municipio: string | null; estado: string; zona_id: string | null; created_at: string; zonas: { nombre: string } | null
  contratos?: ContratoResumen[]
}
export interface ContratoResumen { id: string; numero: string; estado: string; con_ont: boolean; ont_estado: string | null }
export interface OntLibre { olt_id: string; olt_nombre: string; frame: number; slot: number; port: number; ont_id: number; serial: string | null; descripcion: string | null; run_state: string | null; rx_power_dbm: number | null }
export interface EventoContrato { id: string; tipo: string; detalle: string | null; motivo: string | null; metodo: string | null; created_at: string }
export interface ResultadoCorte { contrato_id: string; numero: string; ok: boolean; mensaje: string }
export interface OntResuelta { olt_id: string; frame: number; slot: number; port: number; ont_id: number; serial: string | null; run_state: string | null; tipo: string | null }
export interface Contrato {
  id: string; numero: string; estado: string; fecha_inicio: string; plan_id: string | null
  planes: Pick<Plan, 'id' | 'nombre' | 'precio_mensual' | 'velocidad_bajada_mbps' | 'velocidad_subida_mbps'> | null
  olt_device_id: string | null; ont: OntResuelta | null; nap_id?: string | null; nap_puerto?: number | null
  ip_servicio: string | null; mikrotik_device_id: string | null; corte_at: string | null; corte_motivo: string | null; corte_metodo: string | null
}
export interface ClienteDetalle extends Omit<ClienteResumen, "contratos"> {
  lat: number | null; lng: number | null; contratos: Contrato[]
  pais: string; calle: string | null; num_ext: string | null; num_int: string | null; estado_region: string | null; codigo_postal: string | null
  requiere_factura: boolean; razon_social: string | null; regimen_fiscal: string | null; uso_cfdi: string | null; cp_fiscal: string | null; email_facturacion: string | null
  referencias: string | null; fecha_instalacion: string | null; dia_pago: number | null; notas: string | null
}
export interface Filtros { q?: string; estado?: string; zona_id?: string }

const json = (body: unknown, method = 'POST'): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const useClientesStore = defineStore('clientes', () => {
  const lista = ref<ClienteResumen[]>([])
  const actual = ref<ClienteDetalle | null>(null)
  const loading = ref(false)

  async function fetchLista(f: Filtros = {}) {
    loading.value = true
    try {
      const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString()
      lista.value = await api<ClienteResumen[]>(`/clientes${qs ? `?${qs}` : ''}`)
    } finally { loading.value = false }
  }
  async function fetchDetalle(id: string) {
    loading.value = true
    try { actual.value = await api<ClienteDetalle>(`/clientes/${id}`) } finally { loading.value = false }
  }
  const crear = (datos: Record<string, unknown>) => api<ClienteResumen>('/clientes', json(datos))
  const actualizar = (id: string, datos: Record<string, unknown>) => api<ClienteResumen>(`/clientes/${id}`, json(datos, 'PATCH'))
  const cambiarEstado = (id: string, estado: string) => actualizar(id, { estado })

  const crearContrato = (cliente_id: string, plan_id: string | null) => api('/contratos', json({ cliente_id, plan_id }))
  const actualizarContrato = (id: string, datos: Record<string, unknown>) => api(`/contratos/${id}`, json(datos, 'PATCH'))
  const eliminarContrato = (id: string) => api(`/contratos/${id}`, { method: 'DELETE' })

  const ontsLibres = (q = '') => api<OntLibre[]>(`/contratos/onts-disponibles?q=${encodeURIComponent(q)}`)
  const vincularOnt = (contratoId: string, o: OntLibre) => api(`/contratos/${contratoId}/ont`, json({ olt_id: o.olt_id, frame: o.frame, slot: o.slot, port: o.port, ont_id: o.ont_id }))
  const desvincularOnt = (contratoId: string) => api(`/contratos/${contratoId}/ont`, { method: 'DELETE' })
  const guardarServicio = (contratoId: string, ip_servicio: string, mikrotik_device_id: string) => api(`/contratos/${contratoId}/servicio`, json({ ip_servicio, mikrotik_device_id }, 'PATCH'))
  const cortar = (contratoId: string, motivo: string, metodos?: string[]) => api<ResultadoCorte>(`/contratos/${contratoId}/cortar`, json({ motivo, metodos }))
  const reconectar = (contratoId: string) => api<ResultadoCorte>(`/contratos/${contratoId}/reconectar`, json({}))
  const accionMasiva = (accion: 'cortar' | 'reconectar', contrato_ids: string[], motivo: string) =>
    api<{ ok: number; fallidos: number; resultados: ResultadoCorte[] }>('/contratos/accion-masiva', json({ accion, contrato_ids, motivo }))
  const eventos = (contratoId: string) => api<EventoContrato[]>(`/contratos/${contratoId}/eventos`)
  const opcionesCorte = () => api<{ motivos: string[]; routers: { id: string; nombre: string; host: string }[] }>('/contratos/opciones-corte')

  return { ontsLibres, vincularOnt, desvincularOnt, guardarServicio, cortar, reconectar, accionMasiva, eventos, opcionesCorte, lista, actual, loading, fetchLista, fetchDetalle, crear, actualizar, cambiarEstado, crearContrato, actualizarContrato, eliminarContrato }
})
