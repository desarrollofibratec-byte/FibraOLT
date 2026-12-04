// Topología de red: ocupación/saturación, árbol Sitio → OLT → PON → splitters/NAP, e impacto (qué clientes dependen de qué).
// Todo se calcula al leer: no hay contadores guardados que se desfasen.
import { supabaseAdmin as db } from './supabase.ts'
import { HttpError } from './errors.ts'

export type Nivel = 'ok' | 'alto' | 'critico' | 'lleno' | 'sin_dato'
export const UMBRAL_ALTO = 0.7, UMBRAL_CRITICO = 0.9
export interface Ocupacion { usados: number; capacidad: number | null; libres: number | null; pct: number | null; nivel: Nivel }

export function ocupacion(usados: number, capacidad: number | null | undefined): Ocupacion {
  if (!capacidad || capacidad <= 0) return { usados, capacidad: null, libres: null, pct: null, nivel: 'sin_dato' }
  const pct = usados / capacidad
  return { usados, capacidad, libres: Math.max(0, capacidad - usados), pct: Math.round(pct * 1000) / 10, nivel: pct >= 1 ? 'lleno' : pct >= UMBRAL_CRITICO ? 'critico' : pct >= UMBRAL_ALTO ? 'alto' : 'ok' }
}

/** PostgREST devuelve como máximo 1000 filas por petición: se pagina para no contar de menos. */
export async function leerTodo<T = Record<string, unknown>>(tabla: string, columnas: string, tenantId: string, filtro?: (q: any) => any): Promise<T[]> {
  const out: T[] = []
  for (let desde = 0; ; desde += 1000) {
    let q = db.from(tabla).select(columnas).eq('tenant_id', tenantId).range(desde, desde + 999)
    if (filtro) q = filtro(q)
    const { data, error } = await q
    if (error) throw new HttpError(500, `${tabla}: ${error.message}`)
    out.push(...((data ?? []) as T[]))
    if ((data?.length ?? 0) < 1000) return out
  }
}

export interface OntFila { olt_id: string; frame: number; slot: number; port: number; serial: string; run_state: string | null; descripcion: string | null; rx: number | null; ont_ref: number }
const num = (v: unknown) => (v == null || v === '' ? null : Number(v))
/** ONTs/ONUs registradas de las tres marcas, normalizadas (V-SOL no tiene frame/slot: se usa 0/0). */
export async function leerOnts(t: string, oltId?: string): Promise<OntFila[]> {
  const f = (q: any) => (oltId ? q.eq('olt_id', oltId) : q)
  const [h, v, z] = await Promise.all([
    leerTodo<any>('olt_ont_inventory', 'olt_id, frame, slot, port, ont_id, serial, run_state, descripcion, rx_power_dbm', t, f),
    leerTodo<any>('vsol_ont_inventory', 'olt_id, port, onu_id, serial, run_state, descripcion, rx_power_dbm', t, f),
    leerTodo<any>('zte_ont_inventory', 'olt_id, frame, slot, port, onu_id, serial, run_state, nombre, descripcion, rx_power_dbm', t, f),
  ])
  return [
    ...h.map((r): OntFila => ({ olt_id: r.olt_id, frame: r.frame, slot: r.slot, port: r.port, serial: r.serial, run_state: r.run_state, descripcion: r.descripcion, rx: num(r.rx_power_dbm), ont_ref: r.ont_id })),
    ...v.map((r): OntFila => ({ olt_id: r.olt_id, frame: 0, slot: 0, port: r.port, serial: r.serial, run_state: r.run_state, descripcion: r.descripcion, rx: num(r.rx_power_dbm), ont_ref: r.onu_id })),
    ...z.map((r): OntFila => ({ olt_id: r.olt_id, frame: r.frame, slot: r.slot, port: r.port, serial: r.serial, run_state: r.run_state, descripcion: r.descripcion ?? r.nombre, rx: num(r.rx_power_dbm), ont_ref: r.onu_id })),
  ]
}

export const clavePon = (oltId: string, f: number, s: number, p: number) => `${oltId}:${f}:${s}:${p}`

