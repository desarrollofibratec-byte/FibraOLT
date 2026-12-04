// MikroTik: túneles WireGuard (RouterOS 7). Interfaz-servidor + peers. API binaria, igual que el resto del módulo.
// Principios: (1) nada se escribe sin VISTA PREVIA y confirmación explícita; (2) todo lo creado lleva la marca `fibraolt-wg`
// y solo eso se puede borrar desde aquí (no se toca lo que el ingeniero ya tenía); (3) las llaves privadas de los clientes
// se muestran UNA vez y no se guardan; la privada del router nunca sale de él.
import { Hono, type Context } from 'hono'
import type { RouterOSAPI } from 'routeros'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError } from '../lib/errors.ts'
import { getMikrotik } from '../lib/mikrotik.ts'
import { conMikrotik, leer, type Fila } from '../mikrotik/client.ts'
import {
  MARCA, parseIp, numAIp, generarLlaves, generarPsk, parseCidr, cidrTexto, solapan, siguienteIp, parseListaCidr,
  validarNombre, validarPuerto, validarEndpointHost, validarComentario, construirConf, peerConectado, esLlaveWg, type Cidr,
} from '../mikrotik/wireguard.ts'

export const mikrotikWireguard = new Hono<{ Variables: AuthVars }>()
mikrotikWireguard.use('*', requireAuth)
mikrotikWireguard.use('*', requirePermiso('mikrotik'))

const creds = (c: Context<{ Variables: AuthVars }>) => getMikrotik(c.get('tenantId'), c.req.param('deviceId') ?? '')
const body = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) as Record<string, unknown>)
const idRos = (v: string, n = 'ID') => { if (!/^\*[0-9A-Fa-f]+$/.test(v)) throw new HttpError(400, `${n} inválido`); return v }
const gestionado = (f: Fila) => (f.comment ?? '').startsWith(MARCA)
const SECRETOS = ['private-key', 'preshared-key']
const sinSecretos = (f: Fila): Fila => { const o = { ...f }; for (const k of SECRETOS) delete o[k]; return o }
const sino = (v: unknown) => v === true || v === 'true' || v === 'yes'

/** Versión mayor de RouterOS (WireGuard solo existe desde la v7). */
async function versionRos(api: RouterOSAPI): Promise<{ texto: string; mayor: number }> {
  const r = (await leer(api, '/system/resource/print'))[0]
  const texto = r?.version ?? ''
  return { texto, mayor: Number(texto.match(/^(\d+)/)?.[1] ?? 0) }
}
const exigirV7 = async (api: RouterOSAPI) => {
  const v = await versionRos(api)
  if (v.mayor < 7) throw new HttpError(409, `Este router usa RouterOS ${v.texto || 'desconocido'}. WireGuard requiere la versión 7 o superior.`)
}

// ---------- Lectura ----------
mikrotikWireguard.get('/:deviceId', async (c) => {
  const mk = await creds(c)
  const r = await conMikrotik(mk, async (api) => {
    const ver = await versionRos(api)
    if (ver.mayor < 7) return { version: ver.texto, soportado: false, interfaces: [] as unknown[] }
    const [ifs, peers, dirs] = await Promise.all([
      leer(api, '/interface/wireguard/print'), leer(api, '/interface/wireguard/peers/print'), leer(api, '/ip/address/print'),
    ])
    return {
      version: ver.texto, soportado: true,
      interfaces: ifs.map((i) => ({
        ...sinSecretos(i),
        gestionada: gestionado(i),
        direccion: dirs.find((d) => d.interface === i.name)?.address ?? null,
        peers: peers.filter((p) => p.interface === i.name).map((p) => ({ ...sinSecretos(p), gestionado: gestionado(p), conectado: peerConectado(p['last-handshake']) })),
      })),
    }
  })
  return c.json({ ...r, endpoint_sugerido: mk.host })
})

// ---------- Planificación (compartida por la vista previa y la creación) ----------
interface PlanInterfaz { errores: string[]; avisos: string[]; pasos: string[]; datos?: { nombre: string; puerto: number; cidr: Cidr; abrirFw: boolean; antesDe: string | null } }

