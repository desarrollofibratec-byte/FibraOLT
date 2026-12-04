// Parser de listas M3U (#EXTINF:-1 tvg-logo="..." group-title="...",Nombre + URL).
export interface EntradaM3u { nombre: string; url: string; grupo: string | null; logo: string | null }

const atributo = (linea: string, clave: string) => new RegExp(`${clave}="([^"]*)"`, 'i').exec(linea)?.[1]?.trim() || null

export function parsearM3u(texto: string): EntradaM3u[] {
  const salida: EntradaM3u[] = []
  let pendiente: Omit<EntradaM3u, 'url'> | null = null
  for (const cruda of texto.split(/\r?\n/)) {
    const linea = cruda.trim()
    if (!linea) continue
    if (linea.toUpperCase().startsWith('#EXTINF')) {
      const coma = linea.lastIndexOf(',')
      const nombre = (coma >= 0 ? linea.slice(coma + 1) : '').trim() || atributo(linea, 'tvg-name') || 'Canal'
      pendiente = { nombre, grupo: atributo(linea, 'group-title'), logo: atributo(linea, 'tvg-logo') }
    } else if (!linea.startsWith('#') && /^(https?|rtmp|rtsp|udp):\/\//i.test(linea)) {
      salida.push({ nombre: pendiente?.nombre ?? 'Canal', grupo: pendiente?.grupo ?? null, logo: pendiente?.logo ?? null, url: linea })
      pendiente = null
    }
  }
  return salida
}
