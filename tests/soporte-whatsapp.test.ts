// Soporte + bot de WhatsApp contra la base real, con envío simulado. Todo lo que crea se borra al final.
import 'dotenv/config'
import { supabaseAdmin as db } from '../server/src/lib/supabase.ts'
import { env } from '../server/src/env.ts'
import { manejarMensajeEntrante, registrarEntrante, mismoTelefono, buscarCliente } from '../server/src/services/whatsappBot.ts'
import { agendarVisita, crearTicket, proximosSlotsDisponibles, etiquetaSlot, ahoraLocal } from '../server/src/services/soporteService.ts'

let fallos = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, ok ? '' : x); if (!ok) fallos++ }
const T = env.defaultTenantId
const TEL = '5599887766', TEL2 = '5511223344', TEL_DESCONOCIDO = '5500000001'

const salidas: string[] = []
let n = 0
async function di(tel: string, texto: string) {
  salidas.length = 0
  const m = { tenantId: T, telefono: tel, texto, waId: `TEST-${Date.now()}-${n++}` }
  if (await registrarEntrante(m)) await manejarMensajeEntrante(m, async (s) => { salidas.push(s) })
  return salidas.join('\n---\n')
}
const estadoConv = async (tel: string) => (await db.from('whatsapp_conversaciones').select('estado, requiere_atencion').eq('tenant_id', T).eq('telefono', tel).maybeSingle()).data

