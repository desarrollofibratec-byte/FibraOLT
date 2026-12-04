import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { validarRegimen, validarUsoCfdi } from '../lib/cfdi.ts'
import { PAIS_DEFECTO, PAISES, componerDireccion, normalizarTelefono, paisDe, validarCodigoPostal, validarDocumento, validarRegion } from '../lib/paises.ts'

export const clientes = new Hono<{ Variables: AuthVars }>()
clientes.use('*', requireAuth)
clientes.use('*', requirePermiso('clientes'))

const ESTADOS = ['activo', 'suspendido', 'cortado', 'retirado']

const PARTES = ['calle', 'num_ext', 'num_int', 'colonia', 'codigo_postal', 'municipio', 'estado_region'] as const

/** Solo estos campos son editables desde el formulario: las columnas olt_* de contratos NUNCA se tocan aquí.
 *  `actual` (en PATCH) aporta el país/tipo de documento y las partes de dirección que no vienen en la petición. */
function campos(b: Record<string, unknown>, parcial = false, actual: Record<string, unknown> = {}) {
  const o: Record<string, unknown> = {}
  const set = (k: string, v: () => unknown) => { if (!parcial || b[k] !== undefined) o[k] = v() }
  const pais = paisDe(b.pais ?? actual.pais)
  const vacio = (v: unknown) => v === undefined || v === null || v === ''
  set('nombre_completo', () => asStr(b.nombre_completo, 'Nombre', 200))
  set('pais', () => pais.codigo)
  if (!parcial || b.documento !== undefined || b.tipo_documento !== undefined) {
    const doc = b.documento !== undefined ? b.documento : actual.documento
    if (vacio(doc)) { o.documento = null; o.tipo_documento = null }
    else {
      const r = validarDocumento(pais, b.tipo_documento ?? actual.tipo_documento ?? pais.documentos[0]!.id, String(doc))
      o.documento = r.valor; o.tipo_documento = r.tipo
    }
  }
  set('telefono', () => (vacio(b.telefono) ? null : normalizarTelefono(pais, String(b.telefono))))
  set('telefono2', () => (vacio(b.telefono2) ? null : normalizarTelefono(pais, String(b.telefono2), 'WhatsApp')))
  set('email', () => {
    const e = optStr(b.email, 200)
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new HttpError(400, 'Correo inválido')
    return e?.toLowerCase() ?? null
  })
  set('calle', () => optStr(b.calle, 200))
  set('num_ext', () => optStr(b.num_ext, 20))
  set('num_int', () => optStr(b.num_int, 20))
  set('colonia', () => optStr(b.colonia, 120))
  set('municipio', () => optStr(b.municipio, 120))
  set('estado_region', () => (vacio(b.estado_region) ? null : validarRegion(pais, String(b.estado_region))))
  set('codigo_postal', () => (vacio(b.codigo_postal) ? null : validarCodigoPostal(pais, String(b.codigo_postal))))
  set('referencias', () => optStr(b.referencias, 400))
  set('zona_id', () => optStr(b.zona_id, 40))
  set('estado', () => {
    const e = String(b.estado ?? 'activo')
    if (!ESTADOS.includes(e)) throw new HttpError(400, 'Estado inválido')
    return e
  })
  set('fecha_instalacion', () => {
    const f = optStr(b.fecha_instalacion, 10)
    if (f && (!/^\d{4}-\d{2}-\d{2}$/.test(f) || Number.isNaN(Date.parse(f)))) throw new HttpError(400, 'Fecha de instalación inválida')
    return f
  })
  set('dia_pago', () => (vacio(b.dia_pago) ? null : asInt(b.dia_pago, 'Día de pago', 1, 31)))
  set('notas', () => optStr(b.notas, 1000))
  const coord = (k: 'lat' | 'lng', max: number) => set(k, () => {
    if (vacio(b[k])) return null
    const n = Number(b[k])
    if (!Number.isFinite(n) || Math.abs(n) > max) throw new HttpError(400, `${k === 'lat' ? 'Latitud' : 'Longitud'} inválida`)
    return n
  })
  coord('lat', 90); coord('lng', 180)
  // Datos fiscales (CFDI): con "requiere factura" deben estar completos y el documento debe ser un RFC
  set('requiere_factura', () => b.requiere_factura === true || b.requiere_factura === 'true')
  set('razon_social', () => optStr(b.razon_social, 250))
  set('regimen_fiscal', () => (vacio(b.regimen_fiscal) ? null : validarRegimen(String(b.regimen_fiscal))))
  set('uso_cfdi', () => (vacio(b.uso_cfdi) ? null : validarUsoCfdi(String(b.uso_cfdi))))
  set('cp_fiscal', () => (vacio(b.cp_fiscal) ? null : validarCodigoPostal(pais, String(b.cp_fiscal))))
  set('email_facturacion', () => {
    const e = optStr(b.email_facturacion, 200)
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new HttpError(400, 'Correo de facturación inválido')
    return e?.toLowerCase() ?? null
  })
  const fiscal = { ...actual, ...o }
  // Solo se valida si esta petición toca datos fiscales (así un cambio de estado no se bloquea por un cliente incompleto)
  const tocaFiscal = ['requiere_factura', 'razon_social', 'regimen_fiscal', 'uso_cfdi', 'cp_fiscal', 'documento', 'tipo_documento'].some((k) => o[k] !== undefined)
  if (tocaFiscal && fiscal.requiere_factura === true) {
    const falta = (['razon_social', 'regimen_fiscal', 'uso_cfdi', 'cp_fiscal'] as const).filter((k) => !fiscal[k])
    if (fiscal.tipo_documento !== 'RFC' || !fiscal.documento) throw new HttpError(400, 'Para facturar el cliente necesita un RFC en Identificación')
    if (falta.length) throw new HttpError(400, `Faltan datos fiscales: ${falta.join(', ')}`)
  }
  // La dirección de una línea (listas, búsquedas) se compone a partir de las partes
  if (PARTES.some((k) => o[k] !== undefined)) {
    o.direccion = componerDireccion(Object.fromEntries(PARTES.map((k) => [k, (o[k] !== undefined ? o[k] : actual[k]) as string | null])))
  }
  return o
}

