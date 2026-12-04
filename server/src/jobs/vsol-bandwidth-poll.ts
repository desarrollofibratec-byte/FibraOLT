// Cada minuto: para cada OLT brand='vsol', guarda una muestra SNMP (bytes in/out) por ONU.
import { supabaseAdmin as db } from '../lib/supabase.ts'
import { snmpOnus, snmpUptime } from '../lib/vsol-snmp.ts'
import type { OltRow } from '../lib/olt.ts'

export async function pollVsol() {
  const { data } = await db.from('olt_devices').select('*').eq('brand', 'vsol')
  await Promise.allSettled((data ?? []).map(async (raw) => {
    const o = raw as OltRow
    const [onus, uptime] = await Promise.all([snmpOnus(o), snmpUptime(o)])
    if (!onus.length) return
    const ahora = new Date().toISOString()
    await db.from('vsol_ont_bandwidth_history').insert(onus.map((x) => ({
      tenant_id: o.tenant_id, olt_id: o.id, port: x.port, onu_id: x.onuId, bytes_in: x.bytesIn, bytes_out: x.bytesOut, collected_at: ahora,
    })))
    // estado online/offline por SNMP (ifOperStatus) sobre el inventario
    for (const x of onus) {
      await db.from('vsol_ont_inventory').update({ run_state: x.online ? 'online' : 'offline', actualizado_at: ahora })
        .eq('olt_id', o.id).eq('port', x.port).eq('onu_id', x.onuId)
    }
    await db.from('olt_devices').update({ uptime_texto: uptime, last_test_ok: true, last_test_at: ahora }).eq('id', o.id)
    // retención: 48 h
    await db.from('vsol_ont_bandwidth_history').delete().eq('olt_id', o.id).lt('collected_at', new Date(Date.now() - 48 * 3600_000).toISOString())
  }))
}
