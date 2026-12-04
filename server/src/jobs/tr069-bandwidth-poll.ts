// Cada minuto: pide a cada CPE (connection-request) que refresque sus contadores WAN y guarda una fila de bytes ACUMULADOS.
// La tasa (Mbps) NUNCA se guarda: se calcula al leer (lib/bandwidth.ts).
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { enServidor } from '../lib/acs-servidores.ts'
import { acsDisponible, createTask, deleteTask, listAllDevices, listDevices, type NbiDevice } from '../lib/genieacs.ts'
import { PROYECCION_METRICAS, leerMetricas, modeloDe } from '../lib/tr069-params.ts'

const CONCURRENCIA = 8
const RETENCION_MS = 30 * 24 * 3600_000
const PODA_CADA = 30 // ciclos
let ciclos = 0
let enCurso = false

async function pool<T>(items: T[], n: number, f: (x: T) => Promise<void>) {
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await f(items[i++]!).catch(() => undefined) }))
}

/** Pide refrescar WAN + uptime. Si el CPE no es alcanzable GenieACS deja la tarea en cola: se borra para que no se acumulen miles. */
async function pedirRefresco(genieacsId: string, dev: NbiDevice | undefined) {
  const tr181 = dev ? modeloDe(dev) === 'TR-181' : false
  const tareas: Record<string, unknown>[] = tr181
    ? [{ name: 'refreshObject', objectName: 'Device.IP.Interface.' }, { name: 'refreshObject', objectName: 'Device.PPP.Interface.' }, { name: 'getParameterValues', parameterNames: ['Device.DeviceInfo.UpTime'] }]
    : [{ name: 'refreshObject', objectName: 'InternetGatewayDevice.WANDevice.1.' }, { name: 'getParameterValues', parameterNames: ['InternetGatewayDevice.DeviceInfo.UpTime'] }]
  for (const t of tareas) {
    const r = await createTask(genieacsId, t, { timeoutMs: 3000 })
    if (r.pendiente) { if (r.taskId) await deleteTask(r.taskId); return }
  }
}

async function cicloServidor(devs: { id: string; tenant_id: string; genieacs_id: string }[]) {
    if (!(await acsDisponible())) return
  const vivos = new Map((await listAllDevices('_id,_lastInform,InternetGatewayDevice.DeviceInfo.UpTime,Device.DeviceInfo.UpTime')).map((d) => [d._id, d]))
  const presentes = devs.filter((d) => vivos.has(d.genieacs_id))

  await pool(presentes, CONCURRENCIA, (d) => pedirRefresco(d.genieacs_id, vivos.get(d.genieacs_id)))

  // Lectura de métricas: una consulta por lote de 200 dispositivos
  const porId = new Map(presentes.map((d) => [d.genieacs_id, d]))
  const ids = [...porId.keys()]
  for (let i = 0; i < ids.length; i += 200) {
    const lote = await listDevices({ query: { _id: { $in: ids.slice(i, i + 200) } }, projection: PROYECCION_METRICAS, limit: 200 })
    await pool(lote, CONCURRENCIA, async (dev) => {
      const d = porId.get(dev._id)!
      const m = leerMetricas(dev)
      if (m.bytes_received === null || m.bytes_sent === null) return
      // collected_at = instante real en que el CPE reportó el contador; si no cambió desde la última muestra, no se duplica
      const ts = m.collected_at ?? dev._lastInform ?? new Date().toISOString()
      const { data: ult } = await db.from('tr069_performance_metrics').select('collected_at').eq('tr069_device_id', d.id).order('collected_at', { ascending: false }).limit(1)
      if (ult?.[0] && new Date(ult[0].collected_at).getTime() >= new Date(ts).getTime()) return
      await db.from('tr069_performance_metrics').insert({
        tenant_id: d.tenant_id, tr069_device_id: d.id, rx_power: m.rx_power, tx_power: m.tx_power, uptime: m.uptime,
        connection_status: m.connection_status, bytes_received: m.bytes_received, bytes_sent: m.bytes_sent, collected_at: ts,
      })
    })
  }

}

export async function pollTr069() {
  if (enCurso) return
  enCurso = true
  try {
    const { data: todos } = await db.from('tr069_devices').select('id, tenant_id, genieacs_id, acs_id')
    if (!todos?.length) return
    // Un ciclo por servidor ACS; si uno está caído se sigue con los demás
    const porAcs = new Map<string | null, typeof todos>()
    for (const d of todos) porAcs.set(d.acs_id ?? null, [...(porAcs.get(d.acs_id ?? null) ?? []), d])
    for (const [acsId, devs] of porAcs) {
      try { await enServidor(acsId, () => cicloServidor(devs)) } catch (e) { console.error('[tr069-poll]', acsId ?? 'principal', (e as Error).message) }
    }

    // Retención de 1 mes, podada cada 30 ciclos (no en cada corrida)
    if (++ciclos % PODA_CADA === 0) {
      await db.from('tr069_performance_metrics').delete().lt('collected_at', new Date(Date.now() - RETENCION_MS).toISOString())
    }
  } finally { enCurso = false }
}
