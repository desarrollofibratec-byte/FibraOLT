// Topología: jerarquía, capacidad, integridad (triggers), árbol, impacto y cupo PON — rutas reales contra la base real.
// La limpieza borra SOLO lo que crea este test, por id.
import 'dotenv/config'
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../server/src/lib/supabase.ts'
import { env } from '../server/src/env.ts'
import { infra } from '../server/src/routes/infra.ts'
import { infraTopologia } from '../server/src/routes/infra-topologia.ts'
import { exigirCupoPon, ocupacion } from '../server/src/lib/infra-topologia.ts'

;(db.auth as unknown as { getUser: unknown }).getUser = async () => ({ data: { user: { id: '00000000-0000-0000-0000-0000000000aa', factors: [] } }, error: null })
const app = new Hono()
app.route('/infra', infra); app.route('/infra', infraTopologia)
app.onError((e, c) => c.json({ error: (e as Error).message }, ((e as { status?: number }).status ?? 500) as 400))
const call = async (m: string, p: string, b?: unknown) => {
  const r = await app.request(p, { method: m, headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
  return { status: r.status, body: (await r.json().catch(() => null)) as any }
}
let fallos = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, ok ? '' : x); if (!ok) fallos++ }
const T = env.defaultTenantId
const NADA = '00000000-0000-0000-0000-000000000099'

