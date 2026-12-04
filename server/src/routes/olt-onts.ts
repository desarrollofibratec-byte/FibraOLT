// Huawei: ONTs — inventario en caché, registro, administración y vínculo con contrato (04 §4.7-4.9)
import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { getOlt, conexion } from '../lib/olt.ts'
import { sincronizarOlt } from '../lib/ont-sync.ts'
import { exigirCupoPon } from '../lib/infra-topologia.ts'
import { enriquecerOnts } from '../lib/ont-enrich.ts'
import { HttpError, asInt, asStr, serialSafe, cliSafe } from '../lib/errors.ts'
import { huaweiConfigurar, huaweiLeer, cmd, parseOptical, parseServicePortIndexes, parseAutofind } from '../ssh/huawei-client.ts'

export const oltOnts = new Hono<{ Variables: AuthVars }>()
oltOnts.use('*', requireAuth)
oltOnts.use('*', requirePermiso('olt'))

const pos = (c: { req: { param: (k: string) => string } }) => ({
  f: asInt(c.req.param('frame'), 'Frame', 0, 16), s: asInt(c.req.param('slot'), 'Slot', 0, 64),
  p: asInt(c.req.param('port'), 'Puerto', 0, 64), id: asInt(c.req.param('ontId'), 'ONT-ID', 0, 255),
})

async function contratosPorPosicion(t: string, oltId: string) {
  const { data } = await db.from('contratos').select('id, numero, estado, olt_frame, olt_slot, olt_port, olt_ont_id, clientes(id, nombre_completo)')
    .eq('tenant_id', t).eq('olt_device_id', oltId).not('olt_ont_id', 'is', null)
  return data ?? []
}

/** Lista desde la caché. Filtros opcionales ?frame=&slot=&port= (o la ruta /:frame/:slot) */
async function listar(t: string, oltId: string, f?: number, s?: number, p?: number) {
  let q = db.from('olt_ont_inventory').select('*').eq('tenant_id', t).eq('olt_id', oltId)
    .order('slot').order('port').order('ont_id')
  if (f !== undefined) q = q.eq('frame', f)
  if (s !== undefined) q = q.eq('slot', s)
  if (p !== undefined) q = q.eq('port', p)
  const { data, error } = await q
  if (error) throw new HttpError(500, error.message)
  const ctr = await contratosPorPosicion(t, oltId)
  return enriquecerOnts(t, (data ?? []).map((o) => ({
    ...o,
    contrato: ctr.find((k) => k.olt_frame === o.frame && k.olt_slot === o.slot && k.olt_port === o.port && k.olt_ont_id === o.ont_id) ?? null,
  })))
}

oltOnts.get('/:oltId/onts', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'huawei')
  const q = c.req.query()
  const n = (v?: string) => (v === undefined || v === '' ? undefined : Number(v))
  return c.json(await listar(t, c.req.param('oltId'), n(q.frame), n(q.slot), n(q.port)))
})
oltOnts.get('/:oltId/onts/:frame/:slot', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'huawei')
  return c.json(await listar(t, c.req.param('oltId'), Number(c.req.param('frame')), Number(c.req.param('slot'))))
})

/** Sincroniza el inventario desde la OLT (la misma ejecución que usa el sondeo en vivo; nunca dos a la vez). */
oltOnts.post('/:oltId/onts/sync', async (c) => {
  const t = c.get('tenantId')
  return c.json(await sincronizarOlt(t, await getOlt(t, c.req.param('oltId'), 'huawei')))
})

/** ONTs conectadas que la OLT ve pero aún NO están registradas (`display ont autofind all`, solo lectura) */
oltOnts.get('/:oltId/autofind', async (c) => {
  const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'), 'huawei')
  const [r] = await huaweiLeer(conexion(olt), [{ send: cmd.autofind, timeoutMs: 30_000 }], 35_000)
  const crudo = r?.salida ?? ''
  return c.json({ filas: parseAutofind(crudo), crudo })
})

/** Siguiente ont-id libre de un puerto — calculado desde la CACHÉ, no desde la OLT en vivo */
async function siguienteOntId(t: string, oltId: string, f: number, s: number, p: number): Promise<number> {
  const { data } = await db.from('olt_ont_inventory').select('ont_id').eq('tenant_id', t).eq('olt_id', oltId).eq('frame', f).eq('slot', s).eq('port', p)
  const usados = new Set((data ?? []).map((r) => r.ont_id as number))
  for (let i = 0; i < 128; i++) if (!usados.has(i)) return i
  throw new HttpError(409, 'El puerto PON no tiene ONT-ID libres (máx. 128)')
}
oltOnts.get('/:oltId/onts-siguiente-id', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'huawei')
  const q = c.req.query()
  return c.json({ ont_id: await siguienteOntId(t, c.req.param('oltId'), asInt(q.frame ?? 0, 'Frame'), asInt(q.slot, 'Slot'), asInt(q.port, 'Puerto')) })
})