// ---------------- Modelo en memoria ----------------
interface Sitio { id: string; nombre: string; tipo: string; zona_id: string | null; direccion: string | null; lat: number | null; lng: number | null }
interface Olt { id: string; nombre: string; brand: string; host: string; last_test_ok: boolean | null; sitio_id: string | null; rack: string | null; lat: number | null; lng: number | null }
interface PuertoPon { id: string; olt_id: string; frame: number; slot: number; port: number; capacidad: number; admin_state: string | null; oper_state: string | null; modulo: string | null; tx_power_dbm: number | null; temperatura_c: number | null; vlan: number | null; perfil: string | null; notas: string | null; observado_at: string | null }
export interface Elemento { id: string; nombre: string; tipo: string; activo: boolean; sitio_id: string | null; parent_id: string | null; olt_id: string | null; pon_frame: number | null; pon_slot: number | null; pon_port: number | null; capacidad_puertos: number | null; spliteo: string | null; potencia: string | null; lat: number; lng: number }
interface ContratoNap { id: string; numero: string; estado: string; cliente_id: string; nap_id: string | null; nap_puerto: number | null; olt_device_id: string | null; olt_frame: number | null; olt_slot: number | null; olt_port: number | null; olt_ont_id: number | null }

export interface Red {
  sitios: Sitio[]; olts: Olt[]; puertos: PuertoPon[]; elementos: Elemento[]; contratos: ContratoNap[]; onts: OntFila[]
  hijosDe: Map<string, Elemento[]>; porId: Map<string, Elemento>
}
export async function cargarRed(t: string): Promise<Red> {
  const [sitios, olts, puertos, elementos, contratos, onts] = await Promise.all([
    leerTodo<Sitio>('infra_sitios', 'id, nombre, tipo, zona_id, direccion, lat, lng', t),
    leerTodo<Olt>('olt_devices', 'id, nombre, brand, host, last_test_ok, sitio_id, rack, lat, lng', t),
    leerTodo<PuertoPon>('olt_puertos_pon', 'id, olt_id, frame, slot, port, capacidad, admin_state, oper_state, modulo, tx_power_dbm, temperatura_c, vlan, perfil, notas, observado_at', t),
    leerTodo<Elemento>('infra_elementos', 'id, nombre, tipo, activo, sitio_id, parent_id, olt_id, pon_frame, pon_slot, pon_port, capacidad_puertos, spliteo, potencia, lat, lng', t),
    leerTodo<ContratoNap>('contratos', 'id, numero, estado, cliente_id, nap_id, nap_puerto, olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id', t, (q) => q.or('nap_id.not.is.null,olt_device_id.not.is.null')),
    leerOnts(t),
  ])
  const hijosDe = new Map<string, Elemento[]>(), porId = new Map<string, Elemento>()
  for (const e of elementos) { porId.set(e.id, e); if (e.parent_id) hijosDe.set(e.parent_id, [...(hijosDe.get(e.parent_id) ?? []), e]) }
  return { sitios, olts, puertos, elementos, contratos, onts, hijosDe, porId }
}

/** Elemento y todos sus descendientes (con protección contra ciclos). */
export function descendientes(red: Red, raizId: string): Elemento[] {
  const out: Elemento[] = [], vistos = new Set<string>()
  const pila = [raizId]
  while (pila.length) {
    const id = pila.pop()!
    if (vistos.has(id)) continue
    vistos.add(id)
    const e = red.porId.get(id); if (e) out.push(e)
    for (const h of red.hijosDe.get(id) ?? []) pila.push(h.id)
  }
  return out
}
/** Puerto PON efectivo de un elemento: el propio o el del ancestro de cabecera. */
export function ponDe(red: Red, e: Elemento): { olt_id: string; frame: number; slot: number; port: number } | null {
  let cur: Elemento | undefined = e, saltos = 0
  while (cur && saltos++ < 60) {
    if (cur.olt_id && cur.pon_slot != null && cur.pon_port != null) return { olt_id: cur.olt_id, frame: cur.pon_frame ?? 0, slot: cur.pon_slot, port: cur.pon_port }
    cur = cur.parent_id ? red.porId.get(cur.parent_id) : undefined
  }
  return null
}

