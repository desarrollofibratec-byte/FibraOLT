import { supabaseAdmin as db } from './supabase.ts'
import { HttpError } from './errors.ts'
import type { Conexion } from '../ssh/shell.ts'

export type Brand = 'huawei' | 'vsol' | 'zte'

export interface OltRow {
  id: string; tenant_id: string; nombre: string; host: string; brand: Brand
  ssh_port: number; protocol?: 'ssh' | 'telnet'; username: string | null; password: string | null
  extra_params: Record<string, unknown> | null
  zona: string | null; snmp_community: string; snmp_version: string
  [k: string]: unknown
}

/** Lee la OLT (con credenciales) filtrando SIEMPRE por tenant y, si se pide, por marca. Solo backend. */
export async function getOlt(tenantId: string, oltId: string, brand?: Brand): Promise<OltRow> {
  let q = db.from('olt_devices').select('*').eq('tenant_id', tenantId).eq('id', oltId)
  if (brand) q = q.eq('brand', brand)
  const { data, error } = await q.maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, brand ? `OLT ${brand} no encontrada` : 'OLT no encontrada')
  return data as OltRow
}

export function conexion(o: OltRow): Conexion {
  return { host: o.host, protocol: o.protocol === 'telnet' ? 'telnet' : 'ssh', port: o.ssh_port ?? (o.protocol === 'telnet' ? 23 : 22), username: o.username ?? '', password: o.password ?? '' }
}
export const enablePass = (o: OltRow): string => String((o.extra_params ?? {}).enable_pass ?? o.password ?? '')

/** Versión segura para el navegador: nunca password ni enable_pass */
export function publicOlt(o: Record<string, unknown>) {
  const { password: _p, extra_params, ...rest } = o
  const ep = { ...((extra_params as Record<string, unknown>) ?? {}) }
  delete ep.enable_pass
  return { ...rest, extra_params: ep, tiene_password: !!_p }
}
