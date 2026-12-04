// V-SOL — todo bajo /api/vsol-olt/*. Misma tabla olt_devices con brand='vsol' (05 §5.0).
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { catalogRouter } from '../lib/catalog-router.ts'
import { getOlt, enablePass, conexion, type OltRow } from '../lib/olt.ts'
import { sincronizarOlt } from '../lib/ont-sync.ts'
import { exigirCupoPon } from '../lib/infra-topologia.ts'
import { enriquecerOnts } from '../lib/ont-enrich.ts'
import { HttpError, asInt, asStr, optStr, serialSafe, cliSafe } from '../lib/errors.ts'
import { vsolEjecutar, vsolLeer, vcmd, parseOpticaVsol, type VsolCreds } from '../ssh/vsol-client.ts'

const creds = (o: OltRow): VsolCreds => ({ ...conexion(o), enablePass: enablePass(o) })

// ---------------- Catálogos ----------------
// NOTA: la documentación (05) no trae comandos verificados para crear perfiles/VLANs en el equipo,
// así que estos catálogos son espejo en base de datos (los IDs deben existir ya en la OLT).
// No se envían comandos sin verificar al hardware.
export const vsolDba = catalogRouter({
  table: 'vsol_dba_profiles', brand: 'vsol', orderBy: 'profile_id',
  validar: (b) => ({ profile_id: asInt(b.profile_id, 'ID', 0, 4000), nombre: asStr(b.nombre, 'Nombre', 60), tipo: asInt(b.tipo ?? 4, 'Tipo', 1, 5), maximo_kbps: asInt(b.maximo_kbps, 'Máximo (kbps)', 64, 10_000_000) }),
})
export const vsolOnuProfiles = catalogRouter({
  table: 'vsol_onu_profiles', brand: 'vsol', orderBy: 'profile_id',
  validar: (b) => ({ profile_id: asInt(b.profile_id, 'ID', 0, 4000), nombre: asStr(b.nombre, 'Nombre', 60), puertos_eth: asInt(b.puertos_eth ?? 1, 'Puertos ETH', 0, 32) }),
})
export const vsolSrvProfiles = catalogRouter({
  table: 'vsol_srv_profiles', brand: 'vsol', orderBy: 'profile_id',
  validar: (b) => ({ profile_id: asInt(b.profile_id, 'ID', 0, 4000), nombre: asStr(b.nombre, 'Nombre', 60), vlan_id: asInt(b.vlan_id, 'VLAN', 1, 4094), prioridad: asInt(b.prioridad ?? 0, 'Prioridad', 0, 7) }),
})
export const vsolLineProfiles = catalogRouter({
  table: 'vsol_line_profiles', brand: 'vsol', orderBy: 'profile_id',
  validar: (b) => ({ profile_id: asInt(b.profile_id, 'ID', 0, 4000), nombre: asStr(b.nombre, 'Nombre', 60), dba_profile_id: optStr(b.dba_profile_id, 40), vlan_id: asInt(b.vlan_id, 'VLAN', 1, 4094) }),
})
export const vsolVlans = catalogRouter({
  table: 'vsol_vlans', brand: 'vsol', orderBy: 'vlan_id',
  validar: (b) => ({ vlan_id: asInt(b.vlan_id, 'VLAN', 1, 4094), nombre: asStr(b.nombre, 'Nombre', 60) }),
})

// ---------------- ONUs ----------------
export const vsolOnts = new Hono<{ Variables: AuthVars }>()
vsolOnts.use('*', requireAuth)
vsolOnts.use('*', requirePermiso('olt'))

vsolOnts.get('/:oltId/onts', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'vsol')
  const { data, error } = await db.from('vsol_ont_inventory').select('*, ont_models(nombre)').eq('tenant_id', t).eq('olt_id', c.req.param('oltId')).order('port').order('onu_id')
  if (error) throw new HttpError(500, error.message)
  return c.json(await enriquecerOnts(t, data ?? []))
})