export function ocupacionPon(red: Red, oltId: string, f: number, s: number, p: number, capacidad?: number) {
  const reg = red.onts.filter((o) => o.olt_id === oltId && o.frame === f && o.slot === s && o.port === p)
  const cap = capacidad ?? red.puertos.find((x) => x.olt_id === oltId && x.frame === f && x.slot === s && x.port === p)?.capacidad ?? 128
  return { ...ocupacion(reg.length, cap), en_linea: reg.filter((o) => o.run_state === 'online').length }
}

export function usoElemento(red: Red, e: Elemento) {
  const clientes = red.contratos.filter((c) => c.nap_id === e.id).length
  const hijos = red.hijosDe.get(e.id)?.length ?? 0
  return { clientes, hijos, ...ocupacion(clientes + hijos, e.capacidad_puertos) }
}

// ---------------- Árbol ----------------
export interface Nodo {
  id: string; tipo: 'sitio' | 'olt' | 'pon' | 'elemento' | 'sin_ubicar'; nombre: string; subtipo?: string; estado?: string | null
  ocupacion?: Ocupacion & { en_linea?: number; clientes?: number; hijos?: number }
  meta?: Record<string, unknown>; hijos: Nodo[]
}
const peor = (a: Nivel, b: Nivel): Nivel => { const o: Nivel[] = ['sin_dato', 'ok', 'alto', 'critico', 'lleno']; return o.indexOf(a) >= o.indexOf(b) ? a : b }

