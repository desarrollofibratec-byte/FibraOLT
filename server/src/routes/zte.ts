// ZTE (C300/C600/C620) — /api/zte-olt/*. Misma tabla olt_devices con brand='zte' (06 §6.0).
// Comandos CONFIRMADOS por manual: registro, VLAN, TCONT, onu-type, show pon onu information.
// NO CONFIRMADOS (6.7): eliminar, activar/desactivar, potencia, borrar VLAN/TCONT/tipo.
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { catalogRouter } from '../lib/catalog-router.ts'
import { getOlt, enablePass, conexion, type OltRow } from '../lib/olt.ts'
import { sincronizarOlt } from '../lib/ont-sync.ts'
import { exigirCupoPon } from '../lib/infra-topologia.ts'
import { enriquecerOnts } from '../lib/ont-enrich.ts'
import { HttpError, asInt, asStr, serialSafe, cliSafe } from '../lib/errors.ts'
import {
  runZteCommands, verificarFalloZte, zcmd,
  parseTcontProfiles, parseVlansRun, parseOnuTypes, type ZteCreds,
} from '../ssh/zte-client.ts'

const creds = (o: OltRow): ZteCreds => ({ ...conexion(o), enablePass: enablePass(o) })

async function ejecutar(o: OltRow, pasos: Parameters<typeof runZteCommands>[1], timeoutMs = 40_000) {
  const r = await runZteCommands(creds(o), pasos, { timeoutMs })
  const fallo = verificarFalloZte(r) // runZteCommands ya descarta el preludio enable/conf t
  if (fallo) throw new HttpError(502, `La OLT rechazó el comando — ${fallo}`)
  return r
}

// ---------------- Catálogos (CRUD contra el equipo) ----------------
export const zteVlans = catalogRouter({
  table: 'zte_vlans', brand: 'zte', orderBy: 'vlan_id',
  validar: (b) => ({ vlan_id: asInt(b.vlan_id, 'VLAN', 1, 4094) }),
  crear: async (olt, d) => { await ejecutar(olt, zcmd.crearVlan(Number(d.vlan_id))) },
  borrar: async (olt, f) => { await ejecutar(olt, zcmd.borrarVlan(Number(f.vlan_id))) }, // no confirmado
})
export const zteTcont = catalogRouter({
  table: 'zte_tcont_profiles', brand: 'zte', orderBy: 'nombre',
  validar: (b) => ({ nombre: cliSafe(asStr(b.nombre, 'Nombre', 40), 'Nombre').replace(/ /g, '-'), assured_kbps: asInt(b.assured_kbps, 'Assured', 0, 10_000_000), maximum_kbps: asInt(b.maximum_kbps, 'Maximum', 64, 10_000_000) }),
  crear: async (olt, d) => { await ejecutar(olt, zcmd.crearTcont(String(d.nombre), Number(d.assured_kbps), Number(d.maximum_kbps))) },
  borrar: async (olt, f) => { await ejecutar(olt, zcmd.borrarTcont(String(f.nombre))) }, // no confirmado
})
export const zteOnuTypes = catalogRouter({
  table: 'zte_onu_types', brand: 'zte', orderBy: 'nombre',
  validar: (b) => ({
    nombre: cliSafe(asStr(b.nombre, 'Nombre', 40), 'Nombre').replace(/ /g, '-'), pon_type: 'gpon',
    max_tcont: asInt(b.max_tcont ?? 8, 'max-tcont', 1, 64), max_gemport: asInt(b.max_gemport ?? 32, 'max-gemport', 1, 256),
    max_switch_perslot: asInt(b.max_switch_perslot ?? 8, 'max-switch', 1, 64), max_flow_perswitch: asInt(b.max_flow_perswitch ?? 8, 'max-flow', 1, 64),
    max_iphost: asInt(b.max_iphost ?? 5, 'max-iphost', 1, 16), puertos_eth: asInt(b.puertos_eth ?? 1, 'Puertos ETH', 0, 16), puertos_wifi: asInt(b.puertos_wifi ?? 0, 'Puertos WiFi', 0, 8),
  }),
  crear: async (olt, d) => {
    await ejecutar(olt, zcmd.crearOnuType({
      nombre: String(d.nombre), maxTcont: Number(d.max_tcont), maxGemport: Number(d.max_gemport), maxSwitch: Number(d.max_switch_perslot),
      maxFlow: Number(d.max_flow_perswitch), maxIphost: Number(d.max_iphost), eth: Number(d.puertos_eth), wifi: Number(d.puertos_wifi),
    }))
  },
  borrar: async (olt, f) => { await ejecutar(olt, zcmd.borrarOnuType(String(f.nombre))) }, // no confirmado
})