async function siguienteOnuId(t: string, oltId: string, port: number) {
  const { data } = await db.from('vsol_ont_inventory').select('onu_id').eq('tenant_id', t).eq('olt_id', oltId).eq('port', port)
  const usados = new Set((data ?? []).map((r) => r.onu_id as number))
  for (let i = 1; i <= 128; i++) if (!usados.has(i)) return i // V-SOL: 1..128
  throw new HttpError(409, 'El puerto no tiene ONU-ID libres')
}
vsolOnts.get('/:oltId/onts-siguiente-id', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'vsol')
  return c.json({ onu_id: await siguienteOnuId(t, c.req.param('oltId'), asInt(c.req.query('port'), 'Puerto', 1, 64)) })
})

vsolOnts.post('/:oltId/onts', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('oltId'), 'vsol')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const port = asInt(b.port, 'Puerto', 1, 64)
  const serial = serialSafe(b.serial)
  const desc = cliSafe(String(b.descripcion ?? serial), 'Descripción').slice(0, 60)
  const vlan = asInt(b.vlan_id, 'VLAN', 1, 4094)
  const { data: onuP } = await db.from('vsol_onu_profiles').select('id, profile_id').eq('tenant_id', t).eq('olt_id', olt.id).eq('id', asStr(b.onu_profile_id, 'Perfil ONU', 40)).maybeSingle()
  const { data: dbaP } = await db.from('vsol_dba_profiles').select('id, profile_id').eq('tenant_id', t).eq('olt_id', olt.id).eq('id', asStr(b.dba_profile_id, 'Perfil DBA', 40)).maybeSingle()
  if (!onuP || !dbaP) throw new HttpError(404, 'Perfil ONU o DBA no encontrado en esta OLT')
  const cupo = await exigirCupoPon(t, olt.id, 0, 0, port) // 409 si el puerto PON está lleno
  const onuId = await siguienteOnuId(t, olt.id, port)

  await vsolEjecutar(creds(olt), [
    vcmd.interfaz(port),
    vcmd.registrarOnu({ onuId, serial, onuProfile: onuP.profile_id, dbaProfile: dbaP.profile_id, desc }),
    ...vcmd.vlanOnu(onuId, vlan),
    'exit',
  ], { timeoutMs: 40_000 })
  await vsolLeer(creds(olt), [vcmd.guardar]).catch(() => undefined) // write, fuera de configure terminal

  const { data, error } = await db.from('vsol_ont_inventory').upsert({
    tenant_id: t, olt_id: olt.id, port, onu_id: onuId, serial, descripcion: desc, onu_profile_id: onuP.id, dba_profile_id: dbaP.id,
    vlan_id: vlan, modelo_id: optStr(b.modelo_id, 40), run_state: 'offline', actualizado_at: new Date().toISOString(),
  }, { onConflict: 'olt_id,port,onu_id' }).select('*').single()
  if (error) throw new HttpError(500, error.message)
  return c.json({ ...data, advertencia: cupo.advertencia }, 201)
})

vsolOnts.get('/:oltId/onts/:port/:onuId', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'vsol')
  const { data } = await db.from('vsol_ont_inventory').select('*, ont_models(nombre), vsol_onu_profiles(nombre), vsol_dba_profiles(nombre, maximo_kbps)')
    .eq('tenant_id', t).eq('olt_id', c.req.param('oltId')).eq('port', Number(c.req.param('port'))).eq('onu_id', Number(c.req.param('onuId'))).maybeSingle()
  if (!data) throw new HttpError(404, 'ONU no encontrada')
  return c.json({ ...data, tr069: null })
})