export async function planificar(api: RouterOSAPI, b: Record<string, unknown>): Promise<PlanInterfaz> {
  const errores: string[] = [], avisos: string[] = [], pasos: string[] = []
  const guard = <T>(fn: () => T): T | null => { try { return fn() } catch (e) { errores.push((e as Error).message); return null } }
  const nombre = guard(() => validarNombre(b.nombre, 'Nombre de la interfaz'))
  const puerto = guard(() => validarPuerto(b.puerto))
  const cidr = guard(() => parseCidr(String(b.direccion ?? ''), 'Dirección del túnel'))
  const abrirFw = b.abrir_firewall === undefined ? true : sino(b.abrir_firewall)
  if (errores.length || !nombre || !puerto || !cidr) return { errores, avisos, pasos }

  await exigirV7(api)
  const [ifs, dirs, fw] = await Promise.all([leer(api, '/interface/wireguard/print'), leer(api, '/ip/address/print'), leer(api, '/ip/firewall/filter/print')])
  if (ifs.some((i) => i.name === nombre)) errores.push(`Ya existe una interfaz llamada «${nombre}» en el router. Elige otro nombre.`)
  const usadoPor = ifs.find((i) => i['listen-port'] === String(puerto))
  if (usadoPor) errores.push(`El puerto UDP ${puerto} ya lo usa la interfaz «${usadoPor.name}».`)
  for (const d of dirs) {
    const otra = (() => { try { return parseCidr(d.address ?? '') } catch { return null } })()
    if (otra && solapan(cidr, otra)) { errores.push(`La red ${cidrTexto(cidr)} se cruza con ${d.address} (interfaz ${d.interface}). Usa otra red para el túnel, por ejemplo 10.99.0.0/24.`); break }
  }
  if (cidr.prefijo < 24) avisos.push(`El túnel ${cidrTexto(cidr)} es una red muy grande para peers remotos; normalmente basta un /24.`)

  // Dónde poner la regla de firewall: ANTES del primer «drop» de la cadena input (si se agregara al final nunca se evaluaría)
  let antesDe: string | null = null
  if (abrirFw) {
    const drop = fw.find((r) => r.chain === 'input' && r.action === 'drop' && r.disabled !== 'true')
    antesDe = drop?.['.id'] ?? null
    if (fw.some((r) => r.chain === 'input' && r.protocol === 'udp' && r['dst-port'] === String(puerto) && r.action === 'accept' && r.disabled !== 'true'))
      avisos.push(`Ya hay una regla input que acepta UDP ${puerto}; no se creará una duplicada.`)
  }
  pasos.push(`Crear la interfaz WireGuard «${nombre}» escuchando en UDP ${puerto} (el router genera su llave privada; no sale del equipo).`)
  pasos.push(`Asignar la dirección ${cidr.ip}/${cidr.prefijo} a «${nombre}» (red ${cidrTexto(cidr)}).`)
  if (abrirFw) pasos.push(antesDe ? `Agregar regla de firewall input: aceptar UDP ${puerto}, ubicada ANTES de tu primera regla «drop» de input.` : `Agregar regla de firewall input: aceptar UDP ${puerto} (no hay regla «drop» en input, se agrega al final).`)
  else avisos.push(`No se abrirá el firewall: si tu cadena input bloquea por defecto, el puerto UDP ${puerto} deberá abrirse a mano.`)
  avisos.push('Los peers que lleguen por el túnel solo alcanzarán al router. Para llegar a redes detrás de él, revisa tus reglas de forward/NAT.')
  pasos.push(`Todo lo creado lleva el comentario «${MARCA}», así se distingue de tu configuración y se puede quitar sin afectarla.`)
  return { errores, avisos, pasos, datos: { nombre, puerto, cidr, abrirFw, antesDe } }
}

/** Vista previa: calcula y valida, NO escribe nada en el router. */
mikrotikWireguard.post('/:deviceId/preview', async (c) => {
  const mk = await creds(c)
  const b = await body(c)
  const p = await conMikrotik(mk, (api) => planificar(api, b))
  return c.json({ ok: p.errores.length === 0, errores: p.errores, avisos: p.avisos, pasos: p.pasos })
})