// ---------------- ONUs ----------------
export const zteOnts = new Hono<{ Variables: AuthVars }>()
zteOnts.use('*', requireAuth)
zteOnts.use('*', requirePermiso('olt'))

const pos = (c: { req: { param: (k: string) => string } }) => ({
  f: asInt(c.req.param('frame'), 'Frame', 0, 16), s: asInt(c.req.param('slot'), 'Slot', 0, 64),
  p: asInt(c.req.param('port'), 'Puerto', 1, 64), id: asInt(c.req.param('onuId'), 'ONU-ID', 1, 128),
})

zteOnts.get('/:oltId/onts', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'zte')
  const { data, error } = await db.from('zte_ont_inventory').select('*').eq('tenant_id', t).eq('olt_id', c.req.param('oltId')).order('slot').order('port').order('onu_id')
  if (error) throw new HttpError(500, error.message)
  return c.json(await enriquecerOnts(t, data ?? []))
})

async function siguienteId(t: string, oltId: string, f: number, s: number, p: number) {
  const { data } = await db.from('zte_ont_inventory').select('onu_id').eq('tenant_id', t).eq('olt_id', oltId).eq('frame', f).eq('slot', s).eq('port', p)
  const usados = new Set((data ?? []).map((r) => r.onu_id as number))
  for (let i = 1; i <= 128; i++) if (!usados.has(i)) return i
  throw new HttpError(409, 'El puerto no tiene ONU-ID libres')
}
zteOnts.get('/:oltId/onts-siguiente-id', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'zte')
  const q = c.req.query()
  return c.json({ onu_id: await siguienteId(t, c.req.param('oltId'), asInt(q.frame ?? 1, 'Frame'), asInt(q.slot ?? 1, 'Slot'), asInt(q.port, 'Puerto')) })
})

/** Registro — única secuencia probada completa end-to-end (06 §6.4). */
zteOnts.post('/:oltId/onts', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('oltId'), 'zte')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const f = asInt(b.frame ?? 1, 'Frame', 0, 16), s = asInt(b.slot ?? 1, 'Slot', 0, 64), p = asInt(b.port, 'Puerto', 1, 64)
  const serial = serialSafe(b.serial)
  // "type" y perfil TCONT se referencian por nombre libre: deben existir ya en la OLT
  const modelo = cliSafe(asStr(b.modelo, 'Modelo (type)', 40), 'Modelo')
  const tcont = cliSafe(asStr(b.tcont_profile, 'Perfil TCONT', 40), 'TCONT')
  const vlanUsuario = asInt(b.vlan_usuario, 'VLAN usuario', 1, 4094), vlanNucleo = asInt(b.vlan_nucleo, 'VLAN núcleo', 1, 4094)
  const eth = asInt(b.eth_port ?? 1, 'Puerto ETH', 1, 16)
  const nombre = cliSafe(String(b.nombre ?? serial), 'Nombre').replace(/ /g, '_').slice(0, 40)
  const descripcion = cliSafe(String(b.descripcion ?? nombre), 'Descripción').replace(/ /g, '_').slice(0, 60)
  const service = cliSafe(String(b.service_name ?? 'internet'), 'Servicio').replace(/ /g, '_')
  const cupo = await exigirCupoPon(t, olt.id, f, s, p) // 409 si el puerto PON está lleno
  const onuId = await siguienteId(t, olt.id, f, s, p)

  await ejecutar(olt, zcmd.registrarOnu({ frame: f, slot: s, port: p, onuId, modelo, serial, nombre, descripcion, tcont, vlanUsuario, vlanNucleo, ethPort: eth, service }), 60_000)

  const { data: mod } = await db.from('ont_models').select('id').eq('tenant_id', t).eq('nombre', modelo).maybeSingle()
  const { data, error } = await db.from('zte_ont_inventory').upsert({
    tenant_id: t, olt_id: olt.id, frame: f, slot: s, port: p, onu_id: onuId, serial, modelo, modelo_id: mod?.id ?? null,
    tcont_profile: tcont, vlan_usuario: vlanUsuario, vlan_nucleo: vlanNucleo, eth_port: eth, nombre, descripcion, service_name: service,
    run_state: 'offline', // hasta el próximo sync
    actualizado_at: new Date().toISOString(),
  }, { onConflict: 'olt_id,frame,slot,port,onu_id' }).select('*').single()
  if (error) throw new HttpError(500, error.message)
  return c.json({ ...data, advertencia: cupo.advertencia }, 201)
})

