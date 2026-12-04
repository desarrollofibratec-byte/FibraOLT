<script setup lang="ts">
// Globo terráqueo de puntos con pulsos de luz viajando por "fibras" entre ciudades. Canvas 2D, sin dependencias.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { LAND_MASK, LAND_STEP } from '@/assets/land-mask'

const canvas = ref<HTMLCanvasElement | null>(null)
const rad = (g: number) => (g * Math.PI) / 180

// Puntos de tierra (lat, lon) leídos de la máscara
const tierra: [number, number][] = []
LAND_MASK.forEach((fila, r) => {
  for (let c = 0; c < fila.length; c++) if (fila[c] === '1') tierra.push([rad(90 - LAND_STEP * (r + 0.5)), rad(-180 + LAND_STEP * (c + 0.5))])
})

// Ciudades de los extremos de las rutas [lat, lon]
const CIUDADES: [number, number][] = [
  [19.4, -99.1], [40.7, -74], [34, -118.2], [4.7, -74.1], [-23.5, -46.6], [-34.6, -58.4], [51.5, -0.1], [40.4, -3.7],
  [6.5, 3.4], [-26.2, 28], [25.2, 55.3], [19.1, 72.9], [1.35, 103.8], [35.7, 139.7], [-33.9, 151.2], [55.7, 37.6], [30, 31.2], [-12, -77], [37.8, -122.4],
]
const vec = (lat: number, lon: number): [number, number, number] => [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)]
const ciudadesV = CIUDADES.map(([la, lo]) => ({ lat: rad(la), lon: rad(lo), v: vec(rad(la), rad(lo)) }))

interface Ruta { a: number; b: number; t: number; dur: number; puntos: [number, number, number][]; alt: number }
const PUNTOS_RUTA = 48

function nuevaRuta(t0 = 0): Ruta {
  const a = Math.floor(Math.random() * ciudadesV.length)
  let b = a, ang = 0
  for (let i = 0; i < 20 && ang < 0.6; i++) {
    b = Math.floor(Math.random() * ciudadesV.length)
    const [x, y, z] = ciudadesV[a]!.v, [p, q, r] = ciudadesV[b]!.v
    ang = Math.acos(Math.min(1, Math.max(-1, x * p + y * q + z * r)))
  }
  const va = ciudadesV[a]!.v, vb = ciudadesV[b]!.v
  const dot = Math.min(1, Math.max(-1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2])), om = Math.acos(dot) || 0.0001, so = Math.sin(om)
  const alt = 0.05 + 0.2 * (om / Math.PI)
  const puntos: [number, number, number][] = []
  for (let i = 0; i <= PUNTOS_RUTA; i++) {
    const f = i / PUNTOS_RUTA, k1 = Math.sin((1 - f) * om) / so, k2 = Math.sin(f * om) / so, h = 1 + alt * Math.sin(Math.PI * f)
    puntos.push([(k1 * va[0] + k2 * vb[0]) * h, (k1 * va[1] + k2 * vb[1]) * h, (k1 * va[2] + k2 * vb[2]) * h])
  }
  return { a, b, t: t0, dur: 4.5 + Math.random() * 3, puntos, alt }
}

let raf = 0, ro: ResizeObserver | undefined, alCambiarVisibilidad: (() => void) | undefined

