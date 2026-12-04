// Infraestructura + Inventario: rutas reales (Hono) contra la base real; el JWT se simula en el proceso de prueba. Todo se borra al final.
import 'dotenv/config'
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../server/src/lib/supabase.ts'
import { env } from '../server/src/env.ts'
import { infra } from '../server/src/routes/infra.ts'
import { inventario } from '../server/src/routes/inventario.ts'

// Solo en este proceso de prueba: el token falso se acepta
;(db.auth as unknown as { getUser: unknown }).getUser = async () => ({ data: { user: { id: '00000000-0000-0000-0000-0000000000aa', factors: [] } }, error: null })
const app = new Hono()
app.route('/infra', infra); app.route('/inventario', inventario)
app.onError((e, c) => c.json({ error: (e as Error).message }, (e as { status?: number }).status as 400 ?? 500))
const call = async (m: string, p: string, b?: unknown) => {
  const r = await app.request(p, { method: m, headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) })
  return { status: r.status, body: (await r.json().catch(() => null)) as any }
}
let fallos = 0
const t = (n: string, ok: boolean, x = '') => { console.log(ok ? 'OK  ' : 'FAIL', n, ok ? '' : x); if (!ok) fallos++ }
const T = env.defaultTenantId

const ids = { olt: '', clientes: [] as string[], items: [] as string[], elementos: [] as string[] }
try {
  // ---- elementos pasivos ----
  let r = await call('POST', '/infra/elementos', { nombre: '__NAP test', tipo: 'caja_nap', lat: 19.43, lng: -99.13, spliteo: '1:8' })
  t('crear elemento', r.status === 201 && r.body.tipo === 'caja_nap', JSON.stringify(r.body)); ids.elementos.push(r.body.id)
  const el = r.body.id
  t('latitud fuera de rango se rechaza', (await call('POST', '/infra/elementos', { nombre: 'x', lat: 120, lng: 0 })).status === 400)
  t('coordenada vacía se rechaza', (await call('POST', '/infra/elementos', { nombre: 'x', lat: '', lng: 0 })).status === 400)
  t('tipo inválido se rechaza', (await call('POST', '/infra/elementos', { nombre: 'x', tipo: 'nave', lat: 1, lng: 1 })).status === 400)
  r = await call('PATCH', `/infra/elementos/${el}`, { lat: 19.5, lng: -99.2 })
  t('arrastrar = PATCH solo con lat/lng conserva el resto', r.status === 200 && r.body.lat === 19.5 && r.body.nombre === '__NAP test' && r.body.spliteo === '1:8', JSON.stringify(r.body))
  r = await call('PATCH', `/infra/elementos/${el}`, { activo: false })
  t('desactivar elemento', r.body.activo === false && r.body.lat === 19.5)
  t('PATCH vacío se rechaza', (await call('PATCH', `/infra/elementos/${el}`, {})).status === 400)
  t('elemento inexistente → 404', (await call('PATCH', '/infra/elementos/00000000-0000-0000-0000-000000000099', { lat: 1 })).status === 404)

  // ---- OLT + ONT activa + cliente/contrato vinculados ----
  const { data: olt } = await db.from('olt_devices').insert({ nombre: '__test_infra__', host: '127.0.0.1', brand: 'huawei', username: 'u', password: 'p' }).select('id').single()
  ids.olt = olt!.id
  await db.from('olt_ont_inventory').insert([
    { tenant_id: T, olt_id: ids.olt, frame: 0, slot: 1, port: 8, ont_id: 3, serial: 'HWTCAABBCCDD', run_state: 'online', rx_power_dbm: -20.1, tx_power_dbm: 2.2, olt_rx_power_dbm: -21.5, descripcion: 'Casa Test' },
    { tenant_id: T, olt_id: ids.olt, frame: 0, slot: 1, port: 8, ont_id: 4, serial: 'HWTC11223344', run_state: 'offline' },
  ])
  const { data: cli } = await db.from('clientes').insert({ tenant_id: T, nombre_completo: '__Inv Test', lat: 19.4, lng: -99.1 }).select('id').single()
  const { data: cli2 } = await db.from('clientes').insert({ tenant_id: T, nombre_completo: '__Inv Test 2' }).select('id').single()
  ids.clientes.push(cli!.id, cli2!.id)
  const { data: k } = await db.from('contratos').insert({ tenant_id: T, cliente_id: cli!.id, numero: `TST-${Date.now()}`, olt_device_id: ids.olt, olt_frame: 0, olt_slot: 1, olt_port: 8, olt_ont_id: 3 }).select('id, numero').single()

  r = await call('GET', '/infra/ont-ubicaciones')
  const mia = (r.body as any[]).find((o) => o.serial === 'HWTCAABBCCDD')
  t('ONTs activas: solo las online, con potencias y sin ubicación aún', !!mia && mia.rxPowerDbm === -20.1 && mia.oltRxPowerDbm === -21.5 && mia.lat === null && !(r.body as any[]).some((o) => o.serial === 'HWTC11223344'), JSON.stringify(mia))
  r = await call('PATCH', '/infra/ont-ubicaciones', { olt_id: ids.olt, serial: 'HWTCAABBCCDD', lat: 19.41, lng: -99.11 })
  t('ubicar ONT (upsert)', r.status === 200 && r.body.lat === 19.41)
  r = await call('PATCH', '/infra/ont-ubicaciones', { olt_id: ids.olt, serial: 'HWTCAABBCCDD', lat: 19.42, lng: -99.12 })
  const cuenta = (await db.from('ont_ubicaciones').select('id', { count: 'exact', head: true }).eq('olt_id', ids.olt)).count
  t('ubicar de nuevo actualiza, no duplica', r.status === 200 && cuenta === 1, String(cuenta))
  t('OLT ajena/inexistente → 404', (await call('PATCH', '/infra/ont-ubicaciones', { olt_id: '00000000-0000-0000-0000-000000000099', serial: 'X', lat: 1, lng: 1 })).status === 404)
  t('auto-ubicar rechaza radio absurdo', (await call('POST', '/infra/ont-ubicaciones/auto-ubicar', { lat: 19, lng: -99, radio_km: 500 })).status === 400)
  t('clientes con coordenadas aparecen en el mapa', ((await call('GET', '/infra/onus')).body as any[]).some((c) => c.id === cli!.id))

  // ---- inventario ----
  r = await call('POST', '/inventario/items', { nombre: '__ONT test', categoria: 'ont', serial: 'hwtcaabbccdd', marca: 'Huawei' })
  t('crear ítem (serial normalizado a mayúsculas, sin cliente = disponible)', r.status === 201 && r.body.serial === 'HWTCAABBCCDD' && r.body.estado === 'disponible' && r.body.cliente_id === null, JSON.stringify(r.body)); ids.items.push(r.body.id)
  const it = r.body.id
  t('categoría inválida se rechaza', (await call('POST', '/inventario/items', { nombre: 'x', categoria: 'nave' })).status === 400)
  t('cantidad negativa se rechaza', (await call('POST', '/inventario/items', { nombre: 'x', cantidad: -1 })).status === 400)
  r = await call('POST', `/inventario/items/${it}/asignar`, { clienteId: cli2!.id, contratoId: k!.id })
  t('asignar con un contrato que NO es del cliente → 400', r.status === 400 && /no pertenece/.test(r.body.error), JSON.stringify(r.body))
  r = await call('POST', `/inventario/items/${it}/asignar`, { clienteId: cli!.id, contratoId: k!.id })
  t('asignar al cliente correcto → asignado', r.status === 200 && r.body.estado === 'asignado' && r.body.clientes?.id === cli!.id && r.body.contratos?.numero === k!.numero, JSON.stringify(r.body))
  r = await call('POST', `/inventario/items/${it}/desasignar`)
  t('desasignar vuelve a bodega (disponible)', r.body.estado === 'disponible' && r.body.cliente_id === null && r.body.contrato_id === null)

  r = await call('POST', '/inventario/escanear', { serial: 'HWTCAABBCCDD' })
  t('escanear serial existente suma 1', r.body.existe === true && r.body.item.cantidad === 2, JSON.stringify(r.body))
  r = await call('POST', '/inventario/escanear', { serial: 'NOEXISTE9999' })
  t('escanear serial nuevo ofrece registrarlo', r.body.existe === false)

  r = await call('GET', '/inventario/lookup-serial/48575443AABBCCDD')
  t('lookup-serial: hex crudo encuentra la ONT Huawei por equivalencia de formato', r.body.encontrado && r.body.origen === 'olt_huawei' && r.body.coincidenciaExacta === true && r.body.marca === 'Huawei', JSON.stringify(r.body))
  r = await call('GET', '/inventario/lookup-serial/ZZZZAABBCCDD')
  t('lookup-serial: coincidencia por los últimos 8 se marca NO exacta', r.body.encontrado && r.body.coincidenciaExacta === false, JSON.stringify(r.body))
  r = await call('GET', '/inventario/lookup-serial/5A54454711223399')
  t('lookup-serial: sin match deduce el fabricante del serial (ZTEG→ZTE)', r.body.encontrado && r.body.origen === 'serial' && r.body.marca === 'ZTE', JSON.stringify(r.body))
  t('lookup-serial: prefijo ilegible y sin match → no encontrado', (await call('GET', '/inventario/lookup-serial/0011223344556677')).body.encontrado === false)

  r = await call('GET', '/inventario/lookup-contrato-por-serial/HWTCAABBCCDD')
  t('contrato por serial: exacto', r.body.encontrado && r.body.coincidenciaExacta && r.body.contratoId === k!.id && r.body.clienteId === cli!.id && r.body.clienteNombre === '__Inv Test', JSON.stringify(r.body))
  r = await call('GET', '/inventario/lookup-contrato-por-serial/XXXXAABBCCDD')
  t('contrato por serial: por sufijo de 8 (no exacto)', r.body.encontrado && r.body.coincidenciaExacta === false && r.body.contratoId === k!.id, JSON.stringify(r.body))
  r = await call('GET', '/inventario/lookup-contrato-por-serial/HWTC11223344')
  t('ONT sin contrato vinculado: explica el motivo', r.body.encontrado === false && /ningún contrato/.test(r.body.motivo), JSON.stringify(r.body))
  r = await call('GET', '/inventario/lookup-contrato-por-serial/NADA1234ABCD')
  t('serial fuera de la OLT: aclara que solo aplica a Huawei', r.body.encontrado === false && /Huawei/.test(r.body.motivo))

  r = await call('GET', '/inventario/sugerencias?categoria=ont')
  t('sugerencias por categoría sin duplicados', r.body.marcas.includes('Huawei') && new Set(r.body.marcas).size === r.body.marcas.length)
  r = await call('GET', `/inventario/items?q=${encodeURIComponent('__ONT')}&categoria=ont`)
  t('buscar por texto + categoría', r.body.length === 1 && r.body[0].id === it)
  t('búsqueda con caracteres de filtro no rompe la consulta', (await call('GET', `/inventario/items?q=${encodeURIComponent('a,b)(%_')}`)).status === 200)
  r = await call('GET', `/inventario/items?clienteId=${cli!.id}`); t('filtrar por cliente (ya sin asignar → vacío)', r.status === 200 && r.body.length === 0)
  t('clienteId mal formado → 400', (await call('GET', '/inventario/items?clienteId=abc')).status === 400)
} finally {
  if (ids.items.length) await db.from('inventario_items').delete().in('id', ids.items)
  await db.from('inventario_items').delete().eq('tenant_id', T).in('nombre', ['__ONT test']) // solo lo que crea este test
  if (ids.elementos.length) await db.from('infra_elementos').delete().in('id', ids.elementos)
  if (ids.clientes.length) { await db.from('contratos').delete().in('cliente_id', ids.clientes); await db.from('clientes').delete().in('id', ids.clientes) }
  if (ids.olt) await db.from('olt_devices').delete().eq('id', ids.olt)
}
process.exitCode = fallos ? 1 : 0
