// Catálogo por país para el registro de clientes. Para añadir un país: agregar una entrada a PAISES.
import { HttpError } from './errors.ts'

export interface TipoDocumento { id: string; nombre: string; regex?: RegExp; ejemplo?: string }
export interface Pais {
  codigo: string
  nombre: string
  lada: string
  telefonoDigitos: number
  codigoPostal: RegExp
  documentos: TipoDocumento[]
  regiones: string[]
}

export const PAIS_DEFECTO = 'MX'

export const PAISES: Record<string, Pais> = {
  MX: {
    codigo: 'MX',
    nombre: 'México',
    lada: '52',
    telefonoDigitos: 10,
    codigoPostal: /^\d{5}$/,
    documentos: [
      { id: 'RFC', nombre: 'RFC', regex: /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/, ejemplo: 'XAXX010101000' },
      { id: 'CURP', nombre: 'CURP', regex: /^[A-Z]{4}\d{6}[HMX][A-Z]{2}[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d$/, ejemplo: 'GOMC800101HJCNRR09' },
      { id: 'INE', nombre: 'INE (clave de elector)', regex: /^[A-Z]{6}\d{8}[HM]\d{3}$/ },
      { id: 'OTRO', nombre: 'Otro (pasaporte, etc.)' },
    ],
    regiones: [
      'Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas', 'Chihuahua', 'Ciudad de México',
      'Coahuila', 'Colima', 'Durango', 'Estado de México', 'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco', 'Michoacán',
      'Morelos', 'Nayarit', 'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro', 'Quintana Roo', 'San Luis Potosí', 'Sinaloa',
      'Sonora', 'Tabasco', 'Tamaulipas', 'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas',
    ],
  },
}

export function paisDe(codigo: unknown): Pais {
  const p = PAISES[String(codigo ?? PAIS_DEFECTO).toUpperCase()]
  if (!p) throw new HttpError(400, 'País no soportado')
  return p
}

export function validarDocumento(pais: Pais, tipo: unknown, valor: string): { tipo: string; valor: string } {
  const t = pais.documentos.find((d) => d.id === String(tipo ?? '').toUpperCase())
  if (!t) throw new HttpError(400, `Tipo de documento inválido para ${pais.nombre}`)
  const v = t.regex ? valor.replace(/\s+/g, '').toUpperCase() : valor.trim()
  if (t.regex && !t.regex.test(v)) throw new HttpError(400, `${t.nombre} inválido${t.ejemplo ? ` (ejemplo: ${t.ejemplo})` : ''}`)
  return { tipo: t.id, valor: v }
}

/** Deja solo los dígitos nacionales (quita +52, 521, espacios y guiones). */
export function normalizarTelefono(pais: Pais, valor: string, nombre = 'Teléfono'): string {
  let d = valor.replace(/\D/g, '')
  if (d.startsWith(pais.lada + '1') && d.length === pais.lada.length + 1 + pais.telefonoDigitos) d = d.slice(pais.lada.length + 1)
  else if (d.startsWith(pais.lada) && d.length === pais.lada.length + pais.telefonoDigitos) d = d.slice(pais.lada.length)
  if (d.length !== pais.telefonoDigitos) throw new HttpError(400, `${nombre} debe tener ${pais.telefonoDigitos} dígitos`)
  return d
}

export function validarRegion(pais: Pais, valor: string): string {
  const r = pais.regiones.find((x) => x.toLowerCase() === valor.trim().toLowerCase())
  if (!r) throw new HttpError(400, 'Estado inválido')
  return r
}

export function validarCodigoPostal(pais: Pais, valor: string): string {
  const v = valor.trim()
  if (!pais.codigoPostal.test(v)) throw new HttpError(400, 'Código postal inválido')
  return v
}

export interface PartesDireccion { calle?: string | null; num_ext?: string | null; num_int?: string | null; colonia?: string | null; codigo_postal?: string | null; municipio?: string | null; estado_region?: string | null }

/** Dirección en una línea: "Calle 5 #12 Int 3, Col. Centro, 44100, Guadalajara, Jalisco" */
export function componerDireccion(p: PartesDireccion): string | null {
  const calle = [p.calle, p.num_ext ? `#${p.num_ext}` : null, p.num_int ? `Int ${p.num_int}` : null].filter(Boolean).join(' ')
  const partes = [calle, p.colonia ? `Col. ${p.colonia}` : null, p.codigo_postal, p.municipio, p.estado_region].filter(Boolean)
  return partes.length ? partes.join(', ') : null
}
