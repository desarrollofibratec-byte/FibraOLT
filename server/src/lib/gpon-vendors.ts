// Marca de una ONT a partir de su serial GPON: los primeros 4 bytes son el ID de fabricante en ASCII (HWTC, ZTEG…).
import { ascii4 } from './ont-serial.ts'

// Códigos habituales. Un código que no está aquí se muestra tal cual (nunca se inventa una marca).
const MARCAS: Record<string, string> = {
  HWTC: 'Huawei', ZTEG: 'ZTE', FHTT: 'FiberHome', ALCL: 'Nokia / Alcatel-Lucent', VSOL: 'V-SOL', GPON: 'Genérica (GPON)',
  TPLG: 'TP-Link', ZYWL: 'Zyxel', DSNW: 'Dasan', UBNT: 'Ubiquiti', BRCM: 'Broadcom', RTKG: 'Realtek', MSTC: 'MitraStar',
  SCOM: 'Sagemcom', ITBS: 'Iskratel', ELTX: 'Eltex', GNXS: 'Genexis', CIGG: 'Cigtech', CMCC: 'China Mobile',
}

/** ID de fabricante (4 letras) o null si el serial no lo permite deducir. */
export function vendorIdGpon(serial: string | null | undefined): string | null {
  const s = (serial ?? '').trim().replace(/\s+/g, '')
  if (/^[0-9A-Fa-f]{16}$/.test(s)) return ascii4(s.toUpperCase())
  if (s.length >= 8 && /^[\x21-\x7e]{4}/.test(s)) return s.slice(0, 4).toUpperCase()
  return null
}

export interface Marca { vendor_id: string | null; marca: string | null; reconocida: boolean }
export function marcaDeSerial(serial: string | null | undefined): Marca {
  const id = vendorIdGpon(serial)
  if (!id) return { vendor_id: null, marca: null, reconocida: false }
  const m = MARCAS[id]
  return { vendor_id: id, marca: m ?? null, reconocida: !!m }
}