mikrotikWireguard.post('/:deviceId/interfaces', async (c) => {
  const mk = await creds(c)
  const b = await body(c)
  if (b.confirmar !== true) throw new HttpError(400, 'Falta la confirmación: revisa la vista previa y confirma para aplicar los cambios.')
  const res = await conMikrotik(mk, async (api) => {
    const p = await planificar(api, b)
    if (p.errores.length || !p.datos) throw new HttpError(422, p.errores.join(' '))
    const { nombre, puerto, cidr, abrirFw, antesDe } = p.datos
    const hechos: string[] = []
    try {
      await leer(api, '/interface/wireguard/add', `=name=${nombre}`, `=listen-port=${puerto}`, `=comment=${MARCA}`); hechos.push('interfaz')
      await leer(api, '/ip/address/add', `=address=${cidr.ip}/${cidr.prefijo}`, `=interface=${nombre}`, `=comment=${MARCA}:${nombre}`); hechos.push('dirección')
      if (abrirFw && !p.avisos.some((a) => a.startsWith('Ya hay una regla input'))) {
        const f = ['/ip/firewall/filter/add', '=chain=input', '=action=accept', '=protocol=udp', `=dst-port=${puerto}`, `=comment=${MARCA}:${nombre} UDP ${puerto}`]
        if (antesDe) f.push(`=place-before=${antesDe}`)
        await leer(api, ...f); hechos.push('firewall')
      }
    } catch (e) {
      // Reversión: si algo falla a medias, no se deja el router a medio configurar
      await revertir(api, nombre).catch(() => undefined)
      throw new HttpError(502, `No se pudo completar (se revirtió lo creado): ${(e as Error).message}`)
    }
    const i = (await leer(api, '/interface/wireguard/print', `?name=${nombre}`))[0]
    return { creado: hechos, interfaz: i ? sinSecretos(i) : null }
  })
  return c.json(res, 201)
})

/** Quita lo que la herramienta creó para esa interfaz (peers, dirección, regla de firewall e interfaz). */
async function revertir(api: RouterOSAPI, nombre: string) {
  const quitar = async (lista: string, filtro: string, ruta: string) => {
    for (const f of await leer(api, lista, filtro)) if (f['.id']) await leer(api, ruta, `=.id=${f['.id']}`)
  }
  await quitar('/interface/wireguard/peers/print', `?interface=${nombre}`, '/interface/wireguard/peers/remove')
  await quitar('/ip/address/print', `?comment=${MARCA}:${nombre}`, '/ip/address/remove')
  for (const f of await leer(api, '/ip/firewall/filter/print')) if ((f.comment ?? '').startsWith(`${MARCA}:${nombre} `) && f['.id']) await leer(api, '/ip/firewall/filter/remove', `=.id=${f['.id']}`)
  await quitar('/interface/wireguard/print', `?name=${nombre}`, '/interface/wireguard/remove')
}

mikrotikWireguard.delete('/:deviceId/interfaces/:id', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('id'), 'ID de interfaz')
  const n = await conMikrotik(mk, async (api) => {
    const i = (await leer(api, '/interface/wireguard/print', `?.id=${id}`))[0]
    if (!i) throw new HttpError(404, 'La interfaz no existe en el router')
    if (!gestionado(i)) throw new HttpError(403, 'Esta interfaz no fue creada desde FibraOLT; por seguridad solo se puede borrar desde el router.')
    const peers = (await leer(api, '/interface/wireguard/peers/print', `?interface=${i.name}`)).length
    await revertir(api, i.name!)
    return peers
  })
  return c.json({ ok: true, peers_eliminados: n })
})