/** Catálogos del país para el formulario (estados, tipos de documento). */
clientes.get('/catalogo/estados', (c) => c.json(paisDe(c.req.query('pais') ?? PAIS_DEFECTO).regiones.map((nombre) => ({ nombre }))))
clientes.get('/catalogo/documentos', (c) => c.json(paisDe(c.req.query('pais') ?? PAIS_DEFECTO).documentos.map((d) => ({ id: d.id, nombre: d.nombre }))))
clientes.get('/catalogo/paises', (c) => c.json(Object.values(PAISES).map((p) => ({ id: p.codigo, nombre: p.nombre }))))

clientes.get('/', async (c) => {
  const t = c.get('tenantId')
  const { estado, zona_id, q } = c.req.query()
  let query = db.from('clientes').select('id, nombre_completo, documento, tipo_documento, telefono, telefono2, email, direccion, colonia, municipio, estado, zona_id, created_at, zonas(nombre), contratos(id, numero, estado, olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id, ip_servicio, mikrotik_device_id)')
    .eq('tenant_id', t).order('created_at', { ascending: false }).limit(500)
  if (estado) query = query.eq('estado', estado)
  if (zona_id) query = query.eq('zona_id', zona_id)
  if (q) {
    const s = q.replace(/[%,()]/g, ' ').trim()
    if (s) query = query.or(`nombre_completo.ilike.%${s}%,documento.ilike.%${s}%,telefono.ilike.%${s}%,email.ilike.%${s}%`)
  }
  const { data, error } = await query
  if (error) throw new HttpError(500, error.message)

  // Estado real de la ONU de cada contrato: UN solo select al inventario (sin N+1)
  type K = { olt_device_id: string | null; olt_frame: number | null; olt_slot: number | null; olt_port: number | null; olt_ont_id: number | null }
  const olts = [...new Set((data ?? []).flatMap((x) => ((x.contratos ?? []) as K[]).map((k) => k.olt_device_id)).filter(Boolean) as string[])]
  const inv = olts.length ? ((await db.from('olt_ont_inventory').select('olt_id, frame, slot, port, ont_id, run_state').eq('tenant_id', t).in('olt_id', olts)).data ?? []) : []
  const estadoOnt = new Map(inv.map((o) => [`${o.olt_id}/${o.frame}/${o.slot}/${o.port}/${o.ont_id}`, o.run_state as string | null]))
  return c.json((data ?? []).map((x) => ({
    ...x,
    contratos: ((x.contratos ?? []) as (K & { id: string; numero: string; estado: string })[]).map((k) => ({
      id: k.id, numero: k.numero, estado: k.estado,
      con_ont: k.olt_ont_id != null && !!k.olt_device_id,
      ont_estado: k.olt_ont_id != null ? (estadoOnt.get(`${k.olt_device_id}/${k.olt_frame}/${k.olt_slot}/${k.olt_port}/${k.olt_ont_id}`) ?? null) : null,
    })),
  })))
})

