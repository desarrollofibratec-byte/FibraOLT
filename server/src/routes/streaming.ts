// Streaming IPTV (Fase 14): catálogo, VOD, canales en vivo, planes y credenciales Xtream.
import { Hono } from 'hono'
import { randomBytes } from 'node:crypto'
import { createWriteStream, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError, asInt, asStr, optStr } from '../lib/errors.ts'
import { env } from '../env.ts'
import { parsearM3u } from '../lib/m3u.ts'
import { obtenerDuracionSegundos, transcodificarHls } from '../lib/ffmpeg.ts'
import { detenerCanal, iniciarCanal } from '../services/streamingCanalVivo.ts'
import { conexionesActivas } from '../services/streamingConexiones.ts'

export const streaming = new Hono<{ Variables: AuthVars }>()
streaming.use('*', requireAuth)
streaming.use('*', requirePermiso('streaming'))

const body = async (c: { req: { json: () => Promise<unknown> } }) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>
const uuid = (v: unknown, n: string) => { const s = asStr(v, n, 40); if (!/^[0-9a-f-]{36}$/i.test(s)) throw new HttpError(400, `${n} inválido`); return s }
const optUuid = (v: unknown, n: string) => (v ? uuid(v, n) : null)
const must = <T>(r: { data: T; error: { message: string } | null }, nf = 'No encontrado'): NonNullable<T> => {
  if (r.error) throw new HttpError(500, r.error.message)
  if (r.data === null || r.data === undefined) throw new HttpError(404, nf)
  return r.data as NonNullable<T>
}
const ok = (r: { error: { message: string } | null }) => { if (r.error) throw new HttpError(500, r.error.message) }

// ---------------- Categorías ----------------
const TIPOS_CAT = ['vivo', 'pelicula', 'serie']
streaming.get('/categorias', async (c) => {
  let q = db.from('streaming_categorias').select('*').eq('tenant_id', c.get('tenantId')).order('orden').order('nombre')
  const tipo = c.req.query('tipo'); if (tipo) { if (!TIPOS_CAT.includes(tipo)) throw new HttpError(400, 'Tipo inválido'); q = q.eq('tipo', tipo) }
  const { data, error } = await q; if (error) throw new HttpError(500, error.message); return c.json(data)
})
streaming.post('/categorias', async (c) => {
  const b = await body(c); const tipo = String(b.tipo ?? ''); if (!TIPOS_CAT.includes(tipo)) throw new HttpError(400, 'Tipo inválido')
  const r = await db.from('streaming_categorias').insert({ tenant_id: c.get('tenantId'), nombre: asStr(b.nombre, 'Nombre', 100), tipo, orden: b.orden === undefined ? 0 : asInt(b.orden, 'Orden', 0, 9999) }).select('*').single()
  if (r.error?.code === '23505') throw new HttpError(409, 'Ya existe esa categoría'); return c.json(must(r), 201)
})
streaming.patch('/categorias/:id', async (c) => {
  const b = await body(c); const o: Record<string, unknown> = {}
  if (b.nombre !== undefined) o.nombre = asStr(b.nombre, 'Nombre', 100)
  if (b.orden !== undefined) o.orden = asInt(b.orden, 'Orden', 0, 9999)
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  return c.json(must(await db.from('streaming_categorias').update(o).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()))
})
streaming.delete('/categorias/:id', async (c) => { ok(await db.from('streaming_categorias').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))); return c.json({ ok: true }) })

