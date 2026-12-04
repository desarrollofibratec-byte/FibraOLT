// Configuración declarativa por marca de OLT: rutas de API, pestañas, formularios y columnas.
// Un solo OltDetail / OntsTab / OntAdmin genérico se adapta a Huawei, V-SOL y ZTE con esto.
import type { Column, Field } from '@/components/ui/types'

export type Brand = 'huawei' | 'vsol' | 'zte'

export interface CatalogTabDef {
  kind: 'catalog'; id: string; label: string; base: string; columns: Column[]; fields: Field[]; nota?: string; syncUrl?: string
}
export interface ReadTabDef { kind: 'read'; id: string; label: string; url: string; columns: Column[]; param?: { label: string; default: number } }
export interface OntsTabDef { kind: 'onts'; id: string; label: string }
export interface BackupsTabDef { kind: 'backups'; id: string; label: string }
export type TabDef = CatalogTabDef | ReadTabDef | OntsTabDef | BackupsTabDef

export interface BrandConfig {
  brand: Brand
  label: string
  /** prefijo de rutas del navegador */
  route: string
  tabs: TabDef[]
  syncOntsUrl: (oltId: string) => string
  registerFields: Field[]
  /** URL base de una ONT concreta (detalle y acciones) */
  ontUrl: (oltId: string, r: Record<string, unknown>) => string
  /** ruta del navegador hacia la administración de una ONT */
  ontRoute: (oltId: string, r: Record<string, unknown>) => string
  /** Huawei reporta 2 orígenes de potencia; V-SOL/ZTE una sola medición */
  potenciaDoble: boolean
  muestraSalud: boolean
}


