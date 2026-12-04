// Máquina de estados del bot de WhatsApp. No conoce Baileys: recibe el mensaje y una función `enviar`, así se prueba sin WhatsApp.
// El cliente se identifica SOLO por el número desde el que escribe (nunca por nombre o contrato tecleados).
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError } from '../lib/errors.ts'
import { enServidor } from '../lib/acs-servidores.ts'
import { cambiarWifi, validarWifi } from '../lib/wifi.ts'
import { agendarVisita, crearTicket, etiquetaSlot, listarProblemasActivos, marcarResueltoAutogestion, proximosSlotsDisponibles, type Problema, type SlotDisponible } from './soporteService.ts'

export interface Entrante { tenantId: string; telefono: string; texto: string; waId?: string | null }
type Enviar = (texto: string) => Promise<void>
interface Cliente { id: string; nombre_completo: string }
interface Datos { ticketId?: string; problemas?: string[]; slots?: SlotDisponible[]; ssid?: string | null; conClave?: boolean }

// La clave WiFi nunca va a la base de datos: vive solo en memoria unos minutos, mientras el cliente confirma.
const claves = new Map<string, { password: string; exp: number }>()
const CLAVE_TTL_MS = 10 * 60_000
const claveKey = (t: string, tel: string) => `${t}/${tel}`
function tomarClave(t: string, tel: string): string | null { const c = claves.get(claveKey(t, tel)); return c && c.exp > Date.now() ? c.password : null }

const INACTIVIDAD_MS = 30 * 60_000
const MAX_TEXTO = 500

export const MENU = `¡Hola! 👋 Soy el asistente virtual. ¿En qué te ayudo?

1️⃣ Consultar mi plan
2️⃣ Reportar una falla
3️⃣ Hablar con un asesor
4️⃣ Cambiar nombre o clave del WiFi

Responde con el número de la opción. En cualquier momento escribe *0* para volver a este menú.`

const digitos = (s: string) => s.replace(/\D/g, '')
/** México: se comparan los últimos 10 dígitos (ignora +52, 521, espacios y guiones). */
export function mismoTelefono(a: string, b: string): boolean {
  const da = digitos(a), db_ = digitos(b)
  return da.length >= 10 && db_.length >= 10 && da.slice(-10) === db_.slice(-10)
}

/** Cliente dueño del número. Si el número está en más de un cliente no se adivina: se trata como no identificado. */
export async function buscarCliente(tenantId: string, telefono: string): Promise<Cliente | null> {
  const d = digitos(telefono).slice(-10)
  if (d.length < 10) return null
  const { data } = await db.from('clientes').select('id, nombre_completo, telefono, telefono2').eq('tenant_id', tenantId).or(`telefono.like.%${d},telefono2.like.%${d}`).limit(5)
  const m = (data ?? []).filter((c) => (c.telefono && mismoTelefono(c.telefono, telefono)) || (c.telefono2 && mismoTelefono(c.telefono2, telefono)))
  return m.length === 1 ? { id: m[0]!.id, nombre_completo: m[0]!.nombre_completo } : null
}

async function contratoReciente(tenantId: string, clienteId: string) {
  const { data } = await db.from('contratos').select('id, numero, estado, planes(nombre, precio_mensual, velocidad_bajada_mbps, velocidad_subida_mbps)').eq('tenant_id', tenantId).eq('cliente_id', clienteId).neq('estado', 'finalizado').order('created_at', { ascending: false }).limit(1).maybeSingle()
  return data as unknown as { id: string; numero: string; estado: string; planes: { nombre: string; precio_mensual: number; velocidad_bajada_mbps: number; velocidad_subida_mbps: number } | null } | null
}

async function guardarConv(tenantId: string, telefono: string, estado: string, datos: Datos, clienteId: string | null, requiereAtencion?: boolean) {
  const fila: Record<string, unknown> = { tenant_id: tenantId, telefono, estado, datos, cliente_id: clienteId, actualizado_at: new Date().toISOString() }
  if (requiereAtencion !== undefined) fila.requiere_atencion = requiereAtencion
  await db.from('whatsapp_conversaciones').upsert(fila, { onConflict: 'tenant_id,telefono' })
}