onMounted(() => {
  const cv = canvas.value!, ctx = cv.getContext('2d')!
  const reducido = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let W = 0, H = 0, dpr = 1
  const rutas: Ruta[] = Array.from({ length: 9 }, (_, i) => nuevaRuta(-i * 0.7))
  let giro = rad(100) // empieza mirando América
  const INCL = rad(22)
  const cI = Math.cos(INCL), sI = Math.sin(INCL)

  function medir() {
    const r = cv.getBoundingClientRect()
    dpr = Math.min(window.devicePixelRatio || 1, 2)
    W = r.width; H = r.height
    cv.width = Math.max(1, Math.round(W * dpr)); cv.height = Math.max(1, Math.round(H * dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }

  /** Gira (eje Y) e inclina (eje X) un punto de la esfera → coordenadas de pantalla + profundidad */
  const proyectar = (p: [number, number, number], cx: number, cy: number, R: number) => {
    const cg = Math.cos(giro), sg = Math.sin(giro)
    const x = p[0] * cg + p[2] * sg, z0 = -p[0] * sg + p[2] * cg
    const y = p[1] * cI - z0 * sI, z = p[1] * sI + z0 * cI
    return { x: cx + x * R, y: cy - y * R, z }
  }

  // Dirección de la luz (arriba-izquierda, hacia el espectador) para sombrear la tierra y el océano
  const LUZ = (() => { const v = [-0.45, 0.55, 0.7], n = Math.hypot(v[0]!, v[1]!, v[2]!); return [v[0]! / n, v[1]! / n, v[2]! / n] })()
  // Tierra: 6 tonos de verde, del bosque oscuro al verde brillante (se agrupan para dibujar rápido)
  const VERDES = ['rgb(16,70,40)', 'rgb(22,101,52)', 'rgb(21,128,61)', 'rgb(34,160,80)', 'rgb(74,200,110)', 'rgb(134,239,172)']

  function dibujar(dt: number) {
    ctx.clearRect(0, 0, W, H)
    const R = Math.min(W, H * 0.8) * 0.4, cx = W * 0.5, cy = H * 0.42

    // Sombra suave bajo el planeta (da profundidad sobre el fondo claro)
    const suelo = ctx.createRadialGradient(cx, cy + R * 1.12, R * 0.1, cx, cy + R * 1.12, R * 0.95)
    suelo.addColorStop(0, 'rgba(30,64,175,.22)'); suelo.addColorStop(1, 'rgba(30,64,175,0)')
    ctx.save(); ctx.translate(0, 0); ctx.scale(1, 0.16); ctx.fillStyle = suelo
    ctx.beginPath(); ctx.arc(cx, (cy + R * 1.12) / 0.16, R * 0.95, 0, Math.PI * 2); ctx.fill(); ctx.restore()

    // Atmósfera azul
    const halo = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.5)
    halo.addColorStop(0, 'rgba(56,189,248,.42)'); halo.addColorStop(0.4, 'rgba(59,130,246,.16)'); halo.addColorStop(1, 'rgba(59,130,246,0)')
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, R * 1.5, 0, Math.PI * 2); ctx.fill()

    // Océano
    const mar = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.05, cx, cy, R * 1.02)
    mar.addColorStop(0, '#2b7fe0'); mar.addColorStop(0.4, '#1a5fc0'); mar.addColorStop(0.8, '#0b3b8a'); mar.addColorStop(1, '#051c4b')
    ctx.fillStyle = mar; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill()

    // Meridianos y paralelos muy tenues
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(186,230,253,.13)'
    const traza = (pts: [number, number, number][]) => {
      ctx.beginPath(); let abajo = false
      for (const q of pts) { const p = proyectar(q, cx, cy, R); if (p.z <= 0) { abajo = false; continue } if (!abajo) { ctx.moveTo(p.x, p.y); abajo = true } else ctx.lineTo(p.x, p.y) }
      ctx.stroke()
    }
    for (let m = 0; m < 12; m++) traza(Array.from({ length: 61 }, (_, k) => vec(rad(-90 + k * 3), rad(m * 30))))
    for (const la of [-60, -30, 0, 30, 60]) traza(Array.from({ length: 73 }, (_, k) => vec(rad(la), rad(k * 5))))

    // Continentes: puntos verdes iluminados
    const lotes: number[][] = VERDES.map(() => [])
    const cg = Math.cos(giro), sg = Math.sin(giro)
    for (const [la, lo] of tierra) {
      const px = Math.cos(la) * Math.sin(lo), py = Math.sin(la), pz = Math.cos(la) * Math.cos(lo)
      const x = px * cg + pz * sg, z0 = -px * sg + pz * cg
      const y = py * cI - z0 * sI, z = py * sI + z0 * cI
      if (z <= 0.02) continue
      const lam = Math.max(0, x * LUZ[0]! + y * LUZ[1]! + z * LUZ[2]!)
      const b = Math.min(1, 0.12 + 0.88 * lam) * (0.55 + 0.45 * Math.min(1, z * 1.6)) // más oscuro hacia el borde
      lotes[Math.min(VERDES.length - 1, Math.floor(b * VERDES.length))]!.push(cx + x * R, cy - y * R)
    }
    const tam = Math.max(2, R / 100)
    lotes.forEach((l, i) => { ctx.fillStyle = VERDES[i]!; for (let k = 0; k < l.length; k += 2) ctx.fillRect(l[k]! - tam / 2, l[k + 1]! - tam / 2, tam, tam) })

    // Zona de sombra (lado opuesto a la luz) y brillo del borde
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip()
    const sombra = ctx.createRadialGradient(cx - R * 0.42, cy - R * 0.46, R * 0.35, cx, cy, R * 1.08)
    sombra.addColorStop(0, 'rgba(2,8,30,0)'); sombra.addColorStop(1, 'rgba(2,8,30,.6)')
    ctx.fillStyle = sombra; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); ctx.restore()
    const borde = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.04)
    borde.addColorStop(0, 'rgba(125,211,252,0)'); borde.addColorStop(0.65, 'rgba(125,211,252,.5)'); borde.addColorStop(1, 'rgba(125,211,252,0)')
    ctx.fillStyle = borde; ctx.beginPath(); ctx.arc(cx, cy, R * 1.04, 0, Math.PI * 2); ctx.fill()

    // Fibras: pulsos de luz AMARILLA entre ciudades
    // Mezcla normal (la aditiva se vuelve blanca e invisible sobre un fondo claro)
    for (let i = 0; i < rutas.length; i++) {
      const r = rutas[i]!
      r.t += dt
      if (r.t > r.dur + 0.8) { rutas[i] = nuevaRuta(0); continue }
      if (r.t < 0) continue
      const prog = Math.min(1, r.t / r.dur)
      const vida = r.t < 0.5 ? r.t / 0.5 : r.t > r.dur ? Math.max(0, 1 - (r.t - r.dur) / 0.8) : 1
      const proy = r.puntos.map((p) => proyectar(p, cx, cy, R))

      const hasta = Math.floor(prog * PUNTOS_RUTA)
      ctx.lineWidth = 1.2; ctx.lineCap = 'round'
      for (let k = 1; k <= hasta; k++) {
        const a = proy[k - 1]!, b = proy[k]!
        if (a.z < 0 || b.z < 0) continue
        ctx.strokeStyle = `rgba(250,204,21,${0.7 * vida})`; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
      }
      const cola = 14
      for (let k = Math.max(1, hasta - cola); k <= hasta; k++) {
        const a = proy[k - 1]!, b = proy[k]!
        if (a.z < 0 || b.z < 0) continue
        const f = (k - (hasta - cola)) / cola
        ctx.lineWidth = 1.6 + 2.4 * f; ctx.strokeStyle = `rgba(253,224,71,${0.98 * f * vida})`
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
      }
      const h = proy[Math.min(hasta, PUNTOS_RUTA)]!
      if (h.z > 0 && prog < 1) {
        const g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, 15)
        g.addColorStop(0, `rgba(255,255,255,${vida})`); g.addColorStop(0.2, `rgba(254,240,138,${0.95 * vida})`); g.addColorStop(0.5, `rgba(250,204,21,${0.55 * vida})`); g.addColorStop(1, 'rgba(245,158,11,0)')
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(h.x, h.y, 15, 0, Math.PI * 2); ctx.fill()
      }
      for (const [idx, esDestino] of [[r.a, false], [r.b, true]] as const) {
        const c = ciudadesV[idx]!, p = proyectar([c.v[0], c.v[1], c.v[2]], cx, cy, R)
        if (p.z <= 0) continue
        const llego = esDestino ? Math.max(0, Math.min(1, (r.t - r.dur) / 0.8)) : 0
        ctx.fillStyle = `rgba(250,204,21,${vida})`; ctx.strokeStyle = `rgba(255,255,255,${0.9 * vida})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
        if (esDestino && prog >= 1) { ctx.strokeStyle = `rgba(245,158,11,${0.95 * (1 - llego)})`; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(p.x, p.y, 3 + llego * 18, 0, Math.PI * 2); ctx.stroke() }
      }
    }
    ctx.globalCompositeOperation = 'source-over'
  }

  medir()
  ro = new ResizeObserver(() => { medir(); if (reducido) dibujar(0) })
  ro.observe(cv)

  if (reducido) { rutas.forEach((r) => (r.t = r.dur * 0.7)); dibujar(0); return }
  let previo = performance.now()
  const bucle = (ahora: number) => {
    const dt = Math.min(0.05, (ahora - previo) / 1000); previo = ahora
    giro += rad(3.2) * dt
    dibujar(dt)
    raf = requestAnimationFrame(bucle)
  }
  raf = requestAnimationFrame(bucle)
  // Pausa cuando la pestaña no se ve (ahorra batería)
  alCambiarVisibilidad = () => {
    cancelAnimationFrame(raf)
    if (!document.hidden) { previo = performance.now(); raf = requestAnimationFrame(bucle) }
  }
  document.addEventListener('visibilitychange', alCambiarVisibilidad)
})
onBeforeUnmount(() => {
  cancelAnimationFrame(raf); ro?.disconnect()
  if (alCambiarVisibilidad) document.removeEventListener('visibilitychange', alCambiarVisibilidad)
})
</script>

<template>
  <canvas ref="canvas" class="size-full" aria-hidden="true" />
</template>
