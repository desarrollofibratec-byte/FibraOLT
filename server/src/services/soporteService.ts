// Lógica de agenda de soporte, COMPARTIDA por el panel y el bot de WhatsApp (nunca se duplica).
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'

export const HORA_INICIO = 8
export const HORA_FIN = 19 // último bloque que EMPIEZA (19:00–20:00)
const TZ = process.env.APP_TZ ?? 'America/Mexico_City'

export interface SlotDisponible { fecha: string; hora: number }
export interface Problema { id: string; titulo: string; descripcion_cliente: string; solucion_autogestionable: string | null; requiere_visita: boolean; orden: number }

/** "Ahora" en la zona horaria del negocio: fecha ISO (YYYY-MM-DD) y hora entera. */
export function ahoraLocal(d = new Date()): { fecha: string; hora: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]))
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour) }
}
const sumarDias = (fecha: string, n: number) => { const d = new Date(`${fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

export async function listarProblemasActivos(tenantId: string): Promise<Problema[]> {
  const { data, error } = await db.from('soporte_problemas').select('id, titulo, descripcion_cliente, solucion_autogestionable, requiere_visita, orden').eq('tenant_id', tenantId).eq('activo', true).order('orden').order('titulo')
  if (error) throw new HttpError(500, error.message)
  return data ?? []
}

async function gruposActivos(tenantId: string): Promise<string[]> {
  const { data, error } = await db.from('soporte_grupos').select('id').eq('tenant_id', tenantId).eq('activo', true).order('nombre')
  if (error) throw new HttpError(500, error.message)
  return (data ?? []).map((g) => g.id)
}

/** Primeros `cantidad` bloques con cupo (capacidad del bloque = grupos activos). No ofrece bloques que ya pasaron hoy. */
export async function proximosSlotsDisponibles(tenantId: string, cantidad = 8, maxDias = 14): Promise<SlotDisponible[]> {
  const grupos = await gruposActivos(tenantId)
  if (!grupos.length) return []
  const ahora = ahoraLocal()
  const hasta = sumarDias(ahora.fecha, maxDias)
  const { data, error } = await db.from('soporte_tickets').select('fecha_visita, hora_visita').eq('tenant_id', tenantId).eq('estado', 'agendado').gte('fecha_visita', ahora.fecha).lte('fecha_visita', hasta)
  if (error) throw new HttpError(500, error.message)
  const ocupados = new Map<string, number>()
  for (const t of data ?? []) { const k = `${t.fecha_visita}/${t.hora_visita}`; ocupados.set(k, (ocupados.get(k) ?? 0) + 1) }
  const out: SlotDisponible[] = []
  for (let i = 0; i <= maxDias && out.length < cantidad; i++) {
    const fecha = sumarDias(ahora.fecha, i)
    for (let hora = HORA_INICIO; hora <= HORA_FIN && out.length < cantidad; hora++) {
      if (i === 0 && hora <= ahora.hora) continue // el bloque en curso ya no es agendable
      if ((ocupados.get(`${fecha}/${hora}`) ?? 0) < grupos.length) out.push({ fecha, hora })
    }
  }
  return out
}

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
export function etiquetaSlot(s: SlotDisponible): string {
  const d = new Date(`${s.fecha}T12:00:00Z`)
  const hh = (h: number) => `${String(h).padStart(2, '0')}:00`
  return `${DIAS[d.getUTCDay()]} ${s.fecha.slice(8, 10)}/${s.fecha.slice(5, 7)} — ${hh(s.hora)} a ${hh(s.hora + 1)}`
}

export interface NuevoTicket { tenantId: string; clienteId?: string | null; contratoId?: string | null; problemaId?: string | null; problemaTitulo?: string | null; canal: 'whatsapp' | 'panel'; telefono?: string | null; notas?: string | null }
export async function crearTicket(i: NuevoTicket) {
  const { data, error } = await db.from('soporte_tickets').insert({ tenant_id: i.tenantId, cliente_id: i.clienteId ?? null, contrato_id: i.contratoId ?? null, problema_id: i.problemaId ?? null, problema_titulo: i.problemaTitulo ?? null, canal: i.canal, telefono: i.telefono ?? null, notas: i.notas ?? null }).select('*').single()
  if (error) throw new HttpError(500, error.message)
  return data
}

export async function marcarResueltoAutogestion(tenantId: string, ticketId: string) {
  const now = new Date().toISOString()
  const { error } = await db.from('soporte_tickets').update({ estado: 'resuelto_autogestion', resuelto_at: now, updated_at: now }).eq('tenant_id', tenantId).eq('id', ticketId)
  if (error) throw new HttpError(500, error.message)
}

/**
 * Agenda la visita asignando el primer grupo activo libre en ese bloque. El índice único de la base impide que dos
 * peticiones simultáneas tomen el mismo (grupo, fecha, hora): si pierde la carrera, prueba con el siguiente grupo.
 */
export async function agendarVisita(tenantId: string, ticketId: string, fecha: string, hora: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isInteger(hora) || hora < HORA_INICIO || hora > HORA_FIN) throw new HttpError(400, 'Fecha u hora inválida')
  const ahora = ahoraLocal()
  if (fecha < ahora.fecha || (fecha === ahora.fecha && hora <= ahora.hora)) throw new HttpError(400, 'Ese horario ya pasó')
  const { data: ticket } = await db.from('soporte_tickets').select('id, estado').eq('tenant_id', tenantId).eq('id', ticketId).maybeSingle()
  if (!ticket) throw new HttpError(404, 'Ticket no encontrado')
  if (['resuelto', 'resuelto_autogestion', 'cancelado'].includes(ticket.estado)) throw new HttpError(409, 'El ticket ya está cerrado')
  const grupos = await gruposActivos(tenantId)
  const { data: ocup } = await db.from('soporte_tickets').select('grupo_id').eq('tenant_id', tenantId).eq('estado', 'agendado').eq('fecha_visita', fecha).eq('hora_visita', hora).neq('id', ticketId)
  const usados = new Set((ocup ?? []).map((o) => o.grupo_id))
  for (const g of grupos.filter((x) => !usados.has(x))) {
    const { data, error } = await db.from('soporte_tickets').update({ estado: 'agendado', grupo_id: g, fecha_visita: fecha, hora_visita: hora, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', ticketId).select('*, soporte_grupos(nombre)').single()
    if (!error) return data
    if (error.code !== '23505') throw new HttpError(500, error.message) // 23505 = otro tomó ese grupo en el mismo instante
  }
  throw new HttpError(409, 'Ese horario ya no tiene cupo disponible')
}