const textoProblemas = (ps: Problema[]) => `Elige el problema que tienes:\n\n${ps.map((p, i) => `${i + 1}. ${p.titulo}`).join('\n')}\n\nResponde con el número. Escribe *0* para volver al menú.`
const textoSlots = (ss: SlotDisponible[]) => `Estos son los próximos horarios disponibles para la visita técnica:\n\n${ss.map((s, i) => `${i + 1}. ${etiquetaSlot(s)}`).join('\n')}\n\nResponde con el número del horario. Escribe *0* para volver al menú.`

/** Registra el mensaje. Devuelve false si ya se había procesado (WhatsApp/Baileys pueden entregarlo dos veces). */
export async function registrarEntrante(m: Entrante): Promise<boolean> {
  // La clave WiFi que escribe el cliente nunca se guarda en el historial
  const { data: conv } = await db.from('whatsapp_conversaciones').select('estado').eq('tenant_id', m.tenantId).eq('telefono', m.telefono).maybeSingle()
  const texto = conv?.estado === 'wifi_clave' && m.texto.trim() !== '-' && m.texto.trim() !== '0' ? '[clave oculta]' : m.texto.slice(0, 2000)
  const { error } = await db.from('whatsapp_mensajes').insert({ tenant_id: m.tenantId, telefono: m.telefono, direccion: 'entrante', texto, wa_message_id: m.waId ?? null })
  if (error?.code === '23505') return false
  return true
}

