import { Hono, type Context } from 'hono'
import net from 'node:net'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, optStr } from '../lib/errors.ts'
import { getMikrotikCredenciales } from '../lib/mikrotik.ts'
import { conMikrotik, leer, type Fila } from '../mikrotik/client.ts'

export const mikrotikNetwork = new Hono<{ Variables: AuthVars }>()
mikrotikNetwork.use('*', requireAuth)
mikrotikNetwork.use('*', requirePermiso('mikrotik'))

/** Nombre de la address-list que usa la regla de firewall de bloqueo (debe existir de antemano en el router). */
export const LISTA_BLOQUEADOS = 'bloqueados'

const idRos = (v: string, nombre = 'ID') => {
  if (!/^\*[0-9A-Fa-f]+$/.test(v)) throw new HttpError(400, `${nombre} inválido`)
  return v
}
const body = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) as Record<string, unknown>)
const creds = (c: Context<{ Variables: AuthVars }>) => getMikrotikCredenciales(c.get('tenantId'), c.req.param('deviceId') ?? '')
const limpio = (f: Fila): Fila => f

// ---------- Lecturas (solo lectura) ----------
const lectura = (ruta: string, comando: string, quitar: string[] = []) =>
  mikrotikNetwork.get(ruta, async (c) => {
    const mk = await creds(c)
    const filas = await conMikrotik(mk, (api) => leer(api, comando))
    // Nunca se reenvían secretos del router al navegador (p. ej. password de /ppp/secret)
    return c.json(filas.map((f) => { const o = limpio({ ...f }); for (const k of quitar) delete o[k]; return o }))
  })

lectura('/:deviceId/ip-address', '/ip/address/print')
lectura('/:deviceId/firewall', '/ip/firewall/filter/print')
lectura('/:deviceId/ipv6-firewall', '/ipv6/firewall/filter/print')
lectura('/:deviceId/ipv6-pool', '/ipv6/pool/print')
lectura('/:deviceId/users', '/user/print')
lectura('/:deviceId/ppp-secrets', '/ppp/secret/print', ['password'])

// ---------- Firewall IPv6: edición puntual ----------
const ACCIONES = ['accept', 'drop', 'reject', 'passthrough', 'log', 'jump', 'return']

mikrotikNetwork.patch('/:deviceId/ipv6-firewall/:ruleId', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('ruleId'), 'ID de regla')
  const b = await body(c)
  const palabras: string[] = ['/ipv6/firewall/filter/set', `=.id=${id}`]
  if (b.disabled !== undefined) palabras.push(`=disabled=${b.disabled === true || b.disabled === 'true' ? 'yes' : 'no'}`)
  if (b.comment !== undefined) palabras.push(`=comment=${(optStr(b.comment, 200) ?? '').replace(/[\r\n]/g, ' ')}`)
  if (b.action !== undefined) {
    if (!ACCIONES.includes(String(b.action))) throw new HttpError(400, 'Acción inválida')
    palabras.push(`=action=${b.action}`)
  }
  if (palabras.length === 2) throw new HttpError(400, 'Nada que modificar')
  await conMikrotik(mk, (api) => leer(api, ...palabras))
  return c.json({ ok: true })
})

mikrotikNetwork.delete('/:deviceId/ipv6-firewall/:ruleId', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('ruleId'), 'ID de regla')
  await conMikrotik(mk, (api) => leer(api, '/ipv6/firewall/filter/remove', `=.id=${id}`))
  return c.json({ ok: true })
})

// ---------- Usuarios administradores del router ----------
mikrotikNetwork.post('/:deviceId/users/:userId/password', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('userId'), 'ID de usuario')
  const { password } = await body(c)
  if (typeof password !== 'string' || password.length < 4 || password.length > 128) throw new HttpError(400, 'La contraseña debe tener entre 4 y 128 caracteres')
  const nombre = await conMikrotik(mk, async (api) => {
    const u = (await leer(api, '/user/print', `?.id=${id}`))[0]
    if (!u) throw new HttpError(404, 'Usuario no encontrado en el router')
    await leer(api, '/user/set', `=.id=${id}`, `=password=${password}`)
    return u.name ?? ''
  })
  // Si se cambió la clave del usuario con el que se conecta el sistema, se actualiza la guardada para no perder el acceso
  if (nombre === mk.username) {
    const { error } = await db.from('mikrotik_devices').update({ password }).eq('id', mk.id).eq('tenant_id', mk.tenant_id)
    if (error) throw new HttpError(500, `La clave cambió en el router pero no se pudo guardar: ${error.message}`)
  }
  return c.json({ ok: true, actualizada_en_sistema: nombre === mk.username })
})

