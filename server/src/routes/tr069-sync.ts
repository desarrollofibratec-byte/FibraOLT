import { Hono } from 'hono'
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { requireAuth, requirePermiso, type AuthVars } from '../middleware/auth.ts'
import { HttpError } from '../lib/errors.ts'
import { listAllDevices } from '../lib/genieacs.ts'
import { enSrv, listarServidores } from '../lib/acs-servidores.ts'
import { mismoSerialGpon } from '../lib/ont-serial.ts'

export const tr069Sync = new Hono<{ Variables: AuthVars }>()
tr069Sync.use('*', requireAuth)
tr069Sync.use('*', requirePermiso('tr069'))

/**
 * Recorre los dispositivos de la NBI de cada servidor ACS (o solo `?acs=<id|principal>`) y hace upsert por genieacs_id
 * (sin pisar contrato ni notas). Luego intenta vincular por serial. Un servidor caído no frena a los demás.
 */
tr069Sync.post('/', async (c) => {
  const t = c.get('tenantId')
  const pedido = c.req.query('acs')
  const todos = await listarServidores(t, true)
  const servidores = pedido ? todos.filter((s) => (s.id ?? 'principal') === pedido) : todos
  if (!servidores.length) throw new HttpError(404, 'Servidor TR-069 no encontrado o inactivo')
  let total = 0, nuevos = 0
  const errores: { servidor: string; error: string }[] = []
  for (const srv of servidores) {
    let vivos
    try { vivos = await enSrv(srv, () => listAllDevices('_id,_deviceId')) } catch (e) { errores.push({ servidor: srv.nombre, error: (e as Error).message }); continue }
    total += vivos.length
    const filas = vivos.map((d) => ({
      tenant_id: t, acs_id: srv.id, genieacs_id: d._id, cpe_oui: d._deviceId?._OUI ?? null, cpe_product_class: d._deviceId?._ProductClass ?? null,
      cpe_serial: d._deviceId?._SerialNumber ?? d._id.split('-').slice(2).join('-'),
    }))
    const { data: previos } = await db.from('tr069_devices').select('genieacs_id, tenant_id').in('genieacs_id', filas.map((f) => f.genieacs_id).slice(0, 5000))
    // genieacs_id es único global: un dispositivo ya registrado por otro tenant no se toca
    const ajenos = new Set((previos ?? []).filter((p) => p.tenant_id !== t).map((p) => p.genieacs_id))
    const propios = new Set((previos ?? []).filter((p) => p.tenant_id === t).map((p) => p.genieacs_id))
    const aSubir = filas.filter((f) => !ajenos.has(f.genieacs_id))
    for (let i = 0; i < aSubir.length; i += 500) {
      const { error } = await db.from('tr069_devices').upsert(aSubir.slice(i, i + 500), { onConflict: 'genieacs_id' })
      if (error) throw new HttpError(500, error.message)
    }
    nuevos += aSubir.filter((f) => !propios.has(f.genieacs_id)).length
  }
  if (errores.length === servidores.length) throw new HttpError(502, `Ningún servidor TR-069 respondió: ${errores.map((e) => `${e.servidor} (${e.error})`).join('; ')}`)
  const vinculados = await vincularPorSerial(t).catch(() => 0)
  return c.json({ total, nuevos, vinculados, errores })
})

/** Vincula dispositivos sin contrato con el contrato cuya ONU (Huawei) tiene el mismo serial GPON. */
async function vincularPorSerial(t: string): Promise<number> {
  const { data: libres } = await db.from('tr069_devices').select('id, cpe_serial').eq('tenant_id', t).is('contrato_id', null)
  if (!libres?.length) return 0
  const { data: contratos } = await db.from('contratos').select('id, olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id').eq('tenant_id', t).not('olt_ont_id', 'is', null)
  if (!contratos?.length) return 0
  const { data: ocupados } = await db.from('tr069_devices').select('contrato_id').eq('tenant_id', t).not('contrato_id', 'is', null)
  const usados = new Set((ocupados ?? []).map((o) => o.contrato_id as string))
  const olts = [...new Set(contratos.map((k) => k.olt_device_id as string))]
  const { data: inv } = await db.from('olt_ont_inventory').select('olt_id, frame, slot, port, ont_id, serial').eq('tenant_id', t).in('olt_id', olts)
  const serialDe = new Map((inv ?? []).map((o) => [`${o.olt_id}/${o.frame}/${o.slot}/${o.port}/${o.ont_id}`, o.serial as string | null]))
  const porContrato = contratos.filter((k) => !usados.has(k.id)).map((k) => ({ id: k.id as string, serial: serialDe.get(`${k.olt_device_id}/${k.olt_frame}/${k.olt_slot}/${k.olt_port}/${k.olt_ont_id}`) ?? null }))
    .filter((k): k is { id: string; serial: string } => !!k.serial)
  let n = 0
  for (const d of libres) {
    const k = porContrato.find((x) => !usados.has(x.id) && mismoSerialGpon(x.serial, d.cpe_serial))
    if (!k) continue
    const { error } = await db.from('tr069_devices').update({ contrato_id: k.id }).eq('id', d.id).eq('tenant_id', t)
    if (!error) { usados.add(k.id); n++ }
  }
  return n
}