clientes.get('/:id', async (c) => {
  const t = c.get('tenantId')
  const { data: cli, error } = await db.from('clientes').select('*, zonas(nombre)').eq('tenant_id', t).eq('id', c.req.param('id')).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!cli) throw new HttpError(404, 'Cliente no encontrado')

  const { data: contratos } = await db.from('contratos')
    .select('*, planes(id, nombre, precio_mensual, velocidad_bajada_mbps, velocidad_subida_mbps)')
    .eq('tenant_id', t).eq('cliente_id', cli.id).order('created_at', { ascending: false })

  // Resuelve la ONT de TODOS los contratos con UN solo select (sin N+1) — 03 §3.5
  const conPos = (contratos ?? []).filter((x) => x.olt_device_id && x.olt_frame != null && x.olt_slot != null && x.olt_port != null && x.olt_ont_id != null)
  let onts: Record<string, unknown>[] = []
  if (conPos.length) {
    const { data } = await db.from('olt_ont_inventory').select('olt_id, frame, slot, port, ont_id, serial, run_state, tipo')
      .eq('tenant_id', t).in('olt_id', [...new Set(conPos.map((x) => x.olt_device_id as string))])
    onts = data ?? []
  }
  // Ítems de inventario atados a esos contratos (también un solo select)
  const ids = (contratos ?? []).map((k) => k.id as string)
  const { data: items } = ids.length ? await db.from('inventario_items').select('id, nombre, categoria, contrato_id').eq('tenant_id', t).in('contrato_id', ids) : { data: [] }
  const enriquecidos = (contratos ?? []).map((k) => {
    const ont = onts.find((o) => o.olt_id === k.olt_device_id && o.frame === k.olt_frame && o.slot === k.olt_slot && o.port === k.olt_port && o.ont_id === k.olt_ont_id) ?? null
    const it = (items ?? []).find((i) => i.contrato_id === k.id)
    return { ...k, ont, inventario_item: it ? { id: it.id, nombre: it.nombre, categoria: it.categoria } : null }
  })
  return c.json({ ...cli, contratos: enriquecidos })
})

clientes.post('/', async (c) => {
  const t = c.get('tenantId')
  const datos = campos((await c.req.json().catch(() => ({}))) as Record<string, unknown>)
  const { data, error } = await db.from('clientes').insert({ ...datos, tenant_id: t }).select('*').single()
  if (error) throw new HttpError(500, error.message)
  return c.json(data, 201)
})

clientes.patch('/:id', async (c) => {
  const t = c.get('tenantId')
  const cuerpo = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const { data: actual, error: e0 } = await db.from('clientes').select('*').eq('tenant_id', t).eq('id', c.req.param('id')).maybeSingle()
  if (e0) throw new HttpError(500, e0.message)
  if (!actual) throw new HttpError(404, 'Cliente no encontrado')
  const datos = campos(cuerpo, true, actual)
  if (!Object.keys(datos).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('clientes').update(datos).eq('tenant_id', t).eq('id', c.req.param('id')).select('*').maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'Cliente no encontrado')
  return c.json(data)
})
