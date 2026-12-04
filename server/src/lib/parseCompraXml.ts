// Lee un CFDI (3.3/4.0) emitido por un proveedor y devuelve los datos para registrar la compra.
import { XMLParser } from 'fast-xml-parser'
import { HttpError } from './errors.ts'

export interface CompraParseada { folio_fiscal: string; numero: string | null; proveedor_rfc: string; proveedor_razon_social: string; fecha_emision: string; subtotal_neto: number; iva_valor: number; valor_total: number }
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

// parseAttributeValue en false: el UUID y los folios son cadenas, nunca deben convertirse a número.
const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: '', parseTagValue: false, parseAttributeValue: false })

export function parseCompraXml(xml: string): CompraParseada {
  let doc: Record<string, unknown>
  try { doc = parser.parse(xml) as Record<string, unknown> } catch { throw new HttpError(400, 'El archivo no es un XML válido') }
  const c = doc.Comprobante as Record<string, unknown> | undefined
  if (!c) throw new HttpError(400, 'El XML no es un CFDI (falta el nodo Comprobante)')
  const emisor = c.Emisor as Record<string, string> | undefined
  const complemento = c.Complemento as Record<string, unknown> | undefined
  const timbre = (complemento?.TimbreFiscalDigital ?? (Array.isArray(complemento) ? undefined : undefined)) as Record<string, string> | undefined
  const uuid = timbre?.UUID
  if (!uuid || !/^[0-9a-f-]{36}$/i.test(uuid)) throw new HttpError(400, 'El CFDI no está timbrado (falta el UUID del TimbreFiscalDigital)')
  if (!emisor?.Rfc) throw new HttpError(400, 'El CFDI no trae el RFC del emisor')
  const total = Number(c.Total); const iva = Number((c.Impuestos as Record<string, string> | undefined)?.TotalImpuestosTrasladados ?? 0)
  if (!Number.isFinite(total) || total < 0) throw new HttpError(400, 'El CFDI no trae un total válido')
  const fecha = String(c.Fecha ?? '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new HttpError(400, 'El CFDI no trae una fecha válida')
  const ivaValor = Number.isFinite(iva) ? r2(iva) : 0
  return {
    folio_fiscal: uuid.toLowerCase(), numero: [c.Serie, c.Folio].filter(Boolean).join('-') || null,
    proveedor_rfc: emisor.Rfc.toUpperCase(), proveedor_razon_social: emisor.Nombre ?? emisor.Rfc,
    fecha_emision: fecha, valor_total: r2(total), iva_valor: ivaValor,
    subtotal_neto: r2(total - ivaValor), // derivado para que los tres montos siempre cuadren exacto
  }
}
