// Ventas multi-producto desde inventario: factura (borrador CFDI) + asiento consolidado + descuento de stock al final.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'
import { r2 } from './contabilidad.ts'
import { IVA, emitirFacturaConAsiento } from './facturacionContable.ts'

export interface LineaVenta { inventarioItemId: string; cantidad: number; precioUnitarioConIva: number }

export async function generarVenta(tenantId: string, p: { contratoId: string; lineas: LineaVenta[] }) {
  if (!p.lineas.length) throw new HttpError(400, 'La venta no tiene líneas')
  const { data: k } = await db.from('contratos').select('id, numero, cliente_id').eq('tenant_id', tenantId).eq('id', p.contratoId).maybeSingle()
  if (!k) throw new HttpError(404, 'Contrato no encontrado')
  const ids = [...new Set(p.lineas.map((l) => l.inventarioItemId))]
  if (ids.length !== p.lineas.length) throw new HttpError(400, 'Hay un producto repetido: súmalo en una sola línea')
  const { data: items, error } = await db.from('inventario_items').select('id, nombre, cantidad, estado, costo_unitario').eq('tenant_id', tenantId).in('id', ids)
  if (error) throw new HttpError(500, error.message)
  const porId = new Map((items ?? []).map((i) => [i.id as string, i]))
  // 1) Validar stock de TODAS las líneas antes de armar nada
  for (const l of p.lineas) {
    const it = porId.get(l.inventarioItemId); if (!it) throw new HttpError(404, 'Producto no encontrado')
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1) throw new HttpError(400, `Cantidad inválida para «${it.nombre}»`)
    if (!(l.precioUnitarioConIva > 0)) throw new HttpError(400, `Precio inválido para «${it.nombre}»`)
    if (it.estado === 'vendido' || it.estado === 'baja' || it.estado === 'dañado') throw new HttpError(409, `«${it.nombre}» no está disponible`)
    if (l.cantidad > it.cantidad) throw new HttpError(409, `Stock insuficiente de «${it.nombre}» (hay ${it.cantidad})`)
  }
  // 2) Precio IVA incluido por línea; los totales son la SUMA de los netos de línea
  const netos = p.lineas.map((l) => { const neto = r2((l.precioUnitarioConIva * l.cantidad) / (1 + IVA)); return { l, neto, bruto: r2(l.precioUnitarioConIva * l.cantidad) } })
  const subtotal = r2(netos.reduce((s, x) => s + x.neto, 0)); const total = r2(netos.reduce((s, x) => s + x.bruto, 0)); const iva = r2(total - subtotal)
  const costo = r2(p.lineas.reduce((s, l) => { const c = porId.get(l.inventarioItemId)!.costo_unitario; return s + (c === null ? 0 : Number(c) * l.cantidad) }, 0))
  const f = await emitirFacturaConAsiento(tenantId, {
    contratoId: k.id, clienteId: k.cliente_id, tipo: 'venta', periodo: new Date().toISOString().slice(0, 7), concepto: `Venta de productos — contrato ${k.numero}`, totales: { subtotal, iva, total },
    items: netos.map((x) => ({ descripcion: porId.get(x.l.inventarioItemId)!.nombre as string, cantidad: x.l.cantidad, precio_unitario: r2(x.neto / x.l.cantidad), inventario_item_id: x.l.inventarioItemId })),
    lineasAsiento: (t) => [{ codigo: '1.1.02', debe: t.total }, { codigo: '4.1.04', haber: t.subtotal }, { codigo: '2.1.02', haber: t.iva }, ...(costo > 0 ? [{ codigo: '5.1.03', debe: costo }, { codigo: '1.1.06', haber: costo }] : [])],
  })
  // 3) Descontar stock al final, ya con factura y asiento asegurados
  for (const l of p.lineas) {
    const it = porId.get(l.inventarioItemId)!; const nueva = Math.max(0, it.cantidad - l.cantidad)
    await db.from('inventario_items').update({ cantidad: nueva, estado: nueva === 0 ? 'vendido' : 'disponible', updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', it.id)
  }
  return f
}
