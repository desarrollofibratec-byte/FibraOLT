// Genera los logos livianos del sistema a partir de src/assets/fibraOLT.png (original de 1.3 MB).
//   src/assets/logo-claro.webp / logo-oscuro.webp   logo SIN fondo (transparente): para barras claras / para fondos oscuros
//   public/favicon.png        icono de pestaña (el globo)
//   public/apple-touch-icon.png
// Uso: node scripts/gen-brand-assets.mjs
import fs from 'node:fs'
import sharp from 'sharp'

const origen = 'src/assets/fibraOLT.png'
// ---- Logo SIN fondo ("color a alfa"): el blanco del original pasa a transparente conservando los bordes suaves ----
// Dos variantes: la original (letras negras, para barras claras) y otra con lo gris/negro invertido a blanco (para fondos oscuros).
const { data, info } = await sharp(origen).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
const { width: W0, height: H0 } = info
const claro = Buffer.alloc(data.length), oscuro = Buffer.alloc(data.length)
let x0 = W0, y0 = H0, x1 = 0, y1 = 0
for (let i = 0; i < data.length; i += 4) {
  const r = data[i], g = data[i + 1], bl = data[i + 2]
  const t = Math.max(0, (254 - Math.min(r, g, bl)) / 254)         // cuánto "no es blanco" tiene el pixel
  const alfa = Math.min(1, Math.max(0, (t - 0.03) / 0.97))        // piso de ruido (el fondo no es 255 exacto)
  let cr = 0, cg = 0, cb = 0
  if (alfa > 0) { // color verdadero = lo que había encima del blanco
    const k = 254 * (1 - alfa)
    cr = Math.min(255, Math.max(0, (r - k) / alfa)); cg = Math.min(255, Math.max(0, (g - k) / alfa)); cb = Math.min(255, Math.max(0, (bl - k) / alfa))
  }
  claro[i] = cr; claro[i + 1] = cg; claro[i + 2] = cb; claro[i + 3] = Math.round(alfa * 255)
  const neutro = Math.max(cr, cg, cb) - Math.min(cr, cg, cb) < 45 // negro/gris (letras «Fibra», cuadrícula, sombras)
  const v = (cr + cg + cb) / 3
  oscuro[i] = neutro ? 255 - v * 0.92 : cr; oscuro[i + 1] = neutro ? 255 - v * 0.92 : cg; oscuro[i + 2] = neutro ? 255 - v * 0.92 : cb; oscuro[i + 3] = claro[i + 3]
  if (alfa > 0.08) { const px = (i / 4) % W0, py = Math.floor(i / 4 / W0); if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py }
}
const caja = { left: Math.max(0, x0 - 6), top: Math.max(0, y0 - 6), width: Math.min(W0, x1 + 7) - Math.max(0, x0 - 6), height: Math.min(H0, y1 + 7) - Math.max(0, y0 - 6) }
console.log('logo sin fondo:', caja.width, 'x', caja.height)
const salida = async (buf, archivo) => sharp(buf, { raw: { width: W0, height: H0, channels: 4 } }).extract(caja).resize({ width: 820 }).webp({ quality: 92, alphaQuality: 100 }).toFile(archivo)
await salida(claro, 'src/assets/logo-claro.webp')
await salida(oscuro, 'src/assets/logo-oscuro.webp')
fs.rmSync('src/assets/logo.webp', { force: true })

// Círculo centrado en el globo (descarta el anillo y las letras) con fondo transparente
const R = 262, CX = 806, CY = 305
const mascara = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${2 * R}" height="${2 * R}"><circle cx="${R}" cy="${R}" r="${R}" fill="#fff"/></svg>`)
const globo = await sharp(origen).extract({ left: CX - R, top: CY - R, width: 2 * R, height: 2 * R }).composite([{ input: mascara, blend: 'dest-in' }]).png().toBuffer()
await sharp(globo).resize(256, 256).png().toFile('public/favicon.png')
await sharp(globo).resize(160, 160).extend({ top: 10, bottom: 10, left: 10, right: 10, background: '#ffffff' }).flatten({ background: '#ffffff' }).png().toFile('public/apple-touch-icon.png')
for (const f of ['src/assets/logo-claro.webp', 'src/assets/logo-oscuro.webp', 'public/favicon.png', 'public/apple-touch-icon.png']) console.log(f, fs.statSync(f).size, 'bytes')
