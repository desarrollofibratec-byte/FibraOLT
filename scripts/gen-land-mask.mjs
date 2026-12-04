// Genera src/assets/land-mask.ts: máscara tierra/mar del planeta (rejilla 2°) para dibujar el globo del login.
// Uso (solo si se quiere regenerar): node scripts/gen-land-mask.mjs
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { feature } from 'topojson-client'
import { geoContains } from 'd3-geo'
const require = createRequire(import.meta.url)
const topo = require('world-atlas/land-110m.json')
const tierra = feature(topo, topo.objects.land)
const PASO = 2, COLS = 360 / PASO, FILAS = 180 / PASO
const filas = []
for (let r = 0; r < FILAS; r++) {
  const lat = 90 - PASO * (r + 0.5)
  let fila = ''
  for (let c = 0; c < COLS; c++) fila += geoContains(tierra, [-180 + PASO * (c + 0.5), lat]) ? '1' : '0'
  filas.push(fila)
}
fs.mkdirSync('src/assets', { recursive: true })
fs.writeFileSync('src/assets/land-mask.ts',
  `// Generado por scripts/gen-land-mask.mjs (Natural Earth 110m vía world-atlas). Rejilla de ${PASO}°: fila 0 = lat 90°N, columna 0 = lon -180°.\nexport const LAND_STEP = ${PASO}\nexport const LAND_MASK = [\n${filas.map((f) => `  '${f}',`).join('\n')}\n]\n`)
console.log('filas', FILAS, 'cols', COLS, 'puntos de tierra', filas.join('').split('1').length - 1)