export async function manejarMensajeEntrante(m: Entrante, enviarCrudo: Enviar): Promise<void> {
  const t = m.tenantId, tel = m.telefono
  const enviar: Enviar = async (txt) => {
    await enviarCrudo(txt)
    await db.from('whatsapp_mensajes').insert({ tenant_id: t, telefono: tel, direccion: 'saliente', texto: txt.slice(0, 2000) })
  }
  const texto = m.texto.trim().slice(0, MAX_TEXTO)

  const { data: conv } = await db.from('whatsapp_conversaciones').select('estado, datos, actualizado_at').eq('tenant_id', t).eq('telefono', tel).maybeSingle()
  const caducada = !conv || Date.now() - new Date(conv.actualizado_at).getTime() > INACTIVIDAD_MS
  let estado = caducada ? 'menu' : conv.estado
  const datos: Datos = caducada ? {} : ((conv.datos ?? {}) as Datos)

  const cliente = await buscarCliente(t, tel) // una sola vez por mensaje
  const cid = cliente?.id ?? null
  const guardar = (e: string, d: Datos = {}, atencion?: boolean) => guardarConv(t, tel, e, d, cid, atencion)
  const volverMenu = async (prefijo = '') => { await guardar('menu', {}); await enviar(prefijo ? `${prefijo}\n\n${MENU}` : MENU) }

  // Comando universal
  if (texto === '0') { claves.delete(claveKey(t, tel)); return volverMenu() }

  const sinServicio = async () => {
    await guardar('menu', {}, true) // queda en la bandeja del panel como contacto comercial
    await enviar('No encontramos ningún servicio activo registrado con este número de WhatsApp. En un momento un asesor comercial te contactará para ayudarte a contratar un plan.')
  }

  try {
    // ----- Estados a media conversación -----
    if (estado === 'problema_soporte') {
      const ps = (datos.problemas ?? [])
      const i = /^\d+$/.test(texto) ? Number(texto) - 1 : -1
      if (i < 0 || i >= ps.length) return void (await enviar(`Opción no válida. Responde con un número del 1 al ${ps.length}, o 0 para el menú.`))
      const problema = (await listarProblemasActivos(t)).find((p) => p.id === ps[i])
      if (!problema || !cliente) return volverMenu('Ese problema ya no está disponible.')
      const k = await contratoReciente(t, cliente.id)
      const ticket = await crearTicket({ tenantId: t, clienteId: cliente.id, contratoId: k?.id ?? null, problemaId: problema.id, problemaTitulo: problema.titulo, canal: 'whatsapp', telefono: tel })
      if (problema.solucion_autogestionable) {
        await guardar('confirmacion_solucion_soporte', { ticketId: ticket.id })
        return void (await enviar(`${problema.descripcion_cliente}\n\n💡 ${problema.solucion_autogestionable}\n\n¿Se solucionó? Responde *SI* o *NO*.`))
      }
      await enviar(`${problema.descripcion_cliente}\n\nVamos a coordinar una visita técnica.`)
      return ofrecerHorarios(t, tel, ticket.id, guardar, enviar, volverMenu)
    }

    if (estado === 'confirmacion_solucion_soporte') {
      const r = texto.toLowerCase().replace(/[¡!.\s]/g, '')
      if (!datos.ticketId) return volverMenu()
      if (['si', 'sí', 's'].includes(r)) {
        await marcarResueltoAutogestion(t, datos.ticketId)
        return volverMenu('¡Qué bueno que se solucionó! 🎉 Dejamos tu reporte como resuelto.')
      }
      if (['no', 'n'].includes(r)) return ofrecerHorarios(t, tel, datos.ticketId, guardar, enviar, volverMenu)
      return void (await enviar('Responde *SI* si se solucionó o *NO* para agendar una visita técnica.'))
    }

    if (estado === 'slot_visita_soporte') {
      const ss = datos.slots ?? []
      const i = /^\d+$/.test(texto) ? Number(texto) - 1 : -1
      if (i < 0 || i >= ss.length) return void (await enviar(`Opción no válida. Responde con un número del 1 al ${ss.length}, o 0 para el menú.`))
      try {
        const r = await agendarVisita(t, datos.ticketId!, ss[i]!.fecha, ss[i]!.hora) as { soporte_grupos?: { nombre?: string } | null }
        return volverMenu(`✅ Visita agendada: *${etiquetaSlot(ss[i]!)}*${r.soporte_grupos?.nombre ? ` (${r.soporte_grupos.nombre})` : ''}. Un técnico llegará en ese horario.`)
      } catch (e) {
        if (e instanceof HttpError && e.status === 409) { await enviar('Ese horario acaba de ocuparse. Te muestro los disponibles ahora:'); return ofrecerHorarios(t, tel, datos.ticketId!, guardar, enviar, volverMenu) }
        throw e
      }
    }

    if (estado === 'wifi_ssid') {
      if (texto === '-') datos.ssid = null
      else { try { validarWifi(texto, null) } catch (e) { return void (await enviar(`${(e as Error).message}. Escribe otro nombre, o *-* para no cambiarlo.`)) } datos.ssid = texto }
      await guardar('wifi_clave', datos)
      return void (await enviar('Ahora escribe la *nueva clave* del WiFi (8 a 63 caracteres), o *-* para no cambiarla.'))
    }
    if (estado === 'wifi_clave') {
      claves.delete(claveKey(t, tel))
      if (texto === '-') datos.conClave = false
      else { try { validarWifi(null, texto) } catch (e) { return void (await enviar(`${(e as Error).message}. Escribe otra clave, o *-* para no cambiarla.`)) } claves.set(claveKey(t, tel), { password: texto, exp: Date.now() + CLAVE_TTL_MS }); datos.conClave = true }
      if (datos.ssid == null && !datos.conClave) return volverMenu('No indicaste ningún cambio.')
      await guardar('wifi_confirmar', datos)
      return void (await enviar(`Vas a cambiar:\n${datos.ssid != null ? `• Nombre: *${datos.ssid}*\n` : ''}${datos.conClave ? '• Clave: (la que acabas de escribir)\n' : ''}\nEl equipo puede reiniciar el WiFi y desconectar tus dispositivos unos segundos. ¿Confirmas? *SI* / *NO*`))
    }
    if (estado === 'wifi_confirmar') {
      const r = texto.toLowerCase().replace(/[¡!.\s]/g, '')
      if (['no', 'n'].includes(r)) { claves.delete(claveKey(t, tel)); return volverMenu('Cancelado, no se hizo ningún cambio.') }
      if (!['si', 'sí', 's'].includes(r)) return void (await enviar('Responde *SI* para aplicar el cambio o *NO* para cancelar.'))
      const password = datos.conClave ? tomarClave(t, tel) : null
      claves.delete(claveKey(t, tel))
      if (datos.conClave && !password) return volverMenu('Pasó demasiado tiempo y por seguridad la clave se descartó. Vuelve a empezar con la opción 4.')
      return aplicarWifi(t, cliente, datos.ssid ?? null, password, volverMenu)
    }
    estado = 'menu'

    // ----- Menú -----
    if (!/^[1-4]$/.test(texto)) return volverMenu()

    if (texto === '3') { await guardar('menu', {}, true); return void (await enviar('Con gusto. Un asesor te contactará en este mismo chat en cuanto esté disponible. 🙌')) }
    if (!cliente) return sinServicio()

    if (texto === '1') {
      const k = await contratoReciente(t, cliente.id)
      if (!k?.planes) return volverMenu(`Hola ${cliente.nombre_completo.split(' ')[0]}. No encontramos un plan activo en tu contrato.`)
      const p = k.planes
      return volverMenu(`📋 *Tu plan*\n• Plan: ${p.nombre}\n• Velocidad: ${p.velocidad_bajada_mbps}/${p.velocidad_subida_mbps} Mbps\n• Mensualidad: $${Number(p.precio_mensual).toFixed(2)} MXN\n• Contrato ${k.numero}: ${k.estado}`)
    }
    if (texto === '2') {
      const ps = await listarProblemasActivos(t)
      if (!ps.length) return volverMenu('Por ahora no hay un catálogo de fallas disponible. Responde 3 para hablar con un asesor.')
      await guardar('problema_soporte', { problemas: ps.map((p) => p.id) })
      return void (await enviar(textoProblemas(ps)))
    }
    // texto === '4'
    const k = await contratoReciente(t, cliente.id)
    const dev = k ? (await db.from('tr069_devices').select('id').eq('tenant_id', t).eq('contrato_id', k.id).maybeSingle()).data : null
    if (!dev) return volverMenu('No tenemos tu equipo configurado para cambios remotos. Responde 3 y un asesor te ayuda.')
    await guardar('wifi_ssid', {})
    await enviar('Escribe el *nuevo nombre* del WiFi (máximo 32 caracteres), o *-* para no cambiarlo.')
  } catch (e) {
    console.error('[whatsapp-bot]', (e as Error).message)
    await guardar('menu', {}).catch(() => undefined)
    await enviarCrudo('Tuvimos un problema para atenderte. Intenta de nuevo en un momento o responde 3 para hablar con un asesor.').catch(() => undefined)
  }
}