const ids = { olt: '', sitio: '', clientes: [] as string[], elementos: [] as string[], rutas: [] as string[] }
try {
  t('ocupación: niveles', ocupacion(10, 100).nivel === 'ok' && ocupacion(70, 100).nivel === 'alto' && ocupacion(90, 100).nivel === 'critico' && ocupacion(100, 100).nivel === 'lleno' && ocupacion(5, null).nivel === 'sin_dato' && ocupacion(130, 128).libres === 0)

  // ---- sitio + OLT + ONTs ----
  let r = await call('POST', '/infra/sitios', { nombre: '__Sitio test', tipo: 'central', lat: 19.8, lng: -99.9 })
  t('crear sitio', r.status === 201, JSON.stringify(r.body)); ids.sitio = r.body.id
  t('sitio duplicado → 409', (await call('POST', '/infra/sitios', { nombre: '__Sitio test' })).status === 409)
  t('sitio con solo latitud se rechaza', (await call('POST', '/infra/sitios', { nombre: '__x', lat: 10 })).status === 400)
  t('tipo de sitio inválido se rechaza', (await call('POST', '/infra/sitios', { nombre: '__x', tipo: 'castillo' })).status === 400)
  const { data: olt } = await db.from('olt_devices').insert({ nombre: '__test_topo__', host: '127.0.0.1', brand: 'huawei', username: 'u', password: 'p' }).select('id').single()
  ids.olt = olt!.id
  r = await call('PATCH', `/infra/olts/${ids.olt}/sitio`, { sitio_id: ids.sitio, rack: 'R1' })
  t('asignar OLT a un sitio y rack', r.status === 200 && r.body.sitio_id === ids.sitio && r.body.rack === 'R1')
  t('sitio inexistente → 404', (await call('PATCH', `/infra/olts/${ids.olt}/sitio`, { sitio_id: NADA })).status === 404)
  await db.from('olt_ont_inventory').insert([1, 2, 3].map((i) => ({ tenant_id: T, olt_id: ids.olt, frame: 0, slot: 1, port: 8, ont_id: i, serial: `HWTC0000000${i}`, run_state: i === 3 ? 'offline' : 'online', descripcion: `ONT ${i}` })))

  // ---- cupo del puerto PON ----
  r = await call('PUT', '/infra/puertos-pon', { olt_id: ids.olt, frame: 0, slot: 1, port: 8, capacidad: 4, vlan: 100, perfil: 'Residencial' })
  t('registrar capacidad del puerto PON', r.status === 200 && r.body.capacidad === 4)
  t('bajar la capacidad por debajo de las ONUs registradas → 409', (await call('PUT', '/infra/puertos-pon', { olt_id: ids.olt, frame: 0, slot: 1, port: 8, capacidad: 2 })).status === 409)
  const cupo = await call('GET', `/infra/capacidad-pon?olt=${ids.olt}&frame=0&slot=1&port=8`)
  t('capacidad-pon: 3 de 4 = 75 % (alto) con advertencia', cupo.body.usados === 3 && cupo.body.nivel === 'alto' && /75/.test(cupo.body.advertencia ?? ''), JSON.stringify(cupo.body))
  const ok1 = await exigirCupoPon(T, ids.olt, 0, 1, 8)
  t('exigirCupoPon permite mientras haya lugar', ok1.libres === 1)
  await call('PUT', '/infra/puertos-pon', { olt_id: ids.olt, frame: 0, slot: 1, port: 8, capacidad: 3 })
  let bloqueo = ''; try { await exigirCupoPon(T, ids.olt, 0, 1, 8) } catch (e) { bloqueo = (e as Error).message }
  t('puerto lleno BLOQUEA el registro', /está lleno/.test(bloqueo), bloqueo)
  await call('PUT', '/infra/puertos-pon', { olt_id: ids.olt, frame: 0, slot: 1, port: 8, capacidad: 64 })
  r = await call('GET', `/infra/puertos-pon?olt_id=${ids.olt}`)
  t('lista de puertos PON con ocupación y estados', r.body.length === 1 && r.body[0].usados === 3 && r.body[0].en_linea === 2 && r.body[0].fuera_de_linea === 1 && r.body[0].vlan === 100, JSON.stringify(r.body))

  // ---- jerarquía: splitter (1:2) → NAP → clientes ----
  r = await call('POST', '/infra/elementos', { nombre: '__SPL-1', tipo: 'splitter', lat: 19.8, lng: -99.9, capacidad_puertos: 2, olt_id: ids.olt, pon_frame: 0, pon_slot: 1, pon_port: 8, sitio_id: ids.sitio })
  t('splitter de cabecera conectado al PON', r.status === 201 && r.body.olt_id === ids.olt && r.body.pon_port === 8, JSON.stringify(r.body)); const spl = r.body.id; ids.elementos.push(spl)
  r = await call('POST', '/infra/elementos', { nombre: '__NAP-A', tipo: 'caja_nap', lat: 19.81, lng: -99.91, capacidad_puertos: 3, parent_id: spl, olt_id: ids.olt, pon_slot: 1, pon_port: 9 })
  t('NAP colgada del splitter (hereda el PON: sus propios campos PON se limpian)', r.status === 201 && r.body.parent_id === spl && r.body.olt_id === null, JSON.stringify(r.body)); const napA = r.body.id; ids.elementos.push(napA)
  r = await call('POST', '/infra/elementos', { nombre: '__NAP-B', tipo: 'caja_nap', lat: 19.82, lng: -99.92, capacidad_puertos: 2, parent_id: spl }); const napB = r.body.id; ids.elementos.push(napB)
  t('segunda NAP en el splitter', r.status === 201)
  r = await call('POST', '/infra/elementos', { nombre: '__NAP-C', tipo: 'caja_nap', lat: 19.83, lng: -99.93, capacidad_puertos: 2, parent_id: spl })
  t('splitter 1:2 lleno: una tercera NAP se rechaza (409)', r.status === 409 && /no tiene puertos libres/.test(r.body.error), JSON.stringify(r.body)); if (r.body.id) ids.elementos.push(r.body.id)
  r = await call('PATCH', `/infra/elementos/${spl}`, { parent_id: napA })
  t('ciclo en la red se rechaza', r.status === 409 && /ciclo/.test(r.body.error), JSON.stringify(r.body))
  r = await call('PATCH', `/infra/elementos/${spl}`, { capacidad_puertos: 1 })
  t('no se puede bajar la capacidad por debajo de lo ocupado', r.status === 409 && /ocupados/.test(r.body.error), JSON.stringify(r.body))
  r = await call('POST', '/infra/elementos', { nombre: '__x', tipo: 'otro', lat: 1, lng: 1, parent_id: NADA })
  t('elemento superior inexistente se rechaza', r.status >= 400); if (r.body?.id) ids.elementos.push(r.body.id)
  r = await call('POST', '/infra/elementos', { nombre: '__x', tipo: 'caja_nap', lat: 1, lng: 1, capacidad_puertos: 0 })
  t('capacidad 0 se rechaza', r.status === 400); if (r.body?.id) ids.elementos.push(r.body.id)
  r = await call('POST', '/infra/elementos', { nombre: '__x', tipo: 'caja_nap', lat: 1, lng: 1, olt_id: NADA, pon_slot: 1, pon_port: 1 })
  t('PON de una OLT inexistente se rechaza', r.status === 404); if (r.body?.id) ids.elementos.push(r.body.id)

  // ---- clientes en la NAP ----
  const cs = await db.from('clientes').insert([1, 2, 3, 4].map((i) => ({ tenant_id: T, nombre_completo: `__Topo ${i}`, telefono: `55000000${i}0` }))).select('id')
  ids.clientes.push(...cs.data!.map((x) => x.id))
  const mk = async (i: number, extra: Record<string, unknown> = {}) => (await db.from('contratos').insert({ tenant_id: T, cliente_id: ids.clientes[i]!, numero: `TOPO-${Date.now()}-${i}`, ...extra }).select('id').single()).data!.id as string
  const k1 = await mk(0, { olt_device_id: ids.olt, olt_frame: 0, olt_slot: 1, olt_port: 8, olt_ont_id: 1 })
  const k2 = await mk(1, { olt_device_id: ids.olt, olt_frame: 0, olt_slot: 1, olt_port: 8, olt_ont_id: 2 })
  const k3 = await mk(2), k4 = await mk(3)
  r = await call('PATCH', `/infra/contratos/${k1}/nap`, { nap_id: napA })
  t('asignar cliente a la NAP: puerto automático = 1', r.status === 200 && r.body.nap_puerto === 1, JSON.stringify(r.body))
  r = await call('PATCH', `/infra/contratos/${k2}/nap`, { nap_id: napA })
  t('segundo cliente: puerto 2', r.body.nap_puerto === 2)
  r = await call('PATCH', `/infra/contratos/${k3}/nap`, { nap_id: napA, nap_puerto: 2 })
  t('puerto ya ocupado → 409', r.status === 409, JSON.stringify(r.body))
  r = await call('PATCH', `/infra/contratos/${k3}/nap`, { nap_id: napA, nap_puerto: 9 })
  t('puerto inexistente en la caja → 409', r.status === 409 && /no existe/.test(r.body.error), JSON.stringify(r.body))
  r = await call('PATCH', `/infra/contratos/${k3}/nap`, { nap_id: napA })
  t('tercer cliente llena la NAP (3 de 3)', r.status === 200 && r.body.nap_puerto === 3)
  r = await call('PATCH', `/infra/contratos/${k4}/nap`, { nap_id: napA })
  t('NAP llena: el cuarto cliente se rechaza', r.status === 409 && /libres|llena/.test(r.body.error), JSON.stringify(r.body))
  r = await call('GET', `/infra/elementos/${napA}/puertos`)
  t('mapa de puertos: 3 de 3, lleno, sin siguiente libre', r.body.usados === 3 && r.body.nivel === 'lleno' && r.body.siguiente_libre === null && r.body.puertos[1].contrato?.cliente?.nombre_completo === '__Topo 2', JSON.stringify(r.body).slice(0, 300))
  r = await call('DELETE', `/infra/elementos/${napA}`)
  t('no se borra una NAP con clientes (409 claro)', r.status === 409 && /No se puede borrar/.test(r.body.error), JSON.stringify(r.body))
  r = await call('DELETE', `/infra/elementos/${spl}`)
  t('no se borra un splitter con elementos colgando', r.status === 409)
  r = await call('PATCH', `/infra/contratos/${k3}/nap`, { nap_id: null })
  t('quitar el cliente de la NAP libera el puerto', r.status === 200 && r.body.nap_id === null && r.body.nap_puerto === null)
  r = await call('PATCH', `/infra/contratos/${k4}/nap`, { nap_id: napA })
  t('el puerto liberado se reutiliza', r.status === 200 && r.body.nap_puerto === 3)

  // ---- árbol ----
  r = await call('GET', '/infra/arbol')
  const sitioN = r.body.arbol.find((n: any) => n.id === ids.sitio)
  const oltN = sitioN?.hijos.find((n: any) => n.id === ids.olt)
  const ponN = oltN?.hijos[0]
  const splN = ponN?.hijos.find((n: any) => n.id === spl)
  t('árbol: Sitio → OLT → PON → Splitter → NAP', !!sitioN && !!oltN && ponN?.tipo === 'pon' && !!splN && splN.hijos.length === 2 && splN.hijos.some((h: any) => h.id === napA), JSON.stringify(r.body.arbol.map((n: any) => n.nombre)))
  t('árbol: ocupación del PON, del splitter y de la NAP', ponN.ocupacion.usados === 3 && splN.ocupacion.usados === 2 && splN.ocupacion.nivel === 'lleno' && splN.hijos.find((h: any) => h.id === napA).ocupacion.clientes === 3, JSON.stringify([ponN.ocupacion, splN.ocupacion]))
  t('árbol: los puntos al límite aparecen como críticos', r.body.criticos.some((x: any) => x.id === spl) && r.body.criticos.some((x: any) => x.id === napA))
  t('resumen con totales', r.body.resumen.splitters >= 1 && r.body.resumen.naps >= 2 && r.body.resumen.clientes_en_nap >= 3)

  // ---- impacto ----
  r = await call('GET', `/infra/impacto/elemento/${napA}`)
  t('impacto de una NAP: sus 3 clientes con puerto', r.body.resumen.clientes === 3 && r.body.clientes.map((c: any) => c.nap_puerto).join() === '1,2,3', JSON.stringify(r.body.resumen))
  t('impacto: une el estado real de la ONU del cliente', r.body.clientes.find((c: any) => c.numero.endsWith('-0')).estado_onu === 'online' && r.body.resumen.onus_en_linea === 2, JSON.stringify(r.body.resumen))
  r = await call('GET', `/infra/impacto/elemento/${spl}`)
  t('impacto de un splitter incluye lo de sus NAP hijas', r.body.resumen.clientes === 3, JSON.stringify(r.body.resumen))
  r = await call('GET', `/infra/impacto/pon/${ids.olt}:0:1:8`)
  t('impacto de un PON: clientes de la cascada + ONUs sin contrato', r.body.resumen.clientes >= 3 && r.body.resumen.onus_sin_contrato === 1 && r.body.onus_sin_contrato[0].serial === 'HWTC00000003', JSON.stringify(r.body.resumen))
  r = await call('GET', `/infra/impacto/olt/${ids.olt}`); t('impacto de la OLT', r.status === 200 && r.body.resumen.onus_fuera_de_linea === 1)
  r = await call('GET', `/infra/impacto/sitio/${ids.sitio}`); t('impacto del sitio = OLT + elementos', r.body.resumen.clientes >= 3, JSON.stringify(r.body.resumen))
  t('impacto de algo inexistente → 404', (await call('GET', `/infra/impacto/elemento/${NADA}`)).status === 404)
  t('tipo de impacto inválido → 400', (await call('GET', '/infra/impacto/planeta/x')).status === 400)

  // ---- rutas de fibra ----
  r = await call('POST', '/infra/rutas', { nombre: '__Troncal', desde_olt_id: ids.olt, hasta_elemento_id: spl, hilos: 12, longitud_m: 1500, puntos: [[19.8, -99.9], [19.805, -99.905]] })
  t('crear ruta OLT → splitter con trazado', r.status === 201 && r.body.puntos.length === 2, JSON.stringify(r.body))
  const ruta = r.body.id; ids.rutas.push(ruta)
  t('ruta con dos orígenes se rechaza', (await call('POST', '/infra/rutas', { nombre: '__x', desde_olt_id: ids.olt, desde_sitio_id: ids.sitio, hasta_elemento_id: spl })).status === 400)
  t('ruta sin destino se rechaza', (await call('POST', '/infra/rutas', { nombre: '__x', desde_olt_id: ids.olt })).status === 400)
  t('trazado inválido se rechaza', (await call('POST', '/infra/rutas', { nombre: '__x', desde_olt_id: ids.olt, hasta_elemento_id: spl, puntos: [[200, 0]] })).status === 400)
  t('extremo inexistente → 404', (await call('POST', '/infra/rutas', { nombre: '__x', desde_olt_id: ids.olt, hasta_elemento_id: NADA })).status === 404)
  r = await call('PATCH', `/infra/rutas/${ruta}`, { hilos: 24 }); t('editar solo los hilos conserva los extremos', r.status === 200 && r.body.hilos === 24 && r.body.hasta_elemento_id === spl)
} finally {
  // Limpieza SOLO de lo que creó este test (por id): nunca por patrones de nombre.
  if (ids.clientes.length) await db.from('contratos').delete().in('cliente_id', ids.clientes)
  if (ids.rutas.length) await db.from('infra_rutas').delete().in('id', ids.rutas)
  for (const id of ids.elementos.slice().reverse()) await db.from('infra_elementos').delete().eq('id', id)
  if (ids.clientes.length) await db.from('clientes').delete().in('id', ids.clientes)
  if (ids.olt) await db.from('olt_devices').delete().eq('id', ids.olt)
  if (ids.sitio) await db.from('infra_sitios').delete().eq('id', ids.sitio)
}
process.exitCode = fallos ? 1 : 0
