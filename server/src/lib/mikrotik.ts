import { supabaseAdmin as db } from './supabase.ts'
import { HttpError } from './errors.ts'
import type { MkCreds } from '../mikrotik/client.ts'

export interface MkRow extends MkCreds {
  id: string; tenant_id: string; nombre: string; ssh_port: number
  lat: number | null; lng: number | null
  last_test_ok: boolean | null; last_test_at: string | null
}

/** Lee el router (con credenciales) filtrando SIEMPRE por tenant. Solo backend. */
export async function getMikrotik(tenantId: string, id: string): Promise<MkRow> {
  const { data, error } = await db.from('mikrotik_devices').select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle()
  if (error) throw new HttpError(500, error.message)
  if (!data) throw new HttpError(404, 'MikroTik no encontrado')
  return data as MkRow
}

/** Nombre pedido por el doc 09: credenciales del router, validadas contra el tenant. */
export const getMikrotikCredenciales = getMikrotik

/** Versión segura para el navegador: nunca la contraseña. */
export function publicMk(o: Record<string, unknown>) {
  const { password, ...rest } = o
  return { ...rest, tiene_password: !!password }
}

// Columnas que SÍ pueden llegar al frontend (nunca `password`, nunca select *)
export const MK_COLUMNAS = 'id, tenant_id, nombre, host, port, ssh_port, username, use_tls, lat, lng, last_test_ok, last_test_at, created_at'
