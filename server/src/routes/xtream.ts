// API Xtream Codes (player_api.php, /live, /movie, /series). Se monta en la RAÍZ y AL FINAL de index.ts:
// su catch-all de 3-4 segmentos robaría el 404 de rutas /api/* registradas después.
import { Hono, type Context } from 'hono'
import { existsSync, readFileSync, statSync, createReadStream } from 'node:fs'
import { join, normalize, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { env } from '../env.ts'
import { registrarPedido, conexionesActivas } from '../services/streamingConexiones.ts'
import { carpetaCanal } from '../services/streamingCanalVivo.ts'

export const xtream = new Hono()

interface Cred { id: string; tenant_id: string; usuario: string; password: string; max_conexiones: number; streaming_plan_id: string | null; activo: boolean; created_at: string }

async function autenticar(usuario: string | undefined, password: string | undefined): Promise<Cred | null> {
  if (!usuario || !password) return null
  const { data } = await db.from('streaming_credenciales').select('*').ilike('usuario', usuario.replace(/[%_\\]/g, '')).maybeSingle()
  if (!data || !data.activo || data.password !== password) return null
  return data as Cred
}
const ipDe = (c: Context) => c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress || 'desconocida'

/** IDs permitidos por el plan (null = sin restricción). */
async function permitidos(cred: Cred) {
  if (!cred.streaming_plan_id) return { canales: null as Set<string> | null, contenido: null as Set<string> | null }
  const [pc, pv] = await Promise.all([
    db.from('streaming_planes_canales').select('canal_id').eq('plan_id', cred.streaming_plan_id),
    db.from('streaming_planes_contenido').select('contenido_id').eq('plan_id', cred.streaming_plan_id),
  ])
  return { canales: new Set((pc.data ?? []).map((x) => x.canal_id as string)), contenido: new Set((pv.data ?? []).map((x) => x.contenido_id as string)) }
}
const ts = (s: string) => String(Math.floor(new Date(s).getTime() / 1000))
const hostDe = (c: Context) => new URL(c.req.url)

xtream.get('/player_api.php', async (c) => {
  const q = c.req.query(); const cred = await autenticar(q.username, q.password)
  if (!cred) return c.json({ user_info: { auth: 0 } })
  const u = hostDe(c); const t = cred.tenant_id; const ahora = Math.floor(Date.now() / 1000)
  switch (q.action) {
    case undefined: case '':
      return c.json({
        user_info: { username: cred.usuario, password: cred.password, message: '', auth: 1, status: 'Active', exp_date: null, is_trial: '0', active_cons: String(conexionesActivas(cred.id)), created_at: ts(cred.created_at), max_connections: String(cred.max_conexiones), allowed_output_formats: ['m3u8'] },
        server_info: { url: u.hostname, port: u.port || (u.protocol === 'https:' ? '443' : '80'), https_port: '443', server_protocol: u.protocol.replace(':', ''), rtmp_port: '0', timezone: 'America/Guayaquil', timestamp_now: ahora, time_now: new Date().toISOString().slice(0, 19).replace('T', ' ') },
      })
    case 'get_live_categories': case 'get_vod_categories': case 'get_series_categories': {
      const tipo = q.action === 'get_live_categories' ? 'vivo' : q.action === 'get_vod_categories' ? 'pelicula' : 'serie'
      const { data } = await db.from('streaming_categorias').select('xtream_id, nombre').eq('tenant_id', t).eq('tipo', tipo).order('orden')
      return c.json((data ?? []).map((x) => ({ category_id: String(x.xtream_id), category_name: x.nombre, parent_id: 0 })))
    }
    case 'get_live_streams': {
      const p = await permitidos(cred)
      const { data } = await db.from('streaming_canales').select('id, xtream_id, nombre, logo_url, created_at, streaming_categorias(xtream_id)').eq('tenant_id', t).eq('activo', true).order('nombre')
      let lista = (data ?? []).filter((x) => !p.canales || p.canales.has(x.id))
      if (q.category_id) lista = lista.filter((x) => String((x.streaming_categorias as unknown as { xtream_id: number } | null)?.xtream_id) === q.category_id)
      return c.json(lista.map((x, i) => ({ num: i + 1, name: x.nombre, stream_type: 'live', stream_id: x.xtream_id, stream_icon: x.logo_url ?? '', epg_channel_id: null, added: ts(x.created_at), category_id: String((x.streaming_categorias as unknown as { xtream_id: number } | null)?.xtream_id ?? ''), custom_sid: '', tv_archive: 0, direct_source: '', tv_archive_duration: 0 })))
    }
    case 'get_vod_streams': case 'get_series': {
      const tipo = q.action === 'get_vod_streams' ? 'pelicula' : 'serie'
      const p = await permitidos(cred)
      const { data } = await db.from('streaming_contenido').select('id, xtream_id, titulo, portada_url, sinopsis, anio, puntuacion, generos, created_at, estado_proceso, streaming_categorias(xtream_id)').eq('tenant_id', t).eq('tipo', tipo).eq('activo', true).order('titulo')
      let lista = (data ?? []).filter((x) => (tipo === 'serie' || x.estado_proceso === 'listo') && (!p.contenido || p.contenido.has(x.id)))
      if (q.category_id) lista = lista.filter((x) => String((x.streaming_categorias as unknown as { xtream_id: number } | null)?.xtream_id) === q.category_id)
      const cat = (x: (typeof lista)[number]) => String((x.streaming_categorias as unknown as { xtream_id: number } | null)?.xtream_id ?? '')
      return c.json(lista.map((x, i) => tipo === 'pelicula'
        ? { num: i + 1, name: x.titulo, stream_type: 'movie', stream_id: x.xtream_id, stream_icon: x.portada_url ?? '', rating: String(x.puntuacion ?? ''), rating_5based: (Number(x.puntuacion ?? 0) / 2).toFixed(1), added: ts(x.created_at), category_id: cat(x), container_extension: 'm3u8', custom_sid: '', direct_source: '' }
        : { num: i + 1, name: x.titulo, series_id: x.xtream_id, cover: x.portada_url ?? '', plot: x.sinopsis ?? '', genre: x.generos ?? '', releaseDate: x.anio ? `${x.anio}-01-01` : '', rating: String(x.puntuacion ?? ''), rating_5based: (Number(x.puntuacion ?? 0) / 2).toFixed(1), last_modified: ts(x.created_at), category_id: cat(x) }))
    }
    case 'get_vod_info': {
      const { data: x } = await db.from('streaming_contenido').select('xtream_id, titulo, portada_url, sinopsis, anio, puntuacion, generos, duracion_segundos, tipo').eq('tenant_id', t).eq('xtream_id', Number(q.vod_id) || 0).eq('tipo', 'pelicula').maybeSingle()
      if (!x) return c.json({ info: {}, movie_data: {} })
      return c.json({ info: { name: x.titulo, movie_image: x.portada_url ?? '', plot: x.sinopsis ?? '', genre: x.generos ?? '', releasedate: x.anio ? `${x.anio}-01-01` : '', rating: String(x.puntuacion ?? ''), duration_secs: x.duracion_segundos ?? 0 }, movie_data: { stream_id: x.xtream_id, name: x.titulo, container_extension: 'm3u8' } })
    }
    case 'get_series_info': {
      const { data: s } = await db.from('streaming_contenido').select('id, xtream_id, titulo, portada_url, sinopsis, anio, puntuacion, generos').eq('tenant_id', t).eq('xtream_id', Number(q.series_id) || 0).eq('tipo', 'serie').maybeSingle()
      if (!s) return c.json({ seasons: [], info: {}, episodes: {} })
      const { data: eps } = await db.from('streaming_episodios').select('xtream_id, temporada, numero, titulo, sinopsis, duracion_segundos, estado_proceso').eq('serie_id', s.id).order('temporada').order('numero')
      const episodes: Record<string, unknown[]> = {}
      for (const e of (eps ?? []).filter((e) => e.estado_proceso === 'listo')) (episodes[String(e.temporada)] ??= []).push({ id: String(e.xtream_id), episode_num: e.numero, title: e.titulo, container_extension: 'm3u8', info: { plot: e.sinopsis ?? '', duration_secs: e.duracion_segundos ?? 0, movie_image: s.portada_url ?? '' }, season: e.temporada })
      return c.json({ seasons: Object.keys(episodes).map((n) => ({ season_number: Number(n), name: `Temporada ${n}` })), info: { name: s.titulo, cover: s.portada_url ?? '', plot: s.sinopsis ?? '', genre: s.generos ?? '', rating: String(s.puntuacion ?? '') }, episodes })
    }
    default: return c.json([])
  }
})

const noAutorizado = (c: Context) => c.text('Credenciales inválidas', 401)
const idDe = (f: string) => Number(f.replace(/\.[a-z0-9]+$/i, '')) || 0
const MIME: Record<string, string> = { '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t' }
const noCache = { 'Cache-Control': 'no-cache' }

function servirArchivo(raiz: string, rel: string): Response {
  const ruta = normalize(join(raiz, rel))
  if (ruta !== resolve(raiz) && !ruta.startsWith(resolve(raiz) + sep)) return new Response('No encontrado', { status: 404 }) // path traversal
  if (!existsSync(ruta) || !statSync(ruta).isFile()) return new Response('No encontrado', { status: 404 })
  const ext = ruta.slice(ruta.lastIndexOf('.'))
  return new Response(Readable.toWeb(createReadStream(ruta)) as unknown as ReadableStream, { headers: { 'Content-Type': MIME[ext] ?? 'application/octet-stream', ...noCache } })
}

// En vivo: /live/usuario/clave/123.m3u8 (playlist reescrita) y /live/usuario/clave/seg/123/seg00001.ts
xtream.get('/live/:u/:p/:file', async (c) => {
  const cred = await autenticar(c.req.param('u'), c.req.param('p')); if (!cred) return noAutorizado(c)
  if (!registrarPedido(cred.id, ipDe(c), cred.max_conexiones)) return c.text('Máximo de conexiones alcanzado', 403)
  const { data: canal } = await db.from('streaming_canales').select('id, estado').eq('tenant_id', cred.tenant_id).eq('xtream_id', idDe(c.req.param('file'))).eq('activo', true).maybeSingle()
  if (!canal) return c.text('Canal no encontrado', 404)
  const p = await permitidos(cred); if (p.canales && !p.canales.has(canal.id)) return c.text('Canal no incluido en tu plan', 403)
  const lista = join(carpetaCanal(canal.id), 'index.m3u8')
  if (!existsSync(lista)) return c.text('Canal sin transmisión', 404)
  const xid = idDe(c.req.param('file'))
  const texto = readFileSync(lista, 'utf8').split('\n').map((l) => (l && !l.startsWith('#') ? `seg/${xid}/${l.trim()}` : l)).join('\n')
  return new Response(texto, { headers: { 'Content-Type': MIME['.m3u8']!, ...noCache } })
})
xtream.get('/live/:u/:p/seg/:xid/:name', async (c) => {
  const cred = await autenticar(c.req.param('u'), c.req.param('p')); if (!cred) return noAutorizado(c)
  if (!registrarPedido(cred.id, ipDe(c), cred.max_conexiones)) return c.text('Máximo de conexiones alcanzado', 403)
  const { data: canal } = await db.from('streaming_canales').select('id').eq('tenant_id', cred.tenant_id).eq('xtream_id', Number(c.req.param('xid')) || 0).maybeSingle()
  if (!canal) return c.text('Canal no encontrado', 404)
  return servirArchivo(carpetaCanal(canal.id), c.req.param('name'))
})

// VOD / series: /movie/u/p/12.m3u8 → master; los segmentos salen por /movie/u/p/f/12/<ruta>
async function carpetaVod(cred: Cred, tipo: 'movie' | 'series', xid: number): Promise<string | null> {
  const tabla = tipo === 'movie' ? 'streaming_contenido' : 'streaming_episodios'
  const { data } = await db.from(tabla).select('id, carpeta_hls, estado_proceso').eq('tenant_id', cred.tenant_id).eq('xtream_id', xid).maybeSingle()
  if (!data || data.estado_proceso !== 'listo' || !data.carpeta_hls) return null
  const p = await permitidos(cred)
  if (p.contenido) {
    let contenidoId = data.id as string
    if (tipo === 'series') { const { data: e } = await db.from('streaming_episodios').select('serie_id').eq('id', data.id).single(); contenidoId = e?.serie_id as string }
    if (!p.contenido.has(contenidoId)) return null
  }
  return data.carpeta_hls as string
}
for (const tipo of ['movie', 'series'] as const) {
  xtream.get(`/${tipo}/:u/:p/:file`, async (c) => {
    const cred = await autenticar(c.req.param('u'), c.req.param('p')); if (!cred) return noAutorizado(c)
    if (!registrarPedido(cred.id, ipDe(c), cred.max_conexiones)) return c.text('Máximo de conexiones alcanzado', 403)
    const dir = await carpetaVod(cred, tipo, idDe(c.req.param('file'))); if (!dir) return c.text('No encontrado', 404)
    const texto = readFileSync(join(dir, 'master.m3u8'), 'utf8').split('\n').map((l) => (l && !l.startsWith('#') ? `f/${idDe(c.req.param('file'))}/${l.trim()}` : l)).join('\n')
    return new Response(texto, { headers: { 'Content-Type': MIME['.m3u8']!, ...noCache } })
  })
  xtream.get(`/${tipo}/:u/:p/f/:xid/*`, async (c) => {
    const cred = await autenticar(c.req.param('u'), c.req.param('p')); if (!cred) return noAutorizado(c)
    if (!registrarPedido(cred.id, ipDe(c), cred.max_conexiones)) return c.text('Máximo de conexiones alcanzado', 403)
    const dir = await carpetaVod(cred, tipo, Number(c.req.param('xid')) || 0); if (!dir) return c.text('No encontrado', 404)
    const rel = decodeURIComponent(c.req.path.split(`/f/${c.req.param('xid')}/`)[1] ?? '')
    return servirArchivo(dir, rel)
  })
}
void env
