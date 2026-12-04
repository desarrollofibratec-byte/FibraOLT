// Núcleo SSH compartido por Huawei / V-SOL / ZTE.
// UNA sola sesión de shell interactiva por operación; comandos en secuencia;
// se lee el buffer hasta detectar el prompt. Reglas aprendidas contra equipo real (04 §4.2, 05 §5.2):
//  - el ruido espontáneo del equipo se limpia ANTES de buscar el prompt
//  - timeout duro: nunca se deja una petición HTTP colgada
//  - NUNCA se envía "?" tras un comando completo (puede ejecutarlo)
import net from 'node:net'
import { Client } from 'ssh2'

/** Canal bidireccional común a SSH (stream del shell) y Telnet (socket filtrado). */
interface Canal {
  write(s: string): unknown
  on(ev: string, cb: (...a: never[]) => void): unknown
  stderr?: { on(ev: string, cb: (d: Buffer) => void): unknown }
}

const IAC = 255, DONT = 254, DO = 253, WONT = 252, WILL = 251, SB = 250, SE = 240

/** Filtra la negociación Telnet (IAC) y responde rechazando toda opción: solo se quiere texto plano. */
function crearFiltroTelnet(socket: net.Socket) {
  let resto: Buffer = Buffer.alloc(0)
  return (chunk: Buffer): Buffer => {
    const b = Buffer.concat([resto, chunk]); resto = Buffer.alloc(0)
    const out: number[] = []
    for (let i = 0; i < b.length; i++) {
      if (b[i] !== IAC) { out.push(b[i]!); continue }
      const cmd = b[i + 1]
      if (cmd === undefined) { resto = b.subarray(i); break }
      if (cmd === IAC) { out.push(IAC); i++; continue }
      if (cmd === DO || cmd === DONT || cmd === WILL || cmd === WONT) {
        const opt = b[i + 2]
        if (opt === undefined) { resto = b.subarray(i); break }
        if (cmd === DO) socket.write(Buffer.from([IAC, WONT, opt]))
        else if (cmd === WILL) socket.write(Buffer.from([IAC, DONT, opt]))
        i += 2; continue
      }
      if (cmd === SB) { // subnegociación: saltar hasta IAC SE
        let j = i + 2
        while (j < b.length - 1 && !(b[j] === IAC && b[j + 1] === SE)) j++
        if (j >= b.length - 1) { resto = b.subarray(i); break }
        i = j + 1; continue
      }
      i++ // otro comando de 2 bytes (NOP, etc.)
    }
    return Buffer.from(out)
  }
}

export interface Conexion {
  host: string
  port?: number
  username: string
  password: string
  /** Transporte: ssh (por defecto) o telnet (texto plano: solo en redes de gestión confiables) */
  protocol?: 'ssh' | 'telnet'
}

export interface ShellConfig {
  /** Regex que identifica el prompt al final del buffer */
  promptRe: RegExp
  /** Líneas de ruido asíncrono a descartar (logs espontáneos del equipo) */
  noise?: RegExp[]
  /** Timeout por comando (ms) */
  stepTimeoutMs?: number
  /** Timeout de conexión + banner inicial (ms) */
  connectTimeoutMs?: number
}

export interface Paso {
  /** Texto a enviar */
  send: string
  /** Si true, no se agrega \r (ej. Ctrl+Z) */
  raw?: boolean
  /** Prompt esperado distinto al normal (ej. /Password:\s*$/) */
  expect?: RegExp
  /** Timeout específico (ej. backups grandes) */
  timeoutMs?: number
}

export type PasoInput = string | Paso

export interface Resultado {
  comando: string
  salida: string
}

const MORE_RE = /-{2,}\s*More\s*(?:\(.*?\))?\s*-{2,}\s*$|--More--\s*$/i
const YN_RE = /\(y\/n\)\s*(?:\[[yn]\])?\s*:?\s*$/i
const CR_MENU_RE = /\{\s*<cr>[^}]*\}\s*:\s*$/i
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b[=>]|\r(?!\n)/g

