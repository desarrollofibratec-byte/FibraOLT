// Datos derivados que se añaden a cada fila de ONT en las listas: marca (por el serial) y gestión TR-069 vinculada.
import { supabaseAdmin as db } from './supabase.ts'
import { candidatosSerialGpon } from './ont-serial.ts'
import { marcaDeSerial, type Marca } from './gpon-vendors.ts'

export interface Tr069Ref { id: string; modelo: string | null }

export async function enriquecerOnts<T extends { serial?: string | null }>(t: string, filas: T[]): Promise<(T & Marca & { tr069: Tr069Ref | null })[]> {
  // UNA consulta con los dispositivos TR-069 del tenant; se cruzan por todas las variantes del serial (hex ↔ ASCII)
  const { data } = await db.from('tr069_devices').select('id, cpe_serial, cpe_product_class').eq('tenant_id', t).limit(10000)
  const idx = new Map<string, Tr069Ref>()
  for (const d of data ?? []) for (const c of candidatosSerialGpon(d.cpe_serial)) idx.set(c.toUpperCase(), { id: d.id, modelo: d.cpe_product_class })
  return filas.map((f) => ({
    ...f, ...marcaDeSerial(f.serial),
    tr069: f.serial ? candidatosSerialGpon(f.serial).map((c) => idx.get(c.toUpperCase())).find(Boolean) ?? null : null,
  }))
}