/** Registrar ONT: ont add + service-port. Acepta contratoId para vincular en el mismo paso. */
oltOnts.post('/:oltId/onts', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('oltId'), 'huawei')
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const f = asInt(b.frame ?? 0, 'Frame', 0, 16), s = asInt(b.slot, 'Slot', 0, 64), p = asInt(b.port, 'Puerto', 0, 64)
  const serial = serialSafe(b.serial)
  const desc = cliSafe(String(b.descripcion ?? serial), 'Descripción').slice(0, 64)
  const vlan = asInt(b.vlan, 'VLAN', 1, 4094)

  // Perfil: o un speed profile (plan) o line profile manual
  let lp: number, inbound: number | undefined
  if (b.speed_profile_id) {
    const { data: sp } = await db.from('olt_speed_profiles').select('profile_id, traffic_table_index').eq('tenant_id', t).eq('olt_id', olt.id).eq('id', String(b.speed_profile_id)).maybeSingle()
    if (!sp) throw new HttpError(404, 'Speed profile no encontrado en esta OLT')
    lp = sp.profile_id; inbound = sp.traffic_table_index ?? undefined
  } else {
    if (b.line_profile_id === undefined || b.line_profile_id === '' || b.line_profile_id === null) throw new HttpError(400, 'Elige el plan (speed profile) o indica el ID de un Line profile que exista en la OLT')
    lp = asInt(b.line_profile_id, 'Line profile', 0, 4000)
  }
  const sp = b.srv_profile_id !== undefined && b.srv_profile_id !== '' ? asInt(b.srv_profile_id, 'Srv profile', 0, 4000) : lp

  const { data: dup } = await db.from('olt_ont_inventory').select('id').eq('tenant_id', t).eq('olt_id', olt.id).eq('serial', serial).maybeSingle()
  if (dup) throw new HttpError(409, 'Ya existe una ONT con ese serial en esta OLT')

  const ontId = b.ont_id !== undefined && b.ont_id !== '' ? asInt(b.ont_id, 'ONT-ID', 0, 127) : await siguienteOntId(t, olt.id, f, s, p)

  const cupo = await exigirCupoPon(t, olt.id, f, s, p) // 409 si el puerto PON está lleno
  await huaweiConfigurar(conexion(olt), [
    `interface gpon ${f}/${s}`,
    cmd.registrarOnt({ port: p, ontId, serial, lp, sp, desc }),
    'quit',
    cmd.servicePort({ vlan, f, s, port: p, ontId, inbound }),
  ], 45_000)

  const { data, error } = await db.from('olt_ont_inventory').upsert(
    { tenant_id: t, olt_id: olt.id, frame: f, slot: s, port: p, ont_id: ontId, serial, descripcion: desc, run_state: 'offline', actualizado_at: new Date().toISOString() },
    { onConflict: 'olt_id,frame,slot,port,ont_id' }).select('*').single()
  if (error) throw new HttpError(500, error.message)

  if (b.contrato_id) await vincular(t, olt.id, String(b.contrato_id), { f, s, p, id: ontId })
  return c.json({ ...data, advertencia: cupo.advertencia }, 201)
})

/** Detalle de una ONT (caché + contrato). */
oltOnts.get('/:oltId/onts/:frame/:slot/:port/:ontId', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'huawei')
  const x = pos(c)
  const lista = await listar(t, c.req.param('oltId'), x.f, x.s, x.p)
  const ont = lista.find((o) => o.ont_id === x.id)
  if (!ont) throw new HttpError(404, 'ONT no encontrada en el inventario (sincroniza la OLT)')
  return c.json({ ...ont, tr069: null /* se llena cuando exista el módulo TR-069 (Fase 6) */ })
})

/** Refresca la potencia óptica en vivo. rx/tx = lo que reporta la ONT; olt_rx = lo que mide la OLT. */
oltOnts.post('/:oltId/onts/:frame/:slot/:port/:ontId/refresh', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('oltId'), 'huawei')
  const x = pos(c)
  const r = await huaweiLeer(conexion(olt), [`interface gpon ${x.f}/${x.s}`, cmd.optical(x.p, x.id), 'quit'])
  const op = parseOptical(r[1]?.salida ?? '')
  const { data, error } = await db.from('olt_ont_inventory')
    .update({ rx_power_dbm: op.rx, tx_power_dbm: op.tx, olt_rx_power_dbm: op.oltRx, actualizado_at: new Date().toISOString() })
    .eq('tenant_id', t).eq('olt_id', olt.id).eq('frame', x.f).eq('slot', x.s).eq('port', x.p).eq('ont_id', x.id).select('*').maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'ONT no encontrada')
  return c.json({ ...data, crudo: r[1]?.salida })
})