export function construirArbol(red: Red): { arbol: Nodo[]; resumen: Record<string, number>; criticos: { tipo: string; id: string; nombre: string; padre: string | null; ocupacion: Ocupacion }[] } {
  const criticos: { tipo: string; id: string; nombre: string; padre: string | null; ocupacion: Ocupacion }[] = []
  const nodoElemento = (e: Elemento, padre: string | null, vistos = new Set<string>()): Nodo => {
    vistos.add(e.id)
    const u = usoElemento(red, e)
    if (['alto', 'critico', 'lleno'].includes(u.nivel)) criticos.push({ tipo: e.tipo, id: e.id, nombre: e.nombre, padre, ocupacion: u })
    return { id: e.id, tipo: 'elemento', nombre: e.nombre, subtipo: e.tipo, estado: e.activo ? 'activo' : 'inactivo', ocupacion: u, meta: { spliteo: e.spliteo, potencia: e.potencia, lat: e.lat, lng: e.lng },
      hijos: (red.hijosDe.get(e.id) ?? []).filter((h) => !vistos.has(h.id)).map((h) => nodoElemento(h, e.nombre, vistos)) }
  }
  const raices = red.elementos.filter((e) => !e.parent_id)
  const usados = new Set<string>()

  const nodoOlt = (o: Olt): Nodo => {
    // puertos = los registrados + los que solo aparecen porque tienen ONUs
    const claves = new Map<string, { f: number; s: number; p: number }>()
    for (const x of red.puertos.filter((x) => x.olt_id === o.id)) claves.set(`${x.frame}/${x.slot}/${x.port}`, { f: x.frame, s: x.slot, p: x.port })
    for (const x of red.onts.filter((x) => x.olt_id === o.id)) claves.set(`${x.frame}/${x.slot}/${x.port}`, { f: x.frame, s: x.slot, p: x.port })
    const puertos = [...claves.values()].sort((a, b) => a.f - b.f || a.s - b.s || a.p - b.p)
    const hijos = puertos.map((k): Nodo => {
      const reg = red.puertos.find((x) => x.olt_id === o.id && x.frame === k.f && x.slot === k.s && x.port === k.p)
      const oc = ocupacionPon(red, o.id, k.f, k.s, k.p, reg?.capacidad)
      if (['alto', 'critico', 'lleno'].includes(oc.nivel)) criticos.push({ tipo: 'pon', id: clavePon(o.id, k.f, k.s, k.p), nombre: `PON ${k.f}/${k.s}/${k.p}`, padre: o.nombre, ocupacion: oc })
      const cabeceras = raices.filter((e) => e.olt_id === o.id && (e.pon_frame ?? 0) === k.f && e.pon_slot === k.s && e.pon_port === k.p)
      cabeceras.forEach((e) => usados.add(e.id))
      return { id: clavePon(o.id, k.f, k.s, k.p), tipo: 'pon', nombre: `PON ${k.f}/${k.s}/${k.p}`, estado: reg?.oper_state?.toLowerCase() ?? null, ocupacion: oc,
        meta: { frame: k.f, slot: k.s, port: k.p, modulo: reg?.modulo ?? null, tx_power_dbm: reg?.tx_power_dbm ?? null, registrado: !!reg }, hijos: cabeceras.map((e) => nodoElemento(e, `PON ${k.f}/${k.s}/${k.p}`)) }
    })
    const usadosOlt = hijos.reduce((a, h) => a + (h.ocupacion?.usados ?? 0), 0), capOlt = hijos.reduce((a, h) => a + (h.ocupacion?.capacidad ?? 0), 0)
    return { id: o.id, tipo: 'olt', nombre: o.nombre, subtipo: o.brand, estado: o.last_test_ok === false ? 'offline' : o.last_test_ok ? 'online' : null, ocupacion: ocupacion(usadosOlt, capOlt || null),
      meta: { host: o.host, rack: o.rack, puertos: hijos.length, lat: o.lat, lng: o.lng }, hijos }
  }

  const arbol: Nodo[] = red.sitios.map((s): Nodo => {
    const olts = red.olts.filter((o) => o.sitio_id === s.id).map(nodoOlt)
    const sueltos = raices.filter((e) => e.sitio_id === s.id && !e.olt_id).map((e) => { usados.add(e.id); return nodoElemento(e, s.nombre) })
    return { id: s.id, tipo: 'sitio', nombre: s.nombre, subtipo: s.tipo, meta: { direccion: s.direccion, lat: s.lat, lng: s.lng }, hijos: [...olts, ...sueltos] }
  })
  const sitiadas = new Set(red.olts.filter((o) => o.sitio_id && red.sitios.some((s) => s.id === o.sitio_id)).map((o) => o.id))
  const oltsLibres = red.olts.filter((o) => !sitiadas.has(o.id)).map(nodoOlt)
  const sinUbicar = raices.filter((e) => !usados.has(e.id)).map((e) => nodoElemento(e, null))
  if (oltsLibres.length) arbol.push({ id: 'sin-sitio', tipo: 'sin_ubicar', nombre: 'OLT sin sitio asignado', hijos: oltsLibres })
  if (sinUbicar.length) arbol.push({ id: 'sin-pon', tipo: 'sin_ubicar', nombre: 'Elementos sin conectar a un puerto PON', hijos: sinUbicar })

  const naps = red.elementos.filter((e) => e.tipo === 'caja_nap')
  const clientesEnNap = red.contratos.filter((c) => c.nap_id).length
  const resumen = {
    sitios: red.sitios.length, olts: red.olts.length, puertos_pon: red.puertos.length, onus: red.onts.length,
    splitters: red.elementos.filter((e) => e.tipo === 'splitter').length, naps: naps.length,
    puertos_nap_totales: naps.reduce((a, e) => a + (e.capacidad_puertos ?? 0), 0), clientes_en_nap: clientesEnNap,
    clientes_sin_nap: red.contratos.filter((c) => !c.nap_id && c.olt_device_id).length, criticos: criticos.length,
  }
  criticos.sort((a, b) => (b.ocupacion.pct ?? 0) - (a.ocupacion.pct ?? 0))
  void peor
  return { arbol, resumen, criticos: criticos.slice(0, 30) }
}

