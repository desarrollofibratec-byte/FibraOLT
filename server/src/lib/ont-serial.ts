// Serial GPON: 16 hex = 4 bytes de fabricante en ASCII (HWTC, ZTEG…) + 4 bytes de equipo.
// La OLT lo muestra en hex crudo (5A4B5858C32BEAD8) pero cada CPE decide cómo lo reporta por TR-069:
// algunos igual (hex) y otros ya decodificado (ZKXXC32BEAD8). Se generan todas las variantes plausibles
// para buscar con .in('cpe_serial', candidatos) en vez de una igualdad exacta.

const HEX16 = /^[0-9A-F]{16}$/

export const ascii4 = (hex: string): string | null => {
  const bytes = hex.slice(0, 8).match(/../g)!.map((h) => parseInt(h, 16))
  return bytes.every((b) => b >= 0x20 && b <= 0x7e) ? String.fromCharCode(...bytes) : null
}

export function candidatosSerialGpon(serial: string): string[] {
  const s = serial.trim().replace(/\s+/g, '')
  if (!s) return []
  const out = new Set<string>([s])
  const up = s.toUpperCase()
  out.add(up)
  if (HEX16.test(up)) {
    // hex → prefijo ASCII + resto en hex
    const fab = ascii4(up)
    if (fab) { out.add(fab + up.slice(8)); out.add((fab + up.slice(8)).toLowerCase()) }
    out.add(up.toLowerCase())
  } else if (s.length === 12 && /^[0-9A-Fa-f]{8}$/.test(s.slice(4)) && /^[\x21-\x7e]{4}$/.test(s.slice(0, 4))) {
    // 4 ASCII + 8 hex (ya decodificado) → hex crudo (para buscar en el sentido contrario: CPE → OLT)
    const pref = s.slice(0, 4)
    const hex = [...pref].map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('').toUpperCase() + up.slice(4)
    out.add(hex); out.add(hex.toLowerCase())
    out.add(pref.toUpperCase() + up.slice(4))
  }
  return [...out]
}

/** ¿Estos dos seriales (de la OLT y del CPE) son el mismo equipo? */
export const mismoSerialGpon = (a: string, b: string) => {
  const cb = new Set(candidatosSerialGpon(b).map((x) => x.toUpperCase()))
  return candidatosSerialGpon(a).some((x) => cb.has(x.toUpperCase()))
}
