// SNMP V-SOL (net-snmp). Cada ONU es su propia interfaz "GPON0<puerto>ONU<id>" en ifTable.
// REGLAS (05 §5.3): usar session.subtree() — NUNCA session.walk() (no respeta el límite del subárbol);
// y session.on('error', () => {}) SIEMPRE (valor mal formado interpretado como IpAddress tumbaría el proceso).
import snmp from 'net-snmp'
import type { OltRow } from './olt.ts'

const OID = {
  ifDescr: '1.3.6.1.2.1.2.2.1.2',
  ifOperStatus: '1.3.6.1.2.1.2.2.1.8',
  ifInOctets: '1.3.6.1.2.1.2.2.1.10',
  ifOutOctets: '1.3.6.1.2.1.2.2.1.16',
  sysUpTime: '1.3.6.1.2.1.1.3.0',
}

function sesion(o: OltRow) {
  const s = snmp.createSession(o.host, o.snmp_community || 'public', {
    version: o.snmp_version === '1' ? snmp.Version1 : snmp.Version2c,
    timeout: 4000, retries: 1,
  })
  s.on('error', () => { /* obligatorio: ver cabecera */ })
  return s
}

function columna(s: snmp.Session, oid: string): Promise<Map<number, snmp.Varbind['value']>> {
  return new Promise((resolve) => {
    const m = new Map<number, snmp.Varbind['value']>()
    s.subtree(oid, 20,
      (vbs) => { for (const vb of vbs) { if (!snmp.isVarbindError(vb)) m.set(Number(vb.oid.split('.').pop()), vb.value) } },
      () => resolve(m))
  })
}

export interface OnuSnmp { port: number; onuId: number; online: boolean; bytesIn: number; bytesOut: number }

/** Estado y contadores de todas las ONUs. Counter32 se reinicia (~4GB): la tasa se calcula en el consumidor. */
export async function snmpOnus(o: OltRow): Promise<OnuSnmp[]> {
  const s = sesion(o)
  try {
    const [descr, oper, inO, outO] = await Promise.all([
      columna(s, OID.ifDescr), columna(s, OID.ifOperStatus), columna(s, OID.ifInOctets), columna(s, OID.ifOutOctets),
    ])
    const out: OnuSnmp[] = []
    for (const [idx, d] of descr) {
      const m = String(d).match(/GPON0*(\d+)ONU0*(\d+)/i)
      if (!m) continue
      out.push({ port: +m[1]!, onuId: +m[2]!, online: Number(oper.get(idx)) === 1, bytesIn: Number(inO.get(idx) ?? 0), bytesOut: Number(outO.get(idx) ?? 0) })
    }
    return out
  } finally { try { s.close() } catch { /* noop */ } }
}

export function snmpUptime(o: OltRow): Promise<string | null> {
  const s = sesion(o)
  return new Promise((resolve) => {
    s.get([OID.sysUpTime], (err, vbs) => {
      try { s.close() } catch { /* noop */ }
      if (err || !vbs?.[0] || snmp.isVarbindError(vbs[0])) return resolve(null)
      const ticks = Number(vbs[0].value)
      const d = Math.floor(ticks / 8_640_000), h = Math.floor((ticks % 8_640_000) / 360_000)
      resolve(`${d}d ${h}h`)
    })
  })
}
