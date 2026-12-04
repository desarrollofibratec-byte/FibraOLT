// Utilidades de la NBI de GenieACS para el panel. El frontend NUNCA llama directo al puerto 7557:
// todo pasa autenticado por aquí (y no se expone un proxy genérico: solo las operaciones que el panel necesita).
import { Hono } from 'hono'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { env } from '../env.ts'
import { acsDisponible, listFiles, putPreset, putProvision } from '../lib/genieacs.ts'
import { enServidor, enSrv, listarServidores, servidorPorId, validarUrlNbi, type Servidor } from '../lib/acs-servidores.ts'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { HttpError, asStr, optStr } from '../lib/errors.ts'
import { PRESET_MONITOR, PROVISION_NOMBRE, PROVISION_SCRIPT } from '../lib/tr069-params.ts'

export const genieacs = new Hono<{ Variables: AuthVars }>()
genieacs.use('*', requireAuth)
genieacs.use('*', requirePermiso('tr069'))

/** Ejecuta contra el servidor `?acs=<id|principal>` (por defecto, el principal). */
const enElegido = async <T>(c: { req: { query: (k: string) => string | undefined }; get: (k: 'tenantId') => string }, fn: () => Promise<T>) => {
  const a = c.req.query('acs')
  return enServidor(!a || a === 'principal' ? null : a, fn, c.get('tenantId'))
}
genieacs.get('/status', async (c) => c.json({ disponible: await enElegido(c, () => acsDisponible()), nbi: env.genieacsNbi }))

/** Firmwares ya subidos al ACS (para el modal de actualización). */
genieacs.get('/firmwares', async (c) => {
  const f = await enElegido(c, () => listFiles())
  return c.json(f.filter((x) => (x.metadata?.fileType ?? '').startsWith('1 ')).map((x) => ({ nombre: x._id, version: x.metadata?.version ?? null, oui: x.metadata?.oui ?? null, product_class: x.metadata?.productClass ?? null, bytes: x.length ?? null, subido: x.uploadDate ?? null })))
})

/** Script y preset que se instalarían (vista previa del panel "Configurar ACS"). */
genieacs.get('/configurar-acs', (c) => c.json({ provision: PROVISION_NOMBRE, script: PROVISION_SCRIPT, preset: PRESET_MONITOR }))

/** Instala en GenieACS la provision y el preset `auto-monitor`. */
genieacs.post('/configurar-acs', async (c) => {
  await enElegido(c, async () => { await putProvision(PROVISION_NOMBRE, PROVISION_SCRIPT); await putPreset(PROVISION_NOMBRE, PRESET_MONITOR) })
  return c.json({ ok: true, provision: PROVISION_NOMBRE })
})

// ---------------- Servidores TR-069 (varios GenieACS) ----------------
const publico = (s: Servidor, n = 0) => ({ id: s.id ?? 'principal', nombre: s.nombre, nbi_url: s.url, usuario: s.usuario, tiene_password: !!s.password, activo: s.activo, principal: s.id === null, dispositivos: n })

genieacs.get('/servidores', async (c) => {
  const t = c.get('tenantId')
  const srvs = await listarServidores(t)
  const { data } = await db.from('tr069_devices').select('acs_id').eq('tenant_id', t).limit(20000)
  const cuenta = new Map<string | null, number>()
  for (const d of data ?? []) cuenta.set(d.acs_id ?? null, (cuenta.get(d.acs_id ?? null) ?? 0) + 1)
  return c.json(srvs.map((s) => publico(s, cuenta.get(s.id) ?? 0)))
})

function datosServidor(b: Record<string, unknown>, parcial: boolean) {
  const o: Record<string, unknown> = {}
  if (!parcial || b.nombre !== undefined) o.nombre = asStr(b.nombre, 'Nombre', 80)
  if (!parcial || b.nbi_url !== undefined) o.nbi_url = validarUrlNbi(b.nbi_url)
  if (b.usuario !== undefined) o.usuario = optStr(b.usuario, 120)
  if (b.password !== undefined && b.password !== '') o.password = optStr(b.password, 200) // vacío al editar = conservar la actual
  if (b.activo !== undefined) o.activo = !!b.activo
  if (b.notas !== undefined) o.notas = optStr(b.notas, 500)
  return o
}
const errSrv = (e: { code?: string; message: string }) => new HttpError(e.code === '23505' ? 409 : 500, e.code === '23505' ? 'Ya existe un servidor con ese nombre' : e.message)

genieacs.post('/servidores', async (c) => {
  const t = c.get('tenantId')
  const { data, error } = await db.from('acs_servidores').insert({ ...datosServidor(((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>, false), tenant_id: t }).select('id, nombre, nbi_url, usuario, password, activo').single()
  if (error) throw errSrv(error)
  return c.json(publico({ id: data.id, nombre: data.nombre, url: data.nbi_url, usuario: data.usuario, password: data.password, activo: data.activo }), 201)
})

genieacs.patch('/servidores/:id', async (c) => {
  const t = c.get('tenantId'); const id = c.req.param('id')
  if (id === 'principal') throw new HttpError(400, 'El servidor principal se configura con la variable GENIEACS_NBI del servidor')
  const cambios = datosServidor(((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>, true)
  if (!Object.keys(cambios).length) throw new HttpError(400, 'Nada que actualizar')
  const { data, error } = await db.from('acs_servidores').update(cambios).eq('tenant_id', t).eq('id', id).select('id, nombre, nbi_url, usuario, password, activo').maybeSingle()
  if (error) throw errSrv(error)
  if (!data) throw new HttpError(404, 'Servidor TR-069 no encontrado')
  return c.json(publico({ id: data.id, nombre: data.nombre, url: data.nbi_url, usuario: data.usuario, password: data.password, activo: data.activo }))
})

genieacs.delete('/servidores/:id', async (c) => {
  const t = c.get('tenantId'); const id = c.req.param('id')
  if (id === 'principal') throw new HttpError(400, 'El servidor principal no se puede eliminar')
  const { count } = await db.from('tr069_devices').select('id', { count: 'exact', head: true }).eq('tenant_id', t).eq('acs_id', id)
  if (count) throw new HttpError(409, `No se puede eliminar: tiene ${count} dispositivo(s) TR-069 asociados. Desactívalo en su lugar.`)
  const { error } = await db.from('acs_servidores').delete().eq('tenant_id', t).eq('id', id)
  if (error) throw errSrv(error)
  return c.json({ ok: true })
})

/** Prueba la conexión: con un servidor guardado (id) o con datos del formulario sin guardar. */
genieacs.post('/servidores/probar', async (c) => {
  const t = c.get('tenantId')
  const b = (((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>)
  let srv: Servidor
  if (b.id) {
    srv = await servidorPorId(b.id === 'principal' ? null : String(b.id), t)
    if (typeof b.nbi_url === 'string' && b.nbi_url) srv = { ...srv, url: validarUrlNbi(b.nbi_url), usuario: b.usuario === undefined ? srv.usuario : optStr(b.usuario, 120) }
    if (typeof b.password === 'string' && b.password) srv = { ...srv, password: b.password }
  } else srv = { id: null, nombre: 'prueba', url: validarUrlNbi(b.nbi_url), usuario: optStr(b.usuario, 120), password: optStr(b.password, 200), activo: true }
  const t0 = Date.now()
  const ok = await enSrv(srv, () => acsDisponible())
  return c.json({ ok, ms: Date.now() - t0, mensaje: ok ? 'Conexión correcta con la NBI de GenieACS' : 'No se pudo conectar: revisa la URL, el puerto 7557, el usuario/contraseña y que el servidor sea alcanzable desde este backend' })
})
