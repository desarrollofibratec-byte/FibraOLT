// Catálogo de módulos con permiso. Fijo en código (no en base de datos).
export const MODULOS = ['clientes', 'infraestructura', 'facturacion', 'contabilidad', 'compras', 'ventas', 'soporte', 'streaming', 'whatsapp', 'olt', 'tr069', 'mikrotik'] as const
export type Modulo = (typeof MODULOS)[number]
export const NIVELES = ['ninguno', 'lectura', 'escritura'] as const
export type Nivel = (typeof NIVELES)[number]
export const ETIQUETAS: Record<Modulo, string> = {
  clientes: 'Clientes y contratos', infraestructura: 'Infraestructura e inventario', facturacion: 'Facturación', contabilidad: 'Contabilidad', compras: 'Compras', ventas: 'Ventas',
  soporte: 'Soporte', streaming: 'Streaming', whatsapp: 'WhatsApp', olt: 'OLT', tr069: 'TR-069 / GenieACS', mikrotik: 'MikroTik',
}
export const PERMISOS_OPERADOR: Modulo[] = ['olt', 'tr069', 'infraestructura', 'mikrotik', 'streaming', 'soporte']
export const rango = (n: Nivel) => NIVELES.indexOf(n)