for (const accion of ['activate', 'deactivate'] as const) {
  oltOnts.post(`/:oltId/onts/:frame/:slot/:port/:ontId/${accion}`, async (c) => {
    const olt = await getOlt(c.get('tenantId'), c.req.param('oltId'), 'huawei')
    const x = pos(c)
    await huaweiConfigurar(conexion(olt), [`interface gpon ${x.f}/${x.s}`, accion === 'activate' ? cmd.activarOnt(x.p, x.id) : cmd.desactivarOnt(x.p, x.id), 'quit'])
    return c.json({ ok: true, accion })
  })
}

/** Eliminar: primero los service-port (uno por VLAN), luego ont delete. Si la OLT dice "does not exist", solo se limpia el sistema. */
oltOnts.delete('/:oltId/onts/:frame/:slot/:port/:ontId', async (c) => {
  const t = c.get('tenantId')
  const olt = await getOlt(t, c.req.param('oltId'), 'huawei')
  const x = pos(c)
  const cx = conexion(olt)
  const [sps] = await huaweiLeer(cx, [cmd.verServicePorts(x.f, x.s, x.p, x.id)])
  const indices = parseServicePortIndexes(sps?.salida ?? '')
  try {
    await huaweiConfigurar(cx, [...indices.map(cmd.quitarServicePort), `interface gpon ${x.f}/${x.s}`, cmd.borrarOnt(x.p, x.id), 'quit'], 45_000)
  } catch (e) {
    if (!/does not exist/i.test((e as Error).message)) throw e
  }
  await db.from('olt_ont_inventory').delete().eq('tenant_id', t).eq('olt_id', olt.id).eq('frame', x.f).eq('slot', x.s).eq('port', x.p).eq('ont_id', x.id)
  await db.from('contratos').update({ olt_device_id: null, olt_frame: null, olt_slot: null, olt_port: null, olt_ont_id: null })
    .eq('tenant_id', t).eq('olt_device_id', olt.id).eq('olt_frame', x.f).eq('olt_slot', x.s).eq('olt_port', x.p).eq('olt_ont_id', x.id)
  return c.json({ ok: true, service_ports_quitados: indices.length })
})

// ---------- Vínculo ONT ↔ contrato (04 §4.9): las 5 columnas viven en `contratos` ----------
export async function vincular(t: string, oltId: string, contratoId: string, x: { f: number; s: number; p: number; id: number }) {
  const { data: k } = await db.from('contratos').select('id').eq('tenant_id', t).eq('id', contratoId).maybeSingle()
  if (!k) throw new HttpError(404, 'Contrato no encontrado')
  const nulo = { olt_device_id: null, olt_frame: null, olt_slot: null, olt_port: null, olt_ont_id: null }
  // nunca dos contratos apuntando a la misma posición
  await db.from('contratos').update(nulo).eq('tenant_id', t).eq('olt_device_id', oltId).eq('olt_frame', x.f).eq('olt_slot', x.s).eq('olt_port', x.p).eq('olt_ont_id', x.id).neq('id', contratoId)
  // el contrato queda con UNA sola ONT: sobrescribir la posición desvincula la anterior
  const { error } = await db.from('contratos').update({ olt_device_id: oltId, olt_frame: x.f, olt_slot: x.s, olt_port: x.p, olt_ont_id: x.id }).eq('tenant_id', t).eq('id', contratoId)
  if (error) throw new HttpError(500, error.message)
  // best effort: vínculo con tr069_devices del mismo serial cuando exista el módulo TR-069
}

oltOnts.get('/:oltId/onts/:frame/:slot/:port/:ontId/contrato', async (c) => {
  const t = c.get('tenantId'); const x = pos(c)
  const { data } = await db.from('contratos').select('id, numero, estado, clientes(id, nombre_completo)')
    .eq('tenant_id', t).eq('olt_device_id', c.req.param('oltId')).eq('olt_frame', x.f).eq('olt_slot', x.s).eq('olt_port', x.p).eq('olt_ont_id', x.id).maybeSingle()
  return c.json(data)
})
oltOnts.post('/:oltId/onts/:frame/:slot/:port/:ontId/contrato', async (c) => {
  const t = c.get('tenantId'); await getOlt(t, c.req.param('oltId'), 'huawei'); const x = pos(c)
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  await vincular(t, c.req.param('oltId'), asStr(b.contratoId ?? b.contrato_id, 'Contrato', 40), x)
  return c.json({ ok: true })
})
oltOnts.delete('/:oltId/onts/:frame/:slot/:port/:ontId/contrato', async (c) => {
  const t = c.get('tenantId'); const x = pos(c)
  await db.from('contratos').update({ olt_device_id: null, olt_frame: null, olt_slot: null, olt_port: null, olt_ont_id: null })
    .eq('tenant_id', t).eq('olt_device_id', c.req.param('oltId')).eq('olt_frame', x.f).eq('olt_slot', x.s).eq('olt_port', x.p).eq('olt_ont_id', x.id)
  return c.json({ ok: true })
})