// ---------------- Contenido (películas / series) ----------------
function camposContenido(b: Record<string, unknown>, parcial: boolean) {
  const o: Record<string, unknown> = {}; const t = (k: string) => b[k] !== undefined
  if (!parcial || t('titulo')) o.titulo = asStr(b.titulo, 'Título', 200)
  if (!parcial || t('tipo')) { const tipo = String(b.tipo ?? ''); if (!['pelicula', 'serie'].includes(tipo)) throw new HttpError(400, 'Tipo inválido'); o.tipo = tipo }
  if (t('categoria_id')) o.categoria_id = optUuid(b.categoria_id, 'Categoría')
  for (const k of ['sinopsis', 'portada_url', 'generos'] as const) if (t(k)) o[k] = optStr(b[k], 2000)
  if (t('anio')) o.anio = b.anio === null || b.anio === '' ? null : asInt(b.anio, 'Año', 1888, 2100)
  if (t('puntuacion')) o.puntuacion = b.puntuacion === null || b.puntuacion === '' ? null : Math.min(10, Math.max(0, Number(b.puntuacion) || 0))
  if (t('activo')) o.activo = !!b.activo
  return o
}
streaming.get('/contenido/buscar-portada', async (c) => {
  if (!env.tmdbApiKey) throw new HttpError(400, 'Falta TMDB_API_KEY (API Read Access Token) en .env')
  const titulo = asStr(c.req.query('titulo'), 'Título', 120); const tipo = c.req.query('tipo') === 'serie' ? 'tv' : 'movie'
  const r = await fetch(`https://api.themoviedb.org/3/search/${tipo}?language=es-ES&query=${encodeURIComponent(titulo)}`, { headers: { Authorization: `Bearer ${env.tmdbApiKey}`, accept: 'application/json' } })
  if (!r.ok) throw new HttpError(502, `TMDB respondió ${r.status}`)
  const j = (await r.json()) as { results?: Record<string, unknown>[] }
  return c.json((j.results ?? []).slice(0, 8).map((x) => ({
    titulo: (x.title ?? x.name) as string, sinopsis: (x.overview as string) || null,
    portada_url: x.poster_path ? `https://image.tmdb.org/t/p/w500${x.poster_path}` : null,
    anio: Number(String(x.release_date ?? x.first_air_date ?? '').slice(0, 4)) || null, puntuacion: typeof x.vote_average === 'number' ? Math.round(x.vote_average * 10) / 10 : null,
  })))
})
streaming.get('/contenido', async (c) => {
  let q = db.from('streaming_contenido').select('*, streaming_categorias(nombre)').eq('tenant_id', c.get('tenantId')).order('titulo').limit(2000)
  const tipo = c.req.query('tipo'); if (tipo) q = q.eq('tipo', tipo)
  const { data, error } = await q; if (error) throw new HttpError(500, error.message); return c.json(data)
})
streaming.post('/contenido', async (c) => c.json(must(await db.from('streaming_contenido').insert({ ...camposContenido(await body(c), false), tenant_id: c.get('tenantId') }).select('*').single()), 201))
streaming.patch('/contenido/:id', async (c) => {
  const o = camposContenido(await body(c), true); if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  return c.json(must(await db.from('streaming_contenido').update(o).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()))
})
streaming.delete('/contenido/:id', async (c) => {
  ok(await db.from('streaming_contenido').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')))
  rmSync(resolve(env.streamingStorageDir, 'vod', c.req.param('id')), { recursive: true, force: true }); return c.json({ ok: true })
})

/** Guarda el archivo subido y lanza la transcodificación en segundo plano. */
async function recibirYTranscodificar(c: { req: { parseBody: () => Promise<Record<string, unknown>> } }, tabla: 'streaming_contenido' | 'streaming_episodios', tenant: string, id: string) {
  const fila = must(await db.from(tabla).select('id, estado_proceso').eq('tenant_id', tenant).eq('id', id).maybeSingle())
  if (fila.estado_proceso === 'procesando') throw new HttpError(409, 'Ya se está procesando un archivo')
  const f = (await c.req.parseBody()).archivo
  if (!(f instanceof File) || !f.size) throw new HttpError(400, 'Falta el archivo de video (campo «archivo»)')
  const raiz = resolve(env.streamingStorageDir, 'vod', id); rmSync(raiz, { recursive: true, force: true }); mkdirSync(raiz, { recursive: true })
  const original = join(raiz, 'original.bin')
  await pipeline(Readable.fromWeb(f.stream() as never), createWriteStream(original))
  ok(await db.from(tabla).update({ estado_proceso: 'procesando', error_proceso: null, carpeta_hls: null }).eq('id', id))
  void (async () => {
    try {
      const dur = await obtenerDuracionSegundos(original)
      await transcodificarHls(original, join(raiz, 'hls'))
      rmSync(original, { force: true })
      await db.from(tabla).update({ estado_proceso: 'listo', carpeta_hls: join(raiz, 'hls'), duracion_segundos: dur }).eq('id', id)
    } catch (e) { await db.from(tabla).update({ estado_proceso: 'error', error_proceso: (e as Error).message.slice(0, 500) }).eq('id', id) }
  })()
}
streaming.post('/contenido/:id/subir', async (c) => { await recibirYTranscodificar(c, 'streaming_contenido', c.get('tenantId'), c.req.param('id')); return c.json({ ok: true, estado: 'procesando' }, 202) })

// Episodios
streaming.get('/contenido/:serieId/episodios', async (c) => {
  const { data, error } = await db.from('streaming_episodios').select('*').eq('tenant_id', c.get('tenantId')).eq('serie_id', c.req.param('serieId')).order('temporada').order('numero')
  if (error) throw new HttpError(500, error.message); return c.json(data)
})
streaming.post('/contenido/:serieId/episodios', async (c) => {
  const t = c.get('tenantId'); const b = await body(c)
  const serie = must(await db.from('streaming_contenido').select('id, tipo').eq('tenant_id', t).eq('id', c.req.param('serieId')).maybeSingle(), 'Serie no encontrada')
  if (serie.tipo !== 'serie') throw new HttpError(400, 'El contenido no es una serie')
  const r = await db.from('streaming_episodios').insert({ tenant_id: t, serie_id: serie.id, titulo: asStr(b.titulo, 'Título', 200), temporada: b.temporada === undefined ? 1 : asInt(b.temporada, 'Temporada', 1, 99), numero: b.numero === undefined ? 1 : asInt(b.numero, 'Episodio', 1, 9999), sinopsis: optStr(b.sinopsis, 2000) }).select('*').single()
  if (r.error?.code === '23505') throw new HttpError(409, 'Ya existe ese episodio'); return c.json(must(r), 201)
})
streaming.patch('/episodios/:id', async (c) => {
  const b = await body(c); const o: Record<string, unknown> = {}
  if (b.titulo !== undefined) o.titulo = asStr(b.titulo, 'Título', 200)
  if (b.temporada !== undefined) o.temporada = asInt(b.temporada, 'Temporada', 1, 99)
  if (b.numero !== undefined) o.numero = asInt(b.numero, 'Episodio', 1, 9999)
  if (b.sinopsis !== undefined) o.sinopsis = optStr(b.sinopsis, 2000)
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  return c.json(must(await db.from('streaming_episodios').update(o).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()))
})
streaming.delete('/episodios/:id', async (c) => {
  ok(await db.from('streaming_episodios').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')))
  rmSync(resolve(env.streamingStorageDir, 'vod', c.req.param('id')), { recursive: true, force: true }); return c.json({ ok: true })
})
streaming.post('/episodios/:id/subir', async (c) => { await recibirYTranscodificar(c, 'streaming_episodios', c.get('tenantId'), c.req.param('id')); return c.json({ ok: true, estado: 'procesando' }, 202) })

// ---------------- Canales en vivo ----------------
streaming.get('/canales', async (c) => {
  const { data, error } = await db.from('streaming_canales').select('*, streaming_categorias(nombre)').eq('tenant_id', c.get('tenantId')).order('nombre').limit(3000)
  if (error) throw new HttpError(500, error.message); return c.json(data)
})
streaming.post('/canales', async (c) => {
  const b = await body(c)
  return c.json(must(await db.from('streaming_canales').insert({ tenant_id: c.get('tenantId'), nombre: asStr(b.nombre, 'Nombre', 150), url_origen: asStr(b.url_origen, 'URL de origen', 1000), logo_url: optStr(b.logo_url, 1000), categoria_id: optUuid(b.categoria_id, 'Categoría') }).select('*').single()), 201)
})
streaming.post('/canales/importar-m3u', async (c) => {
  const t = c.get('tenantId'); const b = await body(c)
  const entradas = parsearM3u(asStr(b.m3u, 'Lista M3U', 5_000_000))
  if (!entradas.length) throw new HttpError(400, 'La lista no contiene canales válidos')
  const [cats, existentes] = await Promise.all([
    db.from('streaming_categorias').select('id, nombre').eq('tenant_id', t).eq('tipo', 'vivo'),
    db.from('streaming_canales').select('url_origen').eq('tenant_id', t),
  ])
  if (cats.error || existentes.error) throw new HttpError(500, (cats.error ?? existentes.error)!.message)
  const catPorNombre = new Map((cats.data ?? []).map((x) => [x.nombre.toLowerCase(), x.id as string]))
  const urls = new Set((existentes.data ?? []).map((x) => x.url_origen as string))
  const nuevos: Record<string, unknown>[] = []; let omitidos = 0; let categoriasCreadas = 0
  for (const e of entradas) {
    if (urls.has(e.url)) { omitidos++; continue }
    urls.add(e.url)
    let catId: string | null = null
    if (e.grupo) {
      catId = catPorNombre.get(e.grupo.toLowerCase()) ?? null
      if (!catId) {
        const r = await db.from('streaming_categorias').insert({ tenant_id: t, nombre: e.grupo.slice(0, 100), tipo: 'vivo' }).select('id').single()
        if (r.error) throw new HttpError(500, r.error.message)
        catId = r.data.id as string; catPorNombre.set(e.grupo.toLowerCase(), catId); categoriasCreadas++
      }
    }
    nuevos.push({ tenant_id: t, nombre: e.nombre.slice(0, 150), url_origen: e.url.slice(0, 1000), logo_url: e.logo, categoria_id: catId })
  }
  for (let i = 0; i < nuevos.length; i += 500) ok(await db.from('streaming_canales').insert(nuevos.slice(i, i + 500)))
  return c.json({ importados: nuevos.length, omitidos, categorias_creadas: categoriasCreadas })
})
streaming.patch('/canales/:id', async (c) => {
  const b = await body(c); const o: Record<string, unknown> = {}
  if (b.nombre !== undefined) o.nombre = asStr(b.nombre, 'Nombre', 150)
  if (b.url_origen !== undefined) o.url_origen = asStr(b.url_origen, 'URL de origen', 1000)
  if (b.logo_url !== undefined) o.logo_url = optStr(b.logo_url, 1000)
  if (b.categoria_id !== undefined) o.categoria_id = optUuid(b.categoria_id, 'Categoría')
  if (b.activo !== undefined) o.activo = !!b.activo
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  return c.json(must(await db.from('streaming_canales').update(o).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()))
})
streaming.delete('/canales/:id', async (c) => {
  const id = c.req.param('id'); await detenerCanal(id).catch(() => {})
  ok(await db.from('streaming_canales').delete().eq('tenant_id', c.get('tenantId')).eq('id', id)); return c.json({ ok: true })
})
streaming.post('/canales/:id/activar', async (c) => {
  const canal = must(await db.from('streaming_canales').select('id, url_origen').eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).maybeSingle())
  return c.json({ resultado: await iniciarCanal(canal.id, canal.url_origen) })
})
streaming.post('/canales/:id/desactivar', async (c) => {
  must(await db.from('streaming_canales').select('id').eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).maybeSingle())
  await detenerCanal(c.req.param('id')); return c.json({ ok: true })
})