function limpiar(buf: string, noise: RegExp[]): string {
  // El CLI real envía \r\n: se normaliza a \n para que los regex de parseo (con `.` y `$`) funcionen
  let t = buf.replace(/\r\n/g, '\n').replace(ANSI_RE, '')
  if (noise.length) {
    t = t.split('\n').filter((l) => !noise.some((n) => n.test(l))).join('\n')
  }
  return t
}

export const CTRL_Z = '\x1a'

/**
 * Abre la sesión, espera el primer prompt y ejecuta los pasos en orden.
 * Si un paso agota el timeout, cierra la conexión y lanza error (no cuelga).
 */
export function runShell(conn: Conexion, cfg: ShellConfig, pasos: PasoInput[]): Promise<Resultado[]> {
  const stepTimeout = cfg.stepTimeoutMs ?? 30_000
  const connectTimeout = cfg.connectTimeoutMs ?? 15_000
  const noise = cfg.noise ?? []

  return new Promise<Resultado[]>((resolve, reject) => {
    const client = new Client()
    const telnet = conn.protocol === 'telnet'
    const etiqueta = telnet ? 'Telnet' : 'SSH'
    let socket: net.Socket | null = null
    const resultados: Resultado[] = []
    let finished = false

    const done = (err?: Error) => {
      if (finished) return
      finished = true
      try { client.end() } catch { /* noop */ }
      try { socket?.destroy() } catch { /* noop */ }
      setTimeout(() => { try { client.destroy() } catch { /* noop */ } }, 500)
      if (err) reject(err)
      else resolve(resultados)
    }

    client.on('error', (e) => done(new Error(`SSH: ${e.message}`)))

    const iniciar = (stream: Canal) => {
      {
        let buffer = ''
        let waiter: { re: RegExp; resolve: (s: string) => void; reject: (e: Error) => void; timer: NodeJS.Timeout } | null = null
        let settleTimer: NodeJS.Timeout | null = null

        const evaluar = () => {
          if (!waiter) return
          let texto = limpiar(buffer, noise)
          // Respuestas automáticas a interacciones del CLI
          if (MORE_RE.test(texto)) { stream.write(' '); buffer = buffer.replace(/-{2,}\s*More[^\n]*$/i, ''); return }
          if (YN_RE.test(texto) && waiter.re !== YN_RE) { stream.write('y\r'); buffer += '\n'; return }
          if (CR_MENU_RE.test(texto)) { stream.write('\r'); buffer += '\n'; return }
          texto = texto.replace(/[ \t]+$/g, '')
          if (waiter.re.test(texto)) {
            // idle settle: esperar a que no llegue más texto antes de resolver
            if (settleTimer) clearTimeout(settleTimer)
            settleTimer = setTimeout(() => {
              if (!waiter) return
              const w = waiter
              const final = limpiar(buffer, noise)
              if (w.re.test(final.replace(/[ \t]+$/g, ''))) {
                waiter = null
                clearTimeout(w.timer)
                w.resolve(final)
              }
            }, 150)
          }
        }

        stream.on('data', ((d: Buffer) => { buffer += d.toString('utf8'); evaluar() }) as never)
        stream.on('close', (() => { if (!finished) done(new Error(`${etiqueta}: la sesión se cerró inesperadamente`)) }) as never)
        stream.stderr?.on('data', (d: Buffer) => { buffer += d.toString('utf8'); evaluar() })

        const esperar = (re: RegExp, ms: number, comando: string) =>
          new Promise<string>((res, rej) => {
            const timer = setTimeout(() => {
              waiter = null
              rej(new Error(`Timeout (${ms} ms) esperando respuesta de la OLT al comando: ${comando || '(banner inicial)'}`))
            }, ms)
            waiter = { re, resolve: res, reject: rej, timer }
            evaluar()
          })

        ;(async () => {
          if (telnet) {
            // Telnet no autentica en el transporte: el equipo pide usuario y contraseña como texto
            await esperar(/(?:login|user\s*name|user)\s*:\s*$/i, connectTimeout, '(login)')
            buffer = ''; stream.write(conn.username + '\r')
            await esperar(/password\s*:\s*$/i, connectTimeout, '(password)')
            buffer = ''; stream.write(conn.password + '\r')
            // Puede haber rechazo en lugar de prompt
            const t0 = Date.now()
            while (!cfg.promptRe.test(limpiar(buffer, noise).replace(/[ \t]+$/g, ''))) {
              if (/incorrect|failed|denied|invalid/i.test(buffer)) throw new Error('Telnet: credenciales rechazadas por la OLT')
              if (Date.now() - t0 > connectTimeout) throw new Error('Timeout esperando el prompt tras el login Telnet')
              await new Promise((r) => setTimeout(r, 100))
            }
          }
          // Banner / primer prompt
          await esperar(cfg.promptRe, connectTimeout, '')
          for (const p of pasos) {
            const paso: Paso = typeof p === 'string' ? { send: p } : p
            buffer = ''
            stream.write(paso.raw ? paso.send : paso.send + '\r')
            const salida = await esperar(paso.expect ?? cfg.promptRe, paso.timeoutMs ?? stepTimeout, paso.send)
            // quita el eco del comando de la primera línea
            const lineas = salida.split('\n')
            if (lineas[0] && lineas[0].includes(paso.send.trim())) lineas.shift()
            resultados.push({ comando: paso.raw ? '<raw>' : paso.send, salida: lineas.join('\n').trim() })
          }
          done()
        })().catch((e) => done(e as Error))

        setTimeout(() => done(new Error(`Timeout global de la sesión ${etiqueta}`)), connectTimeout + pasos.length * (stepTimeout + 1000) + 5000)
      }
    }

    if (telnet) {
      const s = net.createConnection({ host: conn.host, port: conn.port ?? 23 })
      socket = s
      const filtrar = crearFiltroTelnet(s)
      s.setTimeout(connectTimeout, () => done(new Error(`Telnet: timeout de conexión (${connectTimeout} ms)`)))
      s.on('error', (e) => done(new Error(`Telnet: ${e.message}`)))
      s.once('connect', () => {
        s.setTimeout(0)
        const canal: Canal = {
          write: (x) => s.write(x),
          on: (ev, cb) => {
            if (ev === 'data') s.on('data', (d: Buffer) => { const f = filtrar(d); if (f.length) (cb as (b: Buffer) => void)(f) })
            else s.on(ev, cb as () => void)
          },
        }
        iniciar(canal)
      })
      return
    }

    client.on('ready', () => {
      client.shell({ term: 'vt100', cols: 220, rows: 500 }, (err, stream) => {
        if (err) return done(err)
        iniciar(stream as unknown as Canal)
      })
    })

    client.connect({
      host: conn.host,
      port: conn.port ?? 22,
      username: conn.username,
      password: conn.password,
      readyTimeout: cfg.connectTimeoutMs ?? 15_000,
      keepaliveInterval: 10_000,
      // Equipos de red antiguos suelen requerir algoritmos legacy
      algorithms: {
        kex: [
          'curve25519-sha256', 'curve25519-sha256@libssh.org', 'ecdh-sha2-nistp256', 'ecdh-sha2-nistp384',
          'diffie-hellman-group-exchange-sha256', 'diffie-hellman-group14-sha256', 'diffie-hellman-group14-sha1',
          'diffie-hellman-group-exchange-sha1', 'diffie-hellman-group1-sha1',
        ],
        cipher: ['aes128-ctr', 'aes192-ctr', 'aes256-ctr', 'aes128-gcm@openssh.com', 'aes256-gcm@openssh.com', 'aes128-cbc', 'aes192-cbc', 'aes256-cbc', '3des-cbc'],
        serverHostKey: ['ssh-ed25519', 'ecdsa-sha2-nistp256', 'rsa-sha2-512', 'rsa-sha2-256', 'ssh-rsa', 'ssh-dss'],
        hmac: ['hmac-sha2-256', 'hmac-sha2-512', 'hmac-sha1'],
      },
    })
  })
}

/** Busca líneas de error en la salida de comandos (criterio común; cada marca agrega el suyo). */
export function detectarFallo(resultados: Resultado[], patron: RegExp): string | null {
  for (const r of resultados) {
    const linea = r.salida.split('\n').find((l) => patron.test(l))
    if (linea) return `${r.comando}: ${linea.trim()}`
  }
  return null
}
