// Tipos compartidos del módulo de infraestructura (espejo de las respuestas del backend).
export type Nivel = 'ok' | 'alto' | 'critico' | 'lleno' | 'sin_dato'
export interface Ocupacion { usados: number; capacidad: number | null; libres: number | null; pct: number | null; nivel: Nivel; en_linea?: number; clientes?: number; hijos?: number }
export interface Nodo {
  id: string; tipo: 'sitio' | 'olt' | 'pon' | 'elemento' | 'sin_ubicar'; nombre: string; subtipo?: string; estado?: string | null
  ocupacion?: Ocupacion; meta?: Record<string, unknown>; hijos: Nodo[]
}
export interface Arbol {
  arbol: Nodo[]
  resumen: Record<string, number>
  criticos: { tipo: string; id: string; nombre: string; padre: string | null; ocupacion: Ocupacion }[]
}
export interface FilaImpacto {
  contrato_id: string | null; numero: string | null; cliente_id: string | null; cliente: string | null; telefono: string | null; estado_contrato: string | null
  serial: string | null; estado_onu: string | null; rx: number | null; olt: string | null; posicion: string | null; nap: string | null; nap_puerto: number | null
}
export interface Impacto {
  titulo: string; tipo: string
  resumen: { clientes: number; onus_sin_contrato: number; onus_en_linea: number; onus_fuera_de_linea: number; contratos_activos: number }
  clientes: FilaImpacto[]; onus_sin_contrato: FilaImpacto[]
}
export interface MapaPuertos extends Omit<Ocupacion, 'clientes' | 'hijos'> {
  clientes: number; hijos: { id: string; nombre: string; tipo: string }[]
  puertos: { puerto: number; contrato: { id: string; numero: string; estado: string; cliente: { id: string; nombre_completo: string } | null } | null }[]
  siguiente_libre: number | null
}
export interface ElementoUso extends Ocupacion { id: string; nombre: string; tipo: string; activo: boolean; parent_id: string | null; padre: string | null; sitio_id: string | null; lat: number; lng: number }
export const TIPOS_ELEMENTO: Record<string, { label: string; color: string; letra: string }> = {
  caja_nap: { label: 'Caja NAP / CTO', color: '#2563eb', letra: 'N' }, splitter: { label: 'Splitter', color: '#7c3aed', letra: 'S' },
  manga: { label: 'Manga de empalme', color: '#0891b2', letra: 'M' }, armario: { label: 'Armario', color: '#b45309', letra: 'A' },
  poste: { label: 'Poste', color: '#475569', letra: 'P' }, camara: { label: 'Cámara', color: '#be185d', letra: 'C' }, otro: { label: 'Otro', color: '#64748b', letra: '·' },
}