// ---------------- Planes ----------------
streaming.get('/planes', async (c) => {
  const t = c.get('tenantId')
  const [p, pc, pv] = await Promise.all([
    db.from('streaming_planes').select('*').eq('tenant_id', t).order('nombre'),
    db.from('streaming_planes_canales').select('plan_id, canal_id').eq('tenant_id', t),
    db.from('streaming_planes_contenido').select('plan_id, contenido_id').eq('tenant_id', t),
  ])
  for (const r of [p, pc, pv]) if (r.error) throw new HttpError(500, r.error.message)
  return c.json((p.data ?? []).map((x) => ({ ...x, canales: (pc.data ?? []).filter((r) => r.plan_id === x.id).map((r) => r.canal_id), contenido: (pv.data ?? []).filter((r) => r.plan_id === x.id).map((r) => r.contenido_id) })))
})
streaming.post('/planes', async (c) => {
  const b = await body(c)
  const r = await db.from('streaming_planes').insert({ tenant_id: c.get('tenantId'), nombre: asStr(b.nombre, 'Nombre', 100), descripcion: optStr(b.descripcion, 500) }).select('*').single()
  if (r.error?.code === '23505') throw new HttpError(409, 'Ya existe un plan con ese nombre'); return c.json(must(r), 201)
})
streaming.patch('/planes/:id', async (c) => {
  const b = await body(c); const o: Record<string, unknown> = {}
  if (b.nombre !== undefined) o.nombre = asStr(b.nombre, 'Nombre', 100)
  if (b.descripcion !== undefined) o.descripcion = optStr(b.descripcion, 500)
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  return c.json(must(await db.from('streaming_planes').update(o).eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id')).select('*').maybeSingle()))
})
streaming.delete('/planes/:id', async (c) => { ok(await db.from('streaming_planes').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))); return c.json({ ok: true }) })