export const BRANDS: Record<Brand, BrandConfig> = {
  huawei: {
    brand: 'huawei', label: 'Huawei MA5800', route: '/olt', potenciaDoble: true, muestraSalud: true,
    syncOntsUrl: (id) => `/olt/${id}/onts/sync`,
    ontUrl: (id, r) => `/olt/${id}/onts/${r.frame}/${r.slot}/${r.port}/${r.ont_id}`,
    ontRoute: (id, r) => `/olt/${id}/ont/${r.frame}/${r.slot}/${r.port}/${r.ont_id}`,
    registerFields: [
      { key: 'frame', label: 'Frame', type: 'number', default: 0, required: true },
      { key: 'slot', label: 'Slot (tarjeta)', type: 'number', required: true },
      { key: 'port', label: 'Puerto PON', type: 'number', required: true },
      { key: 'serial', label: 'Serial GPON', required: true, placeholder: 'HWTC08ACFF7A', help: '4 letras del fabricante + 8 hex. El ONT-ID libre se calcula solo.' },
      { key: 'descripcion', label: 'Descripción', placeholder: 'Nombre del cliente' },
      { key: 'speed_profile_id', label: 'Plan (speed profile)', type: 'select', optionsUrl: '/olt-speed-profiles/{oltId}', optionLabel: (r) => `${r.nombre} (#${r.profile_id})`, help: 'Define el line-profile. O indica uno manual abajo.' },
      { key: 'line_profile_id', label: 'Line profile (manual)', type: 'number', showIf: (f) => !f.speed_profile_id },
      { key: 'srv_profile_id', label: 'Srv profile', type: 'number', help: 'Si se deja vacío usa el mismo ID del line-profile (07 §1.1).' },
      { key: 'vlan', label: 'VLAN de servicio', type: 'number', required: true },
    ],
    tabs: [
      { kind: 'onts', id: 'onts', label: 'ONTs' },
      { kind: 'read', id: 'boards', label: 'Tarjetas', url: '/olt-network/{oltId}/boards', columns: [{ key: 'slot', label: 'Slot' }, { key: 'tipo', label: 'Tipo' }, { key: 'estado', label: 'Estado', badge: true }] },
      { kind: 'read', id: 'ports', label: 'Puertos PON', url: '/olt-network/{oltId}/ports/{param}', param: { label: 'Slot de la tarjeta', default: 1 }, columns: [{ key: 'puerto', label: 'F/S/P' }, { key: 'modulo', label: 'Módulo óptico', badge: true }, { key: 'estado', label: 'Puerto (offline = sin ONTs en línea)', badge: true }, { key: 'tx', label: 'TX (dBm)' }, { key: 'temp', label: 'Temp (°C)' }] },
      { kind: 'read', id: 'uplinks', label: 'Uplinks', url: '/olt-network/{oltId}/uplinks', columns: [{ key: 'interfaz', label: 'Interfaz' }, { key: 'phy', label: 'PHY', badge: true }, { key: 'protocolo', label: 'Protocolo', badge: true }, { key: 'inUti', label: 'In' }, { key: 'outUti', label: 'Out' }] },
      { kind: 'catalog', id: 'vlans', label: 'VLANs', base: '/olt-vlans', columns: [{ key: 'vlan_id', label: 'VLAN' }, { key: 'tipo', label: 'Tipo' }, { key: 'nombre', label: 'Nombre' }], fields: [
        { key: 'vlan_id', label: 'VLAN ID (1-4094)', type: 'number', required: true },
        { key: 'tipo', label: 'Tipo', type: 'select', default: 'smart', required: true, options: [{ value: 'smart', label: 'smart (N:1)' }, { value: 'standard', label: 'standard (802.1Q)' }, { value: 'mux', label: 'mux (1:1)' }] },
        { key: 'nombre', label: 'Nombre' }] },
      { kind: 'catalog', id: 'line', label: 'Perfiles de línea', base: '/olt-line-profiles', columns: [{ key: 'profile_id', label: 'ID' }, { key: 'nombre', label: 'Nombre' }, { key: 'dba_profile_id', label: 'DBA' }], nota: 'Ejecuta la estructura verificada de 07 §1.3 (TCONT 0-3, GEM 1-3). Se crea y borra en la OLT real.', fields: [
        { key: 'profile_id', label: 'Profile ID', type: 'number', required: true },
        { key: 'nombre', label: 'Nombre', required: true },
        { key: 'dba_profile_id', label: 'DBA profile ID (datos)', type: 'number', required: true, help: 'Debe existir en la OLT (display dba-profile all).' },
        { key: 'acs_url', label: 'ACS URL (TR-069, referencia)', placeholder: 'http://IP:7547' },
        { key: 'acs_username', label: 'ACS usuario' }, { key: 'acs_password', label: 'ACS contraseña', type: 'password' }] },
      { kind: 'catalog', id: 'speed', label: 'Speed profiles', base: '/olt-speed-profiles', columns: [{ key: 'profile_id', label: 'ID' }, { key: 'nombre', label: 'Plan' }, { key: 'downstream_kbps', label: 'Down (kbps)' }, { key: 'upstream_kbps', label: 'Up (kbps)' }, { key: 'prioridad', label: 'Prio' }, { key: 'traffic_table_index', label: 'Traffic idx' }], nota: 'Crea un DBA type4 (máx. sin garantía) + ont-lineprofile con el MISMO ID. type3/assured agota el presupuesto del puerto PON (07 §2.1).', fields: [
        { key: 'profile_id', label: 'Profile ID', type: 'number', required: true },
        { key: 'nombre', label: 'Nombre', required: true, placeholder: 'Plan-50M' },
        { key: 'downstream_kbps', label: 'Downstream (kbps)', type: 'number', required: true, default: 51200 },
        { key: 'upstream_kbps', label: 'Upstream (kbps)', type: 'number', required: true, default: 25600 },
        { key: 'prioridad', label: 'Prioridad QoS (0-7)', type: 'number', default: 0 },
        { key: 'traffic_table_index', label: 'Traffic-table inbound (opcional)', type: 'number', help: 'Si se omite se usa el genérico 8.' }] },
      { kind: 'backups', id: 'backups', label: 'Backups' },
    ],
  },

  vsol: {
    brand: 'vsol', label: 'V-SOL', route: '/vsol-olt', potenciaDoble: false, muestraSalud: false,
    syncOntsUrl: (id) => `/vsol-olt/${id}/sync`,
    ontUrl: (id, r) => `/vsol-olt/${id}/onts/${r.port}/${r.onu_id}`,
    ontRoute: (id, r) => `/vsol-olt/${id}/onu/${r.port}/${r.onu_id}`,
    registerFields: [
      { key: 'port', label: 'Puerto GPON (1..N)', type: 'number', required: true, min: 1 },
      { key: 'serial', label: 'Serial', required: true },
      { key: 'descripcion', label: 'Descripción' },
      { key: 'onu_profile_id', label: 'Perfil ONU', type: 'select', required: true, optionsUrl: '/vsol-olt/onu-profiles/{oltId}', optionLabel: (r) => `${r.nombre} (#${r.profile_id})` },
      { key: 'dba_profile_id', label: 'Perfil DBA (traffic table)', type: 'select', required: true, optionsUrl: '/vsol-olt/dba-profiles/{oltId}', optionLabel: (r) => `${r.nombre} (${r.maximo_kbps} kbps)` },
      { key: 'vlan_id', label: 'VLAN de servicio', type: 'number', required: true },
      { key: 'modelo_id', label: 'Modelo', type: 'select', optionsUrl: '/catalogos/ont-models' },
    ],
    tabs: [
      { kind: 'onts', id: 'onts', label: 'ONUs' },
      { kind: 'catalog', id: 'vlans', label: 'VLANs', base: '/vsol-olt/vlans', columns: [{ key: 'vlan_id', label: 'VLAN' }, { key: 'nombre', label: 'Nombre' }], nota: 'Espejo en base de datos: la VLAN debe existir ya en la OLT. No se envían comandos sin verificar al equipo.', fields: [{ key: 'vlan_id', label: 'VLAN ID', type: 'number', required: true }, { key: 'nombre', label: 'Nombre', required: true }] },
      { kind: 'catalog', id: 'onu', label: 'Perfiles ONU', base: '/vsol-olt/onu-profiles', columns: [{ key: 'profile_id', label: 'ID' }, { key: 'nombre', label: 'Nombre' }, { key: 'puertos_eth', label: 'ETH' }], nota: 'Espejo en base de datos de los perfiles ya existentes en la OLT.', fields: [{ key: 'profile_id', label: 'ID', type: 'number', required: true }, { key: 'nombre', label: 'Nombre', required: true }, { key: 'puertos_eth', label: 'Puertos ETH', type: 'number', default: 1 }] },
      { kind: 'catalog', id: 'dba', label: 'Traffic tables (DBA)', base: '/vsol-olt/dba-profiles', columns: [{ key: 'profile_id', label: 'ID' }, { key: 'nombre', label: 'Nombre' }, { key: 'tipo', label: 'Tipo' }, { key: 'maximo_kbps', label: 'Máx (kbps)' }], nota: 'Espejo en base de datos de los perfiles ya existentes en la OLT.', fields: [{ key: 'profile_id', label: 'ID', type: 'number', required: true }, { key: 'nombre', label: 'Nombre', required: true }, { key: 'tipo', label: 'Tipo', type: 'number', default: 4 }, { key: 'maximo_kbps', label: 'Máximo (kbps)', type: 'number', required: true }] },
      { kind: 'catalog', id: 'line', label: 'Perfiles de línea', base: '/vsol-olt/line-profiles', columns: [{ key: 'profile_id', label: 'ID' }, { key: 'nombre', label: 'Nombre' }, { key: 'vlan_id', label: 'VLAN' }], nota: 'Espejo en base de datos.', fields: [{ key: 'profile_id', label: 'ID', type: 'number', required: true }, { key: 'nombre', label: 'Nombre', required: true }, { key: 'dba_profile_id', label: 'DBA', type: 'select', optionsUrl: '/vsol-olt/dba-profiles/{oltId}', optionLabel: (r) => String(r.nombre) }, { key: 'vlan_id', label: 'VLAN', type: 'number', required: true }] },
      { kind: 'catalog', id: 'srv', label: 'Perfiles de servicio', base: '/vsol-olt/srv-profiles', columns: [{ key: 'profile_id', label: 'ID' }, { key: 'nombre', label: 'Nombre' }, { key: 'vlan_id', label: 'VLAN' }, { key: 'prioridad', label: 'Prio' }], nota: 'Espejo en base de datos.', fields: [{ key: 'profile_id', label: 'ID', type: 'number', required: true }, { key: 'nombre', label: 'Nombre', required: true }, { key: 'vlan_id', label: 'VLAN', type: 'number', required: true }, { key: 'prioridad', label: 'Prioridad', type: 'number', default: 0 }] },
      { kind: 'backups', id: 'backups', label: 'Backups' },
    ],
  },

  zte: {
    brand: 'zte', label: 'ZTE', route: '/zte-olt', potenciaDoble: false, muestraSalud: false,
    syncOntsUrl: (id) => `/zte-olt/${id}/sync`,
    ontUrl: (id, r) => `/zte-olt/${id}/onts/${r.frame}/${r.slot}/${r.port}/${r.onu_id}`,
    ontRoute: (id, r) => `/zte-olt/${id}/onu/${r.frame}/${r.slot}/${r.port}/${r.onu_id}`,
    registerFields: [
      { key: 'frame', label: 'Frame', type: 'number', default: 1, required: true },
      { key: 'slot', label: 'Slot', type: 'number', default: 1, required: true },
      { key: 'port', label: 'Puerto PON', type: 'number', required: true },
      { key: 'serial', label: 'Serial', required: true, placeholder: 'ZTEGC1234567' },
      { key: 'modelo', label: 'Tipo de ONU (type)', type: 'select', required: true, optionsUrl: '/zte-olt/onu-types/{oltId}', optionValue: 'nombre', optionLabel: (r) => String(r.nombre), help: 'Debe coincidir con un onu-type ya dado de alta en el equipo.' },
      { key: 'nombre', label: 'Nombre' }, { key: 'descripcion', label: 'Descripción' },
      { key: 'tcont_profile', label: 'Perfil TCONT', type: 'select', required: true, optionsUrl: '/zte-olt/tcont-profiles/{oltId}', optionValue: 'nombre', optionLabel: (r) => String(r.nombre) },
      { key: 'vlan_usuario', label: 'VLAN usuario (user-vlan)', type: 'number', required: true },
      { key: 'vlan_nucleo', label: 'VLAN núcleo (vlan)', type: 'number', required: true },
      { key: 'eth_port', label: 'Puerto eth_0/N', type: 'number', default: 1 },
    ],
    tabs: [
      { kind: 'onts', id: 'onts', label: 'ONUs' },
      { kind: 'catalog', id: 'types', label: 'Tipos de ONU', base: '/zte-olt/onu-types', syncUrl: '/zte-olt/{oltId}/sync-catalogos', columns: [{ key: 'nombre', label: 'Nombre' }, { key: 'max_tcont', label: 'TCONT' }, { key: 'max_gemport', label: 'GEM' }, { key: 'puertos_eth', label: 'ETH' }, { key: 'puertos_wifi', label: 'WiFi' }], fields: [
        { key: 'nombre', label: 'Nombre', required: true, placeholder: 'ZTE-F625' },
        { key: 'max_tcont', label: 'max-tcont', type: 'number', default: 8 }, { key: 'max_gemport', label: 'max-gemport', type: 'number', default: 32 },
        { key: 'max_switch_perslot', label: 'max-switch-perslot', type: 'number', default: 8 }, { key: 'max_flow_perswitch', label: 'max-flow-perswitch', type: 'number', default: 8 },
        { key: 'max_iphost', label: 'max-iphost', type: 'number', default: 5 },
        { key: 'puertos_eth', label: 'Puertos ETH', type: 'number', default: 1 }, { key: 'puertos_wifi', label: 'Puertos WiFi', type: 'number', default: 0 }] },
      { kind: 'catalog', id: 'tcont', label: 'Perfiles TCONT', base: '/zte-olt/tcont-profiles', syncUrl: '/zte-olt/{oltId}/sync-catalogos', columns: [{ key: 'nombre', label: 'Nombre' }, { key: 'assured_kbps', label: 'Assured (kbps)' }, { key: 'maximum_kbps', label: 'Maximum (kbps)' }], fields: [
        { key: 'nombre', label: 'Nombre', required: true, placeholder: 'U-FULL' }, { key: 'assured_kbps', label: 'Assured (kbps)', type: 'number', required: true }, { key: 'maximum_kbps', label: 'Maximum (kbps)', type: 'number', required: true }] },
      { kind: 'catalog', id: 'vlans', label: 'VLANs', base: '/zte-olt/vlans', syncUrl: '/zte-olt/{oltId}/sync-catalogos', columns: [{ key: 'vlan_id', label: 'VLAN' }], fields: [{ key: 'vlan_id', label: 'VLAN ID', type: 'number', required: true }] },
      { kind: 'backups', id: 'backups', label: 'Backups' },
    ],
  },
}

export const BRAND_OPTIONS = Object.values(BRANDS).map((b) => ({ value: b.brand, label: b.label }))
