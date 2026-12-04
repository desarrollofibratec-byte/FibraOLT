// Tipos y utilidades del módulo TR-069 (reflejan las respuestas de /api/tr069-devices)
export type EstadoInform = 'online' | 'sin_inform' | 'offline'
export interface Tr069Item {
  id: string; genieacs_id: string; serial: string; oui: string | null; product_class: string | null; fabricante: string | null
  notes: string | null; ultimo_inform: string | null; estado: EstadoInform | null; ip_wan: string | null; ssid: string | null
  contrato: { id: string; numero: string; clientes: { id: string; nombre_completo: string } | null } | null
}
export interface Tr069Lista { acs_online: boolean; acs_estados?: { id: string | null; nombre: string; online: boolean }[]; sin_sincronizar: number; dispositivos: Tr069Item[] }
export interface Wan { tipo: 'PPPoE' | 'IP'; estado: string | null; ip: string | null; gateway: string | null; dns: string | null; mac: string | null; usuario: string | null }
export interface Radio { id: number; banda: '2.4 GHz' | '5 GHz' | null; ssid: string | null; canal: number | null; cifrado: string | null; habilitado: boolean | null }
export interface Resumen {
  id: string; oui: string | null; productClass: string | null; serial: string | null; fabricante: string | null; modelo: string | null
  firmware: string | null; hardware: string | null; uptime: number | null; ultimoInform: string | null; informInterval: number | null
  modeloDatos: 'TR-098' | 'TR-181' | null; wan: Wan | null; radios: Radio[]
}
export interface Tr069Detalle extends Tr069Item { en_vivo: boolean; aviso?: string; detalle: Resumen | null }
export interface Tarea { aplicada: boolean; pendiente: boolean; taskId: string | null }
export interface Fault { _id: string; code?: string; message?: string; channel?: string; timestamp?: string; retries?: number }

export const ESTADOS: Record<EstadoInform | 'sin_datos', { texto: string; tono: 'verde' | 'amarillo' | 'gris' }> = {
  online: { texto: 'Online', tono: 'verde' },
  sin_inform: { texto: 'Sin inform', tono: 'amarillo' },
  offline: { texto: 'Offline', tono: 'gris' },
  sin_datos: { texto: 'Sin datos', tono: 'gris' },
}

export function haceCuanto(iso: string | null): string {
  if (!iso) return '—'
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 90) return 'hace un momento'
  if (s < 3600) return `hace ${Math.round(s / 60)} min`
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`
  return `hace ${Math.round(s / 86400)} d`
}
export function duracion(seg: number | null): string {
  if (seg == null) return '—'
  const d = Math.floor(seg / 86400), h = Math.floor((seg % 86400) / 3600), m = Math.floor((seg % 3600) / 60)
  return [d && `${d} d`, h && `${h} h`, `${m} min`].filter(Boolean).join(' ')
}