// ---------------- Impacto: ¿qué clientes/ONUs dependen de…? ----------------
export interface FilaImpacto {
  contrato_id: string | null; numero: string | null; cliente_id: string | null; cliente: string | null; telefono: string | null; estado_contrato: string | null
  serial: string | null; estado_onu: string | null; rx: number | null; olt: string | null; posicion: string | null; nap: string | null; nap_puerto: number | null
}
export async function impacto(t: string, tipo: string, id: string) {
  const red = await cargarRed(t)
  const contratos = new Map<string, ContratoNap>()
  const ontsEnAlcance: OntFila[] = []
  const addPon = (oltId: string, f: number, s: number, p: number) => {
    ontsEnAlcance.push(...red.onts.filter((o) => o.olt_id === oltId && o.frame === f && o.slot === s && o.port === p))
    for (const c of red.contratos) if (c.olt_device_id === oltId && c.olt_frame === f && c.olt_slot === s && c.olt_port === p) contratos.set(c.id, c)
  }
  const addElemento = (raizId: string) => {
    const ids = new Set(descendientes(red, raizId).map((e) => e.id))
    for (const c of red.contratos) if (c.nap_id && ids.has(c.nap_id)) contratos.set(c.id, c)
  }
  const porOlt = (oltId: string) => { ontsEnAlcance.push(...red.onts.filter((o) => o.olt_id === oltId)); for (const c of red.contratos) if (c.olt_device_id === oltId) contratos.set(c.id, c) }

  let titulo = ''
  if (tipo === 'elemento') { const e = red.porId.get(id); if (!e) throw new HttpError(404, 'Elemento no encontrado'); titulo = e.nombre; addElemento(id) }
  else if (tipo === 'pon') {
    const [oltId, f, s, p] = id.split(':'); const o = red.olts.find((x) => x.id === oltId); if (!o) throw new HttpError(404, 'OLT no encontrada')
    titulo = `${o.nombre} · PON ${f}/${s}/${p}`; addPon(oltId!, Number(f), Number(s), Number(p))
    for (const e of red.elementos.filter((x) => !x.parent_id && x.olt_id === oltId && (x.pon_frame ?? 0) === Number(f) && x.pon_slot === Number(s) && x.pon_port === Number(p))) addElemento(e.id)
  } else if (tipo === 'olt') { const o = red.olts.find((x) => x.id === id); if (!o) throw new HttpError(404, 'OLT no encontrada'); titulo = o.nombre; porOlt(id) }
  else if (tipo === 'sitio') {
    const s = red.sitios.find((x) => x.id === id); if (!s) throw new HttpError(404, 'Sitio no encontrado'); titulo = s.nombre
    for (const o of red.olts.filter((x) => x.sitio_id === id)) porOlt(o.id)
    for (const e of red.elementos.filter((x) => !x.parent_id && x.sitio_id === id)) addElemento(e.id)
  } else throw new HttpError(400, 'Tipo inválido')

  const ids = [...new Set([...contratos.values()].map((c) => c.cliente_id))]
  const clientes = new Map<string, { nombre_completo: string; telefono: string | null }>()
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('clientes').select('id, nombre_completo, telefono').eq('tenant_id', t).in('id', ids.slice(i, i + 200))
    for (const c of data ?? []) clientes.set(c.id, c)
  }
  const nombreOlt = new Map(red.olts.map((o) => [o.id, o.nombre]))
  const ontDeContrato = (c: ContratoNap) => red.onts.find((o) => o.olt_id === c.olt_device_id && o.frame === c.olt_frame && o.slot === c.olt_slot && o.port === c.olt_port && o.ont_ref === c.olt_ont_id)
  const usadas = new Set<OntFila>()
  const filas: FilaImpacto[] = [...contratos.values()].map((c) => {
    const o = ontDeContrato(c); if (o) usadas.add(o)
    const cli = clientes.get(c.cliente_id)
    return { contrato_id: c.id, numero: c.numero, cliente_id: c.cliente_id, cliente: cli?.nombre_completo ?? null, telefono: cli?.telefono ?? null, estado_contrato: c.estado,
      serial: o?.serial ?? null, estado_onu: o?.run_state ?? null, rx: o?.rx ?? null, olt: c.olt_device_id ? nombreOlt.get(c.olt_device_id) ?? null : null,
      posicion: c.olt_device_id ? `${c.olt_frame}/${c.olt_slot}/${c.olt_port} · ${c.olt_ont_id}` : null, nap: c.nap_id ? red.porId.get(c.nap_id)?.nombre ?? null : null, nap_puerto: c.nap_puerto }
  })
  const sinContrato: FilaImpacto[] = [...new Set(ontsEnAlcance)].filter((o) => !usadas.has(o)).map((o) => ({
    contrato_id: null, numero: null, cliente_id: null, cliente: o.descripcion, telefono: null, estado_contrato: null, serial: o.serial, estado_onu: o.run_state, rx: o.rx,
    olt: nombreOlt.get(o.olt_id) ?? null, posicion: `${o.frame}/${o.slot}/${o.port} · ${o.ont_ref}`, nap: null, nap_puerto: null }))
  const enLinea = (r: FilaImpacto) => r.estado_onu === 'online'
  return {
    titulo, tipo,
    resumen: { clientes: filas.length, onus_sin_contrato: sinContrato.length, onus_en_linea: [...filas, ...sinContrato].filter(enLinea).length, onus_fuera_de_linea: [...filas, ...sinContrato].filter((r) => r.estado_onu === 'offline').length, contratos_activos: filas.filter((r) => r.estado_contrato === 'activo').length },
    clientes: filas.sort((a, b) => (a.nap ?? '').localeCompare(b.nap ?? '') || (a.nap_puerto ?? 0) - (b.nap_puerto ?? 0) || (a.cliente ?? '').localeCompare(b.cliente ?? '')),
    onus_sin_contrato: sinContrato.slice(0, 500),
  }
}