mikrotikNetwork.post('/:deviceId/users/:userId/estado', async (c) => {
  const mk = await creds(c)
  const id = idRos(c.req.param('userId'), 'ID de usuario')
  const { disabled } = await body(c)
  if (typeof disabled !== 'boolean') throw new HttpError(400, 'Se esperaba { disabled: true|false }')
  await conMikrotik(mk, async (api) => {
    const u = (await leer(api, '/user/print', `?.id=${id}`))[0]
    if (!u) throw new HttpError(404, 'Usuario no encontrado en el router')
    // Deshabilitar al usuario de conexión dejaría al sistema sin acceso
    if (disabled && u.name === mk.username) throw new HttpError(409, 'No puedes deshabilitar el usuario con el que se conecta este sistema')
    await leer(api, '/user/set', `=.id=${id}`, `=disabled=${disabled ? 'yes' : 'no'}`)
  })
  return c.json({ ok: true })
})

// ---------- Bloqueo de IPs ----------
function ipSegura(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''
  const [ip, mask, extra] = s.split('/')
  if (extra !== undefined || !ip || !net.isIPv4(ip)) throw new HttpError(400, 'IP inválida (solo IPv4, opcionalmente con /máscara)')
  if (mask !== undefined && !(/^\d{1,2}$/.test(mask) && Number(mask) <= 32)) throw new HttpError(400, 'Máscara inválida')
  return s
}

// Historial desde Supabase (el router solo conoce el estado actual)
mikrotikNetwork.get('/:deviceId/bloqueos', async (c) => {
  const mk = await creds(c)
  const { data, error } = await db.from('bloqueos')
    .select('id, ip, comentario, cliente_id, created_at, desbloqueado_at, clientes(nombre_completo)')
    .eq('tenant_id', mk.tenant_id).eq('mikrotik_device_id', mk.id)
    .order('created_at', { ascending: false }).limit(500)
  if (error) throw new HttpError(500, error.message)
  return c.json(data ?? [])
})

mikrotikNetwork.post('/:deviceId/bloquear', async (c) => {
  const mk = await creds(c)
  const b = await body(c)
  const ip = ipSegura(b.ip)
  const comentario = (optStr(b.comentario, 200) ?? '').replace(/[\r\n]/g, ' ')
  let clienteId: string | null = null
  if (b.cliente_id) {
    const { data } = await db.from('clientes').select('id').eq('id', String(b.cliente_id)).eq('tenant_id', mk.tenant_id).maybeSingle()
    if (!data) throw new HttpError(404, 'Cliente no encontrado')
    clienteId = data.id as string
  }
  const { data: abierto } = await db.from('bloqueos').select('id').eq('tenant_id', mk.tenant_id).eq('mikrotik_device_id', mk.id).eq('ip', ip).is('desbloqueado_at', null).maybeSingle()
  if (abierto) throw new HttpError(409, 'Esa IP ya está bloqueada')

  // 1) router  2) historial; si el historial falla se revierte el router
  const nuevoId = await conMikrotik(mk, async (api) => {
    const ya = await leer(api, '/ip/firewall/address-list/print', `?list=${LISTA_BLOQUEADOS}`, `?address=${ip}`)
    if (ya.length) return null // ya estaba en el router: solo se registra el evento
    const r = (await api.write(['/ip/firewall/address-list/add', `=list=${LISTA_BLOQUEADOS}`, `=address=${ip}`, `=comment=${comentario || 'Bloqueado desde FibraOLT'}`])) as unknown as Fila[]
    return r[0]?.ret ?? null
  })
  const { data, error } = await db.from('bloqueos')
    .insert({ tenant_id: mk.tenant_id, mikrotik_device_id: mk.id, ip, comentario: comentario || null, cliente_id: clienteId, bloqueado_por: c.get('userId') })
    .select('id, ip, comentario, cliente_id, created_at, desbloqueado_at').single()
  if (error) {
    if (nuevoId) await conMikrotik(mk, (api) => leer(api, '/ip/firewall/address-list/remove', `=.id=${nuevoId}`)).catch(() => undefined)
    throw new HttpError(500, error.message)
  }
  return c.json(data, 201)
})

mikrotikNetwork.post('/:deviceId/desbloquear', async (c) => {
  const mk = await creds(c)
  const ip = ipSegura((await body(c)).ip)
  await conMikrotik(mk, async (api) => {
    const filas = await leer(api, '/ip/firewall/address-list/print', `?list=${LISTA_BLOQUEADOS}`, `?address=${ip}`)
    for (const f of filas) if (f['.id']) await leer(api, '/ip/firewall/address-list/remove', `=.id=${idRos(f['.id'])}`)
  })
  const { error } = await db.from('bloqueos').update({ desbloqueado_at: new Date().toISOString() })
    .eq('tenant_id', mk.tenant_id).eq('mikrotik_device_id', mk.id).eq('ip', ip).is('desbloqueado_at', null)
  if (error) throw new HttpError(500, error.message)
  return c.json({ ok: true })
})