async function ofrecerHorarios(t: string, tel: string, ticketId: string, guardar: (e: string, d?: Datos, a?: boolean) => Promise<void>, enviar: Enviar, volverMenu: (p?: string) => Promise<void>) {
  const slots = await proximosSlotsDisponibles(t, 8)
  if (!slots.length) { await db.from('soporte_tickets').update({ notas: 'Sin horarios disponibles al reportar' }).eq('id', ticketId).eq('tenant_id', t); await guardar('menu', {}, true); return void (await enviar('Por ahora no hay horarios disponibles. Dejamos tu reporte registrado y un asesor te contactará para coordinar la visita.')) }
  await guardar('slot_visita_soporte', { ticketId, slots })
  void tel; void volverMenu
  await enviar(textoSlots(slots))
}

async function aplicarWifi(t: string, cliente: Cliente | null, ssid: string | null, password: string | null, volverMenu: (p?: string) => Promise<void>) {
  if (!cliente) return volverMenu('No pudimos identificar tu servicio.')
  const k = await contratoReciente(t, cliente.id)
  const dev = k ? (await db.from('tr069_devices').select('genieacs_id, acs_id').eq('tenant_id', t).eq('contrato_id', k.id).maybeSingle()).data : null
  if (!dev) return volverMenu('No encontramos tu equipo para aplicar el cambio.')
  try {
    const r = await enServidor(dev.acs_id as string | null, () => cambiarWifi(dev.genieacs_id, ssid, password))
    return volverMenu(r.aplicada ? '✅ Listo, el cambio de WiFi se aplicó. Vuelve a conectar tus dispositivos con los nuevos datos.' : '⏳ El cambio quedó en cola: se aplicará en cuanto tu equipo se conecte (normalmente en unos minutos).')
  } catch (e) {
    console.error('[whatsapp-bot] wifi:', (e as Error).message)
    return volverMenu('No pudimos aplicar el cambio ahora mismo. Inténtalo más tarde o responde 3 para hablar con un asesor.')
  }
}