// ---------------- Cupo del puerto PON al registrar ----------------
/** Ocupación del puerto PON sin lanzar errores (para mostrarla mientras se registra). */
export async function cupoPon(t: string, oltId: string, f: number, s: number, p: number) {
  const [{ data: reg }, onts] = await Promise.all([
    db.from('olt_puertos_pon').select('capacidad').eq('tenant_id', t).eq('olt_id', oltId).eq('frame', f).eq('slot', s).eq('port', p).maybeSingle(),
    leerOnts(t, oltId),
  ])
  const usados = onts.filter((o) => o.frame === f && o.slot === s && o.port === p).length
  const oc = ocupacion(usados, reg?.capacidad ?? 128)
  return { ...oc, advertencia: oc.nivel === 'alto' || oc.nivel === 'critico' ? `El puerto PON ${f}/${s}/${p} está al ${oc.pct} % (${oc.usados} de ${oc.capacidad}).` : null }
}
/** Bloquea con 409 si el puerto PON ya está lleno; devuelve la ocupación (con `advertencia` desde 70 %). */
export async function exigirCupoPon(t: string, oltId: string, f: number, s: number, p: number) {
  const oc = await cupoPon(t, oltId, f, s, p)
  if (oc.nivel === 'lleno') throw new HttpError(409, `El puerto PON ${f}/${s}/${p} está lleno (${oc.usados} de ${oc.capacidad} ONUs). Elige otro puerto o aumenta su capacidad en Infraestructura.`)
  return oc
}

/** Traduce los errores de la base (triggers de integridad, llaves foráneas) a mensajes claros. */
export function errorBd(e: { code?: string; message: string }): HttpError {
  if (e.code === 'P0001') return new HttpError(409, e.message)
  if (e.code === '23503') return new HttpError(409, 'No se puede borrar: tiene elementos, rutas o clientes asociados. Quítalos o muévelos primero.')
  if (e.code === '23505') return new HttpError(409, 'Ya existe un registro con esos datos (o ese puerto ya está ocupado)')
  if (e.code === '23514') return new HttpError(400, 'Algún valor está fuera de rango')
  return new HttpError(500, e.message)
}

/** Mapa de puertos de un splitter/NAP: qué cliente ocupa cada número y cuál es el siguiente libre. */
export async function mapaPuertos(t: string, e: Elemento) {
  const { data } = await db.from('contratos').select('id, numero, estado, nap_puerto, clientes(id, nombre_completo)').eq('tenant_id', t).eq('nap_id', e.id).order('nap_puerto')
  const hijos = await leerTodo<{ id: string; nombre: string; tipo: string }>('infra_elementos', 'id, nombre, tipo', t, (q) => q.eq('parent_id', e.id))
  const ocup = new Map((data ?? []).map((c) => [c.nap_puerto, c]))
  const cap = e.capacidad_puertos
  const puertos = cap ? Array.from({ length: cap }, (_, i) => { const c = ocup.get(i + 1) as any; return { puerto: i + 1, contrato: c ? { id: c.id, numero: c.numero, estado: c.estado, cliente: c.clientes ?? null } : null } }) : []
  const siguiente = puertos.find((x) => !x.contrato)?.puerto ?? null
  const oc = ocupacion((data?.length ?? 0) + hijos.length, cap)
  return { ...oc, clientes: data?.length ?? 0, hijos, puertos, siguiente_libre: oc.libres ? siguiente : null }
}