// ---------- Peers ----------
mikrotikWireguard.post('/:deviceId/interfaces/:id/peers', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('id'), 'ID de interfaz')
  const b = await body(c)
  const nombre = validarNombre(b.nombre, 'Nombre del peer')
  const endpoint = validarEndpointHost(b.endpoint ?? mk.host)
  const keepalive = b.keepalive === undefined || b.keepalive === '' ? 25 : Number(b.keepalive)
  if (!Number.isInteger(keepalive) || keepalive < 0 || keepalive > 600) throw new HttpError(400, 'Keepalive: segundos entre 0 y 600 (25 es lo habitual)')
  const dns = b.dns ? String(b.dns).trim() : undefined
  if (dns && !/^\d{1,3}(\.\d{1,3}){3}$/.test(dns)) throw new HttpError(400, 'DNS: una IP válida, por ejemplo 1.1.1.1')
  const redesDetras = b.redes_detras ? parseListaCidr(b.redes_detras, 'Redes detrás del peer', false) : []
  const nota = validarComentario(b.nota)

  const res = await conMikrotik(mk, async (api) => {
    await exigirV7(api)
    const i = (await leer(api, '/interface/wireguard/print', `?.id=${id}`))[0]
    if (!i) throw new HttpError(404, 'La interfaz no existe en el router')
    if (!gestionado(i)) throw new HttpError(403, 'Solo se pueden agregar peers a interfaces creadas desde FibraOLT.')
    const dir = (await leer(api, '/ip/address/print', `?interface=${i.name}`))[0]
    if (!dir?.address) throw new HttpError(409, `La interfaz «${i.name}» no tiene dirección IP asignada.`)
    const cidr = parseCidr(dir.address)
    const peers = await leer(api, '/interface/wireguard/peers/print', `?interface=${i.name}`)
    if (peers.some((p) => (p.comment ?? '').split(' · ')[0] === `${MARCA}:${nombre}`)) throw new HttpError(409, `Ya existe un peer llamado «${nombre}» en esta interfaz.`)

    // IP del cliente: la indicada (validada) o la primera libre
    const usadas = peers.flatMap((p) => (p['allowed-address'] ?? '').split(',').map((x) => x.trim().split('/')[0]!).filter(Boolean))
    let ip = siguienteIp(cidr, usadas)
    if (b.ip) {
      const n = parseIp(b.ip, 'IP del peer'), txt = numAIp(n)
      if (txt === cidr.ip || usadas.includes(txt) || n <= cidr.red || n >= cidr.difusion) throw new HttpError(400, 'IP del peer: debe estar libre y dentro de la red del túnel')
      ip = txt
    }

    const llaves = generarLlaves()
    const psk = sino(b.usar_psk) ? generarPsk() : undefined
    const permitidas = [`${ip}/32`, ...redesDetras]
    const comentario = `${MARCA}:${nombre}${nota ? ` · ${nota}` : ''}`
    const p = ['/interface/wireguard/peers/add', `=interface=${i.name}`, `=public-key=${llaves.publica}`, `=allowed-address=${permitidas.join(',')}`, `=comment=${comentario}`]
    if (psk) p.push(`=preshared-key=${psk}`)
    await leer(api, ...p)

    const rutas = b.rutas_cliente ? parseListaCidr(b.rutas_cliente, 'Rutas del cliente', false) : [cidrTexto(cidr)]
    const conf = construirConf({
      privada: llaves.privada, direccion: ip, dns, publicaServidor: i['public-key'] ?? '', psk, endpoint,
      puerto: Number(i['listen-port']), allowedIps: rutas, keepalive,
    }, `Peer ${nombre} @ ${mk.nombre}`)
    if (!esLlaveWg(i['public-key'])) throw new HttpError(502, 'El router no devolvió la llave pública de la interfaz')
    return { peer: { nombre, ip, allowed_address: permitidas.join(',') }, conf, aviso: 'La llave privada del cliente solo se muestra ahora; FibraOLT no la guarda.' }
  })
  return c.json(res, 201)
})

mikrotikWireguard.patch('/:deviceId/peers/:peerId', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('peerId'), 'ID de peer')
  const b = await body(c)
  if (b.disabled === undefined) throw new HttpError(400, 'Nada que modificar')
  await conMikrotik(mk, async (api) => {
    const p = (await leer(api, '/interface/wireguard/peers/print', `?.id=${id}`))[0]
    if (!p) throw new HttpError(404, 'El peer no existe en el router')
    if (!gestionado(p)) throw new HttpError(403, 'Este peer no fue creado desde FibraOLT; se administra desde el router.')
    await leer(api, '/interface/wireguard/peers/set', `=.id=${id}`, `=disabled=${sino(b.disabled) ? 'yes' : 'no'}`)
  })
  return c.json({ ok: true })
})

mikrotikWireguard.delete('/:deviceId/peers/:peerId', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('peerId'), 'ID de peer')
  await conMikrotik(mk, async (api) => {
    const p = (await leer(api, '/interface/wireguard/peers/print', `?.id=${id}`))[0]
    if (!p) throw new HttpError(404, 'El peer no existe en el router')
    if (!gestionado(p)) throw new HttpError(403, 'Este peer no fue creado desde FibraOLT; se administra desde el router.')
    await leer(api, '/interface/wireguard/peers/remove', `=.id=${id}`)
  })
  return c.json({ ok: true })
})
