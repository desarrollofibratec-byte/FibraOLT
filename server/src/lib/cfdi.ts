// Catálogos SAT (subconjunto usual para un ISP) y validaciones de datos fiscales — CFDI 4.0
import { HttpError } from './errors.ts'

export const REGIMENES_FISCALES = [
  { id: '601', nombre: '601 · General de Ley Personas Morales' },
  { id: '603', nombre: '603 · Personas Morales con Fines no Lucrativos' },
  { id: '605', nombre: '605 · Sueldos y Salarios e Ingresos Asimilados' },
  { id: '606', nombre: '606 · Arrendamiento' },
  { id: '612', nombre: '612 · Personas Físicas con Actividades Empresariales y Profesionales' },
  { id: '616', nombre: '616 · Sin obligaciones fiscales' },
  { id: '621', nombre: '621 · Incorporación Fiscal' },
  { id: '625', nombre: '625 · Actividades Empresariales con ingresos por Plataformas Tecnológicas' },
  { id: '626', nombre: '626 · Régimen Simplificado de Confianza (RESICO)' },
]

export const USOS_CFDI = [
  { id: 'G01', nombre: 'G01 · Adquisición de mercancías' },
  { id: 'G03', nombre: 'G03 · Gastos en general' },
  { id: 'I04', nombre: 'I04 · Equipo de cómputo y accesorios' },
  { id: 'P01', nombre: 'P01 · Por definir' },
  { id: 'S01', nombre: 'S01 · Sin efectos fiscales' },
  { id: 'CP01', nombre: 'CP01 · Pagos' },
]

export const FORMAS_PAGO = [
  { id: '01', nombre: '01 · Efectivo' },
  { id: '03', nombre: '03 · Transferencia electrónica' },
  { id: '04', nombre: '04 · Tarjeta de crédito' },
  { id: '28', nombre: '28 · Tarjeta de débito' },
  { id: '99', nombre: '99 · Por definir' },
]

export const IVA_TASA = 0.16
export const RFC_GENERICO_NACIONAL = 'XAXX010101000'

const en = (lista: { id: string }[], v: string, nombre: string) => {
  if (!lista.some((x) => x.id === v)) throw new HttpError(400, `${nombre} inválido`)
  return v
}
export const validarRegimen = (v: string) => en(REGIMENES_FISCALES, v, 'Régimen fiscal')
export const validarUsoCfdi = (v: string) => en(USOS_CFDI, v, 'Uso de CFDI')

/** Subtotal / IVA / total a partir de un precio con IVA incluido (redondeo a centavos) */
export function desglosarIva(totalConIva: number) {
  const total = Math.round(totalConIva * 100) / 100
  const subtotal = Math.round((total / (1 + IVA_TASA)) * 100) / 100
  return { subtotal, iva: Math.round((total - subtotal) * 100) / 100, total }
}
