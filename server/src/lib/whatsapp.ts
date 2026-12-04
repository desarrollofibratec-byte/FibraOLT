// Conexión a WhatsApp con Baileys (protocolo WhatsApp Web) vinculada por QR al número del ISP. Un solo número para todo el tenant.
// La carpeta de sesión NUNCA se expone al frontend. Solo puede haber UN proceso conectado con ella (candado por PID).
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import makeWASocket, { DisconnectReason, makeCacheableSignalKeyStore, useMultiFileAuthState, type WASocket } from 'baileys'
import pino from 'pino'
import { env } from '../env.ts'
import { manejarMensajeEntrante, registrarEntrante } from '../services/whatsappBot.ts'

export type EstadoConexion = 'desconectado' | 'iniciando' | 'esperando_qr' | 'conectado'
const DIR = resolve(process.cwd(), 'server/.whatsapp-session')
const LOCK = resolve(DIR, '.lock')
const logger = pino({ level: process.env.WHATSAPP_LOG ?? 'silent' })

let sock: WASocket | null = null
let estado: EstadoConexion = 'desconectado'
let qr: string | null = null
let ultimoError: string | null = null
let deseado = false // true mientras el operador quiere el bot activo (reconecta solo)
let reintentos = 0
let timerReintento: ReturnType<typeof setTimeout> | undefined
// getMessage: Baileys lo pide para responder a los recibos de reintento; sin esto los mensajes quedan "esperando este mensaje"
const enviados = new Map<string, unknown>()
const cola = new Map<string, Promise<void>>() // una conversación a la vez: los mensajes de un mismo número se procesan en orden

export const estadoWhatsapp = () => ({ estado, qr, error: ultimoError, hay_sesion: existsSync(resolve(DIR, 'creds.json')) })

function pidVivo(pid: number): boolean { try { process.kill(pid, 0); return true } catch { return false } }
function tomarCandado(): boolean {
  mkdirSync(DIR, { recursive: true })
  if (existsSync(LOCK)) {
    const otro = Number(readFileSync(LOCK, 'utf8'))
    if (otro && otro !== process.pid && pidVivo(otro)) return false
  }
  writeFileSync(LOCK, String(process.pid))
  return true
}
const soltarCandado = () => { try { if (readFileSync(LOCK, 'utf8') === String(process.pid)) rmSync(LOCK) } catch { /* ya no existe */ } }
process.on('exit', soltarCandado)

const soloTelefono = (jid: string) => jid.split('@')[0]!.split(':')[0]!

function textoDe(m: NonNullable<Parameters<NonNullable<WASocket['ev']['on']>>[1]> | any): string {
  const c = m?.message
  return c?.conversation ?? c?.extendedTextMessage?.text ?? c?.buttonsResponseMessage?.selectedButtonId ?? c?.listResponseMessage?.singleSelectReply?.selectedRowId ?? ''
}

async function alRecibir(msg: any) {
  const key = msg.key
  if (!key || key.fromMe || !key.remoteJid) return
  const jid: string = key.remoteJid
  if (jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return // grupos y estados no se atienden
  const texto = textoDe(msg).trim()
  if (!texto) return
  // Los contactos con id anónimo (@lid) traen su número real en remoteJidAlt
  const real: string = key.remoteJidAlt && key.remoteJidAlt.endsWith('@s.whatsapp.net') ? key.remoteJidAlt : jid
  const telefono = soloTelefono(real)
  const previa = cola.get(telefono) ?? Promise.resolve()
  const actual = previa.then(async () => {
    const m = { tenantId: env.defaultTenantId, telefono, texto, waId: key.id ?? null }
    if (!(await registrarEntrante(m))) return // ya procesado
    await manejarMensajeEntrante(m, async (t) => {
      const r = await sock?.sendMessage(jid, { text: t })
      if (r?.key?.id && r.message) { enviados.set(r.key.id, r.message); if (enviados.size > 500) enviados.delete(enviados.keys().next().value!) }
    })
  }).catch((e) => console.error('[whatsapp] error procesando mensaje:', (e as Error).message))
  cola.set(telefono, actual)
  void actual.finally(() => { if (cola.get(telefono) === actual) cola.delete(telefono) })
}

export async function iniciarWhatsapp(): Promise<void> {
  if (sock || estado === 'iniciando') return
  deseado = true; ultimoError = null
  if (!tomarCandado()) { estado = 'desconectado'; ultimoError = 'Otro proceso del backend ya tiene abierta la sesión de WhatsApp. Cierra los procesos duplicados (solo puede haber uno).'; deseado = false; return }
  estado = 'iniciando'
  const { state, saveCreds } = await useMultiFileAuthState(DIR)
  const s = makeWASocket({
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger as never) }, // sin esto: errores "Bad MAC"
    logger: logger as never, printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false,
    getMessage: async (k) => (k.id ? (enviados.get(k.id) as never) : undefined),
  })
  sock = s
  s.ev.on('creds.update', saveCreds)
  s.ev.on('connection.update', (u) => {
    if (u.qr) { qr = u.qr; estado = 'esperando_qr' }
    if (u.connection === 'open') { estado = 'conectado'; qr = null; reintentos = 0; ultimoError = null }
    if (u.connection === 'close') {
      const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode
      sock = null; qr = null; estado = 'desconectado'
      if (code === DisconnectReason.loggedOut) { ultimoError = 'La sesión se cerró desde el teléfono. Vuelve a vincular el número escaneando un QR nuevo.'; limpiarSesion(); deseado = false; soltarCandado(); return }
      if (code === DisconnectReason.connectionReplaced) { ultimoError = 'La sesión se abrió en otro lugar (conexión reemplazada). No se reintenta para no entrar en conflicto.'; deseado = false; soltarCandado(); return }
      if (deseado) { // reconexión con espera creciente (máx. 60 s)
        const espera = Math.min(60_000, 2000 * 2 ** Math.min(reintentos++, 5))
        clearTimeout(timerReintento); timerReintento = setTimeout(() => { void iniciarWhatsapp().catch((e) => { ultimoError = (e as Error).message }) }, espera)
      }
    }
  })
  s.ev.on('messages.upsert', ({ messages, type }) => { if (type === 'notify') for (const m of messages) void alRecibir(m) })
}

function limpiarSesion() {
  try { for (const f of readdirSync(DIR)) if (f !== '.lock') rmSync(resolve(DIR, f), { recursive: true, force: true }) } catch { /* nada que limpiar */ }
}

export async function detenerWhatsapp(): Promise<void> {
  deseado = false; clearTimeout(timerReintento)
  try { sock?.end(undefined) } catch { /* ya cerrado */ }
  sock = null; qr = null; estado = 'desconectado'; soltarCandado()
}

/** Reinicia la conexión; con `borrarSesion` olvida las credenciales y pide un QR nuevo (la sesión ya no sirve, ej. dispositivo expulsado). */
export async function reiniciarWhatsapp(borrarSesion = false): Promise<void> {
  await detenerWhatsapp()
  if (borrarSesion) limpiarSesion()
  await iniciarWhatsapp()
}

/** Al arrancar el backend: solo se reconecta si ya hay una sesión vinculada (nunca muestra un QR por sorpresa). */
export function autoIniciarWhatsapp() {
  if (process.env.WHATSAPP_AUTOSTART === '0') return
  if (existsSync(resolve(DIR, 'creds.json'))) void iniciarWhatsapp().catch((e) => { ultimoError = (e as Error).message })
}