// Potencia: Rx/Tx ya vienen de la OLT (show onu optical-info) — la "potencia vista desde la OLT" es la MISMA medición.
vsolOnts.post('/:oltId/onts/:port/:onuId/refresh', async (c) => {
  const t = c.get('tenantId'); const olt = await getOlt(t, c.req.param('oltId'), 'vsol')
  const port = asInt(c.req.param('port'), 'Puerto', 1, 64), onuId = asInt(c.req.param('onuId'), 'ONU', 1, 128)
  const r = await vsolLeer(creds(olt), [vcmd.interfaz(port), vcmd.optica(onuId), 'exit'])
  const op = parseOpticaVsol(r[1]?.salida ?? '')
  const { data } = await db.from('vsol_ont_inventory').update({ rx_power_dbm: op.rx, tx_power_dbm: op.tx, actualizado_at: new Date().toISOString() })
    .eq('tenant_id', t).eq('olt_id', olt.id).eq('port', port).eq('onu_id', onuId).select('*').maybeSingle()
  if (!data) throw new HttpError(404, 'ONU no encontrada')
  return c.json(data)
})

for (const accion of ['activate', 'deactivate'] as const) {
  // NO verificado end-to-end contra hardware real (05 §5.4)
  vsolOnts.post(`/:oltId/onts/:port/:onuId/${accion}`, async (c) => {
    const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'), 'vsol')
    const port = asInt(c.req.param('port'), 'Puerto', 1, 64), onuId = asInt(c.req.param('onuId'), 'ONU', 1, 128)
    await vsolEjecutar(creds(olt), [vcmd.interfaz(port), accion === 'activate' ? vcmd.activarOnu(onuId) : vcmd.desactivarOnu(onuId), 'exit'])
    return c.json({ ok: true, accion })
  })
}

vsolOnts.delete('/:oltId/onts/:port/:onuId', async (c) => {
  const t = c.get('tenantId'); const olt = await getOlt(t, c.req.param('oltId'), 'vsol')
  const port = asInt(c.req.param('port'), 'Puerto', 1, 64), onuId = asInt(c.req.param('onuId'), 'ONU', 1, 128)
  await vsolEjecutar(creds(olt), [vcmd.interfaz(port), vcmd.eliminarOnu(onuId), 'exit']) // NO verificado
  await db.from('vsol_ont_inventory').delete().eq('tenant_id', t).eq('olt_id', olt.id).eq('port', port).eq('onu_id', onuId)
  return c.json({ ok: true })
})

/** Ancho de banda: tasa (Mbps) = diferencia entre muestras consecutivas; delta negativo (contador reiniciado) se descarta. */
vsolOnts.get('/:oltId/onts/:port/:onuId/bandwidth', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'vsol')
  const horas = Math.min(Number(c.req.query('horas') ?? 6), 48)
  const desde = new Date(Date.now() - horas * 3600_000).toISOString()
  const { data } = await db.from('vsol_ont_bandwidth_history').select('bytes_in, bytes_out, collected_at')
    .eq('tenant_id', t).eq('olt_id', c.req.param('oltId')).eq('port', Number(c.req.param('port'))).eq('onu_id', Number(c.req.param('onuId')))
    .gte('collected_at', desde).order('collected_at')
  const filas = data ?? []
  const serie: { t: string; in_mbps: number; out_mbps: number }[] = []
  for (let i = 1; i < filas.length; i++) {
    const a = filas[i - 1]!, b2 = filas[i]!
    const dt = (new Date(b2.collected_at).getTime() - new Date(a.collected_at).getTime()) / 1000
    const dIn = Number(b2.bytes_in) - Number(a.bytes_in), dOut = Number(b2.bytes_out) - Number(a.bytes_out)
    if (dt <= 0 || dIn < 0 || dOut < 0) continue
    serie.push({ t: b2.collected_at, in_mbps: (dIn * 8) / dt / 1e6, out_mbps: (dOut * 8) / dt / 1e6 })
  }
  return c.json(serie)
})

// ---------------- Sync ----------------
export const vsolSync = new Hono<{ Variables: AuthVars }>()
vsolSync.use('*', requireAuth)
vsolSync.use('*', requirePermiso('olt'))

/** Recorre los puertos GPON en UNA sesión (la misma ejecución que usa el sondeo en vivo; nunca dos a la vez). */
vsolSync.post('/:oltId/sync', async (c) => {
  const t = c.get('tenantId')
  return c.json(await sincronizarOlt(t, await getOlt(t, c.req.param('oltId'), 'vsol')))
})