zteOnts.get('/:oltId/onts/:frame/:slot/:port/:onuId', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'zte'); const x = pos(c)
  const { data } = await db.from('zte_ont_inventory').select('*').eq('tenant_id', t).eq('olt_id', c.req.param('oltId')).eq('frame', x.f).eq('slot', x.s).eq('port', x.p).eq('onu_id', x.id).maybeSingle()
  if (!data) throw new HttpError(404, 'ONU no encontrada')
  return c.json(data)
})

for (const accion of ['activate', 'deactivate'] as const) {
  zteOnts.post(`/:oltId/onts/:frame/:slot/:port/:onuId/${accion}`, async (c) => {
    const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'), 'zte'); const x = pos(c)
    await ejecutar(olt, zcmd.adminOnu(x.f, x.s, x.p, x.id, accion === 'activate')) // no confirmado
    return c.json({ ok: true, accion })
  })
}

zteOnts.delete('/:oltId/onts/:frame/:slot/:port/:onuId', async (c) => {
  const t = c.get('tenantId'); const olt = await getOlt(t, c.req.param('oltId'), 'zte'); const x = pos(c)
  await ejecutar(olt, zcmd.eliminarOnu(x.f, x.s, x.p, x.id)) // no confirmado
  await db.from('zte_ont_inventory').delete().eq('tenant_id', t).eq('olt_id', olt.id).eq('frame', x.f).eq('slot', x.s).eq('port', x.p).eq('onu_id', x.id)
  return c.json({ ok: true })
})

// ---------------- Sync ----------------
export const zteSync = new Hono<{ Variables: AuthVars }>()
zteSync.use('*', requireAuth)
zteSync.use('*', requirePermiso('olt'))

/** Sincroniza las ONUs (la misma ejecución que usa el sondeo en vivo; nunca dos a la vez). */
zteSync.post('/:oltId/sync', async (c) => {
  const t = c.get('tenantId')
  return c.json(await sincronizarOlt(t, await getOlt(t, c.req.param('oltId'), 'zte')))
})

/** Trae VLANs, perfiles TCONT y tipos de ONU ya existentes en el equipo (upsert sin pisar lo hecho a mano). */
zteSync.post('/:oltId/sync-catalogos', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('oltId'), 'zte')
  const r = (await runZteCommands(creds(olt), [{ send: zcmd.showRun, timeoutMs: 90_000 }, zcmd.tcontProfiles, zcmd.onuTypes], { configMode: false, timeoutMs: 90_000 }))
  const vlans = parseVlansRun(r[0]?.salida ?? '')
  const tconts = parseTcontProfiles(r[1]?.salida ?? '')
  const tipos = parseOnuTypes(r[2]?.salida ?? '')
  const base = { tenant_id: t, olt_id: olt.id }
  if (vlans.length) await db.from('zte_vlans').upsert(vlans.map((v) => ({ ...base, vlan_id: v })), { onConflict: 'olt_id,vlan_id', ignoreDuplicates: true })
  if (tconts.length) await db.from('zte_tcont_profiles').upsert(tconts.map((x) => ({ ...base, nombre: x.nombre, assured_kbps: x.assured, maximum_kbps: x.maximum })), { onConflict: 'olt_id,nombre', ignoreDuplicates: true })
  if (tipos.length) await db.from('zte_onu_types').upsert(tipos.map((n) => ({ ...base, nombre: n })), { onConflict: 'olt_id,nombre', ignoreDuplicates: true })
  return c.json({ vlans: vlans.length, tcont: tconts.length, onu_types: tipos.length })
})