async function reemplazarAsignacion(c: { get: (k: 'tenantId') => string; req: { param: (k: string) => string; json: () => Promise<unknown> } }, tabla: 'streaming_planes_canales' | 'streaming_planes_contenido', col: 'canal_id' | 'contenido_id', fuente: 'streaming_canales' | 'streaming_contenido') {
  const t = c.get('tenantId'); const planId = c.req.param('id'); const b = (await c.req.json().catch(() => ({}))) as { ids?: unknown }
  must(await db.from('streaming_planes').select('id').eq('tenant_id', t).eq('id', planId).maybeSingle(), 'Plan no encontrado')
  if (!Array.isArray(b.ids)) throw new HttpError(400, 'ids debe ser una lista')
  const ids = [...new Set(b.ids.map((x) => uuid(x, 'Id')))]
  if (ids.length) {
    const { data, error } = await db.from(fuente).select('id').eq('tenant_id', t).in('id', ids)
    if (error) throw new HttpError(500, error.message)
    if ((data ?? []).length !== ids.length) throw new HttpError(400, 'Hay elementos que no existen')
  }
  ok(await db.from(tabla).delete().eq('plan_id', planId))
  if (ids.length) ok(await db.from(tabla).insert(ids.map((id) => ({ plan_id: planId, tenant_id: t, [col]: id }))))
  return { ok: true, total: ids.length }
}
streaming.put('/planes/:id/canales', async (c) => c.json(await reemplazarAsignacion(c, 'streaming_planes_canales', 'canal_id', 'streaming_canales')))
streaming.put('/planes/:id/contenido', async (c) => c.json(await reemplazarAsignacion(c, 'streaming_planes_contenido', 'contenido_id', 'streaming_contenido')))