const creados = { clientes: [] as string[], tickets: [] as string[] }
try {
  // ---- utilidades ----
  t('mismoTelefono ignora +52/521/espacios', mismoTelefono('+52 1 55 9988 7766', '5599887766') && mismoTelefono('525599887766', '55-9988-7766') && !mismoTelefono('5599887766', '5599887767'))
  t('teléfono corto no coincide con nada', !mismoTelefono('12345', '12345'))
  const hoy = ahoraLocal(); t('ahoraLocal da fecha ISO y hora', /^\d{4}-\d{2}-\d{2}$/.test(hoy.fecha) && hoy.hora >= 0 && hoy.hora < 24)

  const { data: cli, error: e1 } = await db.from('clientes').insert({ tenant_id: T, nombre_completo: '__Test WhatsApp', telefono: TEL }).select('id').single()
  if (e1 || !cli) throw new Error('No se pudo crear el cliente de prueba: ' + e1?.message)
  creados.clientes.push(cli.id)
  const { data: dup } = await db.from('clientes').insert([{ tenant_id: T, nombre_completo: '__Dup A', telefono: TEL2 }, { tenant_id: T, nombre_completo: '__Dup B', telefono: TEL2 }]).select('id')
  creados.clientes.push(...(dup ?? []).map((d) => d.id))

  t('buscarCliente por los últimos 10 dígitos (con +52 1)', (await buscarCliente(T, '+5215599887766'))?.id === cli.id)
  t('número repetido en dos clientes: no se adivina', (await buscarCliente(T, TEL2)) === null)

  // ---- número desconocido: contacto comercial ----
  let r = await di(TEL_DESCONOCIDO, 'hola')
  t('mensaje cualquiera → menú', r.includes('1️⃣') && r.includes('Reportar una falla'), r)
  r = await di(TEL_DESCONOCIDO, '2')
  t('opción 2 sin cliente → "sin servicio" + asesor comercial, sin pedir datos', /No encontramos ningún servicio/.test(r) && /asesor comercial/.test(r) && !/nombre|contrato/i.test(r.replace('asesor comercial', '')), r)
  t('queda marcado para atención', (await estadoConv(TEL_DESCONOCIDO))?.requiere_atencion === true)
  r = await di(TEL_DESCONOCIDO, '1')
  t('opción 1 sin cliente también sin servicio', /No encontramos ningún servicio/.test(r))

  // ---- deduplicación ----
  const dupMsg = { tenantId: T, telefono: TEL, texto: 'hola', waId: 'TEST-DEDUP-1' }
  t('primer mensaje con ese id se procesa', (await registrarEntrante(dupMsg)) === true)
  t('el mismo wa_message_id se descarta (23505)', (await registrarEntrante(dupMsg)) === false)

  // ---- soporte: solución autogestionable ----
  r = await di(TEL, 'hola'); t('cliente conocido ve el menú', r.includes('1️⃣'))
  r = await di(TEL, '2'); t('lista los problemas activos', /1\. Router sin luces/.test(r) && /5\. Sin servicio total/.test(r), r)
  r = await di(TEL, '99'); t('opción inválida no rompe el flujo', /no válida/i.test(r) && (await estadoConv(TEL))?.estado === 'problema_soporte', r)
  r = await di(TEL, '1'); t('con solución autogestionable pregunta SI/NO', /¿Se solucionó\?/.test(r), r)
  r = await di(TEL, 'quizás'); t('respuesta ambigua se repregunta', /SI.*NO/.test(r), r)
  r = await di(TEL, 'SI')
  const tk1 = (await db.from('soporte_tickets').select('id, estado, canal, cliente_id').eq('tenant_id', T).eq('telefono', TEL).order('created_at', { ascending: false }).limit(1).single()).data!
  creados.tickets.push(tk1.id)
  t('SI cierra el ticket como resuelto por autogestión', tk1.estado === 'resuelto_autogestion' && tk1.canal === 'whatsapp' && tk1.cliente_id === cli.id && /solucionó/.test(r), r)

  // ---- soporte: sin autogestión → agenda ----
  await di(TEL, '2'); r = await di(TEL, '3')
  t('sin solución autogestionable ofrece horarios directo', /visita técnica/.test(r) && /1\. \w{3} \d\d\/\d\d — \d\d:00 a \d\d:00/.test(r), r)
  r = await di(TEL, '0'); t('"0" abandona el flujo a mitad', r.includes('1️⃣') && (await estadoConv(TEL))?.estado === 'menu')
  await di(TEL, '2'); await di(TEL, '3')
  const slotElegido = (await db.from('whatsapp_conversaciones').select('datos').eq('tenant_id', T).eq('telefono', TEL).single()).data!.datos.slots[0]
  r = await di(TEL, '1')
  t('elegir un horario agenda y confirma con grupo', /Visita agendada/.test(r) && /Grupo \d/.test(r), r)
  const ag = (await db.from('soporte_tickets').select('id, estado, grupo_id, fecha_visita, hora_visita').eq('tenant_id', T).eq('telefono', TEL).eq('estado', 'agendado')).data ?? []
  creados.tickets.push(...ag.map((x) => x.id))
  t('el ticket quedó agendado con grupo, fecha y hora', ag.length === 1 && !!ag[0]!.grupo_id && ag[0]!.fecha_visita === slotElegido.fecha && ag[0]!.hora_visita === slotElegido.hora, JSON.stringify(ag))
  // tickets huérfanos del flujo abortado con "0" (pendientes) también se limpian
  const pend = (await db.from('soporte_tickets').select('id').eq('tenant_id', T).eq('telefono', TEL)).data ?? []
  creados.tickets.push(...pend.map((x) => x.id))

  // ---- agenda: capacidad, carreras, horarios pasados ----
  const grupos = (await db.from('soporte_grupos').select('id').eq('tenant_id', T).eq('activo', true)).data ?? []
  const slots = await proximosSlotsDisponibles(T, 3)
  t('hay horarios y ninguno ya pasó hoy', slots.length === 3 && slots.every((s) => s.fecha > hoy.fecha || s.hora > hoy.hora), JSON.stringify(slots))
  t('etiqueta legible', /^\w{3} \d\d\/\d\d — \d\d:00 a \d\d:00$/.test(etiquetaSlot(slots[0]!)), etiquetaSlot(slots[0]!))
  const d10 = new Date(`${hoy.fecha}T12:00:00Z`); d10.setUTCDate(d10.getUTCDate() + 10)
  const objetivo = { fecha: d10.toISOString().slice(0, 10), hora: 10 } // un bloque lejano, sin otras citas
  const tickets = await Promise.all(Array.from({ length: grupos.length + 1 }, () => crearTicket({ tenantId: T, clienteId: cli.id, problemaTitulo: '__carrera', canal: 'panel' })))
  creados.tickets.push(...tickets.map((x) => x.id))
  const res = await Promise.allSettled(tickets.map((k) => agendarVisita(T, k.id, objetivo.fecha, objetivo.hora)))
  const ok = res.filter((x) => x.status === 'fulfilled').length
  const gruposUsados = new Set(res.flatMap((x) => (x.status === 'fulfilled' ? [(x.value as { grupo_id: string }).grupo_id] : [])))
  t(`${grupos.length + 1} peticiones simultáneas al mismo bloque: solo caben ${grupos.length}, sin grupos repetidos`, ok === grupos.length && gruposUsados.size === grupos.length, `ok=${ok} grupos=${gruposUsados.size}`)
  const rechazo = res.find((x) => x.status === 'rejected') as PromiseRejectedResult | undefined
  t('el que pierde recibe "sin cupo" (409)', (rechazo?.reason as { status?: number })?.status === 409, String(rechazo?.reason))
  const despues = await proximosSlotsDisponibles(T, 3)
  t('el bloque lleno deja de ofrecerse', !despues.some((s) => s.fecha === objetivo.fecha && s.hora === objetivo.hora))
  let pasado = ''; try { await agendarVisita(T, tickets[0]!.id, '2020-01-01', 9) } catch (e) { pasado = (e as Error).message }
  t('no se puede agendar en el pasado', /pasó/.test(pasado), pasado)
  let fuera = ''; try { await agendarVisita(T, tickets[0]!.id, objetivo.fecha, 7) } catch (e) { fuera = (e as Error).message }
  t('fuera del horario 8–20 se rechaza', /inválida/.test(fuera), fuera)

  // ---- plan, asesor, wifi ----
  r = await di(TEL, '1'); t('consultar plan sin plan activo responde con gracia', /plan|contrato/i.test(r), r)
  r = await di(TEL, '3'); t('opción 3 marca atención y avisa', /asesor/.test(r) && (await estadoConv(TEL))?.requiere_atencion === true, r)
  r = await di(TEL, '4'); t('cambiar WiFi sin equipo TR-069 no promete nada', /no tenemos tu equipo|asesor/i.test(r), r)

  // ---- la clave WiFi nunca se guarda en el historial ----
  await db.from('whatsapp_conversaciones').update({ estado: 'wifi_clave', datos: { ssid: 'MiRed' } }).eq('tenant_id', T).eq('telefono', TEL)
  await di(TEL, 'ClaveSecreta123')
  const hist = (await db.from('whatsapp_mensajes').select('texto').eq('tenant_id', T).eq('telefono', TEL).eq('direccion', 'entrante')).data ?? []
  t('la clave tecleada no queda en el historial', !hist.some((h) => /ClaveSecreta123/.test(h.texto ?? '')) && hist.some((h) => h.texto === '[clave oculta]'))
  t('tampoco queda en los datos de la conversación', !JSON.stringify((await db.from('whatsapp_conversaciones').select('datos').eq('tenant_id', T).eq('telefono', TEL).single()).data).includes('ClaveSecreta123'))
} finally {
  if (creados.tickets.length) await db.from('soporte_tickets').delete().in('id', creados.tickets)
  await db.from('soporte_tickets').delete().eq('tenant_id', T).eq('problema_titulo', '__carrera')
  await db.from('whatsapp_mensajes').delete().eq('tenant_id', T).in('telefono', [TEL, TEL2, TEL_DESCONOCIDO])
  await db.from('whatsapp_conversaciones').delete().eq('tenant_id', T).in('telefono', [TEL, TEL2, TEL_DESCONOCIDO])
  if (creados.clientes.length) await db.from('clientes').delete().in('id', creados.clientes)
}
process.exitCode = fallos ? 1 : 0