// ---------------- Credenciales ----------------
async function usuarioLibre(base: string): Promise<string> {
  const limpio = base.toLowerCase().replace(/[^a-z0-9]/g, '') || 'cli'
  for (let i = 0; i < 20; i++) {
    const u = i === 0 ? limpio : `${limpio}${i + 1}`
    const { data } = await db.from('streaming_credenciales').select('id').ilike('usuario', u).maybeSingle()
    if (!data) return u
  }
  return `${limpio}${randomBytes(2).toString('hex')}`
}
streaming.get('/credenciales', async (c) => {
  const { data, error } = await db.from('streaming_credenciales').select('*, contratos(numero, clientes(nombre_completo)), streaming_planes(nombre)').eq('tenant_id', c.get('tenantId')).order('created_at', { ascending: false }).limit(3000)
  if (error) throw new HttpError(500, error.message)
  return c.json((data ?? []).map((x) => ({ ...x, conexiones_activas: conexionesActivas(x.id) })))
})
streaming.post('/credenciales', async (c) => {
  const t = c.get('tenantId'); const b = await body(c)
  const contrato = must(await db.from('contratos').select('id, numero').eq('tenant_id', t).eq('id', uuid(b.contrato_id, 'Contrato')).maybeSingle(), 'Contrato no encontrado')
  const planId = optUuid(b.streaming_plan_id, 'Plan')
  if (planId) must(await db.from('streaming_planes').select('id').eq('tenant_id', t).eq('id', planId).maybeSingle(), 'Plan no encontrado')
  const r = await db.from('streaming_credenciales').insert({ tenant_id: t, contrato_id: contrato.id, usuario: await usuarioLibre(contrato.numero), password: randomBytes(6).toString('hex'), max_conexiones: b.max_conexiones === undefined ? 1 : asInt(b.max_conexiones, 'Conexiones', 1, 5), streaming_plan_id: planId }).select('*').single()
  if (r.error?.code === '23505') throw new HttpError(409, 'Ese contrato ya tiene credencial de streaming'); return c.json(must(r), 201)
})
streaming.patch('/credenciales/:id', async (c) => {
  const t = c.get('tenantId'); const b = await body(c); const o: Record<string, unknown> = {}
  if (b.max_conexiones !== undefined) o.max_conexiones = asInt(b.max_conexiones, 'Conexiones', 1, 5)
  if (b.activo !== undefined) o.activo = !!b.activo
  if (b.streaming_plan_id !== undefined) {
    o.streaming_plan_id = optUuid(b.streaming_plan_id, 'Plan')
    if (o.streaming_plan_id) must(await db.from('streaming_planes').select('id').eq('tenant_id', t).eq('id', o.streaming_plan_id as string).maybeSingle(), 'Plan no encontrado')
  }
  if (b.regenerar_password === true) o.password = randomBytes(6).toString('hex')
  if (!Object.keys(o).length) throw new HttpError(400, 'Nada que actualizar')
  return c.json(must(await db.from('streaming_credenciales').update(o).eq('tenant_id', t).eq('id', c.req.param('id')).select('*').maybeSingle()))
})
streaming.delete('/credenciales/:id', async (c) => { ok(await db.from('streaming_credenciales').delete().eq('tenant_id', c.get('tenantId')).eq('id', c.req.param('id'))); return c.json({ ok: true }) })
