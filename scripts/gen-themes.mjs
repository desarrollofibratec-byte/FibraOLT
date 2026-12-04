// Genera src/themes.css (un bloque por tema). Los temas redefinen las variables de color de Tailwind (slate, tonos de estado,
// acento…), así TODA la interfaz cambia sin tocar los componentes. Para agregar un tema: añade un objeto a TEMAS, ejecuta
//   node scripts/gen-themes.mjs
// y agrega su ficha (nombre/vista previa) en src/config/temas.ts.
import fs from 'node:fs'

const hex = (h, s, l) => {
  s /= 100; l /= 100
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l)
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('')
}

// ---- Escala de grises: claros usan la de Tailwind; oscuros se INVIERTEN (slate-50 = fondo sutil … slate-900 = texto principal) ----
const SLATE_CLARO = { 50: '#f8fafc', 100: '#f1f5f9', 200: '#e2e8f0', 300: '#cbd5e1', 400: '#94a3b8', 500: '#64748b', 600: '#475569', 700: '#334155', 800: '#1e293b', 900: '#0f172a', 950: '#020617' }
const escalaOscura = (h, s) => ({
  50: hex(h, s, 13), 100: hex(h, s, 16), 200: hex(h, s, 21), 300: hex(h, s, 28), 400: hex(h, s * 0.6, 62), 500: hex(h, s * 0.55, 70),
  600: hex(h, s * 0.5, 78), 700: hex(h, s * 0.45, 86), 800: hex(h, s * 0.4, 92), 900: hex(h, s * 0.3, 96), 950: hex(h, s * 0.3, 98),
})

// Tonos de las alertas (rojo/verde/ámbar/azul): en oscuro, fondo profundo + texto claro
const ESTADO_CLARO = {
  'red-50': '#fef2f2', 'red-300': '#fca5a5', 'red-600': '#dc2626', 'red-700': '#b91c1c',
  'emerald-50': '#ecfdf5', 'emerald-700': '#047857', 'amber-50': '#fffbeb', 'amber-300': '#fcd34d', 'amber-800': '#92400e',
  'blue-50': '#eff6ff', 'blue-600': '#2563eb', 'blue-800': '#1e40af',
}
const ESTADO_OSCURO = {
  'red-50': hex(355, 55, 14), 'red-300': hex(355, 45, 32), 'red-600': hex(355, 90, 74), 'red-700': hex(355, 92, 80),
  'emerald-50': hex(155, 50, 12), 'emerald-700': hex(155, 65, 68), 'amber-50': hex(40, 60, 13), 'amber-300': hex(40, 55, 32), 'amber-800': hex(42, 95, 72),
  'blue-50': hex(215, 55, 15), 'blue-600': hex(212, 95, 72), 'blue-800': hex(212, 90, 80),
}

const TEMAS = [
  {
    id: 'claro', oscuro: false,
    page: '#f4f7fb', surface: '#ffffff', nav: '#ffffff', navHover: '#eef2f7', navFg: '#334155', navHi: '#0f172a', navLine: '#e2e8f0',
    accent: '#2563eb', green: '#16a34a', amber: '#f59e0b', danger: '#dc2626',
    acc: { 300: '#93c5fd', 400: '#60a5fa', 500: '#3b82f6', 600: '#1d4ed8' }, glow: { punto: '147,197,253', linea: '96,165,250', halo: '59,130,246' }, loginBg: '#eef4fb',
  },
  {
    id: 'oscuro', oscuro: true, h: 220, s: 7,
    page: hex(220, 7, 7), surface: hex(220, 7, 11), nav: hex(220, 7, 5), navHover: hex(220, 7, 14), navFg: '#cbd5e1', navHi: '#ffffff', navLine: hex(220, 7, 16),
    accent: '#f0414b', green: '#22c55e', amber: '#f59e0b', danger: '#ef4444',
    acc: { 300: '#fca5a5', 400: '#f87171', 500: '#ef4444', 600: '#b91c1c' }, glow: { punto: '252,165,165', linea: '248,113,113', halo: '239,68,68' }, loginBg: '#eef4fb',
  },
  {
    id: 'azul', oscuro: true, h: 218, s: 38,
    page: hex(218, 45, 8), surface: hex(218, 40, 12), nav: hex(218, 50, 5), navHover: hex(218, 40, 15), navFg: '#cbd5e1', navHi: '#ffffff', navLine: hex(218, 40, 17),
    accent: '#38b6ff', green: '#22c55e', amber: '#f59e0b', danger: '#ef4444',
    acc: { 300: '#67e8f9', 400: '#22d3ee', 500: '#06b6d4', 600: '#2563eb' }, glow: { punto: '103,232,249', linea: '34,211,238', halo: '34,211,238' }, loginBg: '#eef4fb',
  },
  {
    id: 'esmeralda', oscuro: true, h: 160, s: 28,
    page: hex(160, 30, 6), surface: hex(160, 28, 10), nav: hex(160, 32, 4), navHover: hex(160, 28, 13), navFg: '#cbd5e1', navHi: '#ffffff', navLine: hex(160, 26, 15),
    accent: '#10b981', green: '#34d399', amber: '#f59e0b', danger: '#ef4444',
    acc: { 300: '#6ee7b7', 400: '#34d399', 500: '#10b981', 600: '#047857' }, glow: { punto: '110,231,183', linea: '52,211,153', halo: '16,185,129' }, loginBg: '#eef4fb',
  },
  {
    id: 'violeta', oscuro: true, h: 262, s: 30,
    page: hex(262, 35, 8), surface: hex(262, 30, 12), nav: hex(262, 38, 5), navHover: hex(262, 30, 15), navFg: '#d4d4e8', navHi: '#ffffff', navLine: hex(262, 28, 17),
    accent: '#9061f9', green: '#22c55e', amber: '#f59e0b', danger: '#ef4444',
    acc: { 300: '#c4b5fd', 400: '#a78bfa', 500: '#8b5cf6', 600: '#6d28d9' }, glow: { punto: '196,181,253', linea: '167,139,250', halo: '139,92,246' }, loginBg: '#eef4fb',
  },
]

const vars = (obj, prefijo) => Object.entries(obj).map(([k, v]) => `  --color-${prefijo}${k}: ${v};`).join('\n')

let css = '/* GENERADO por scripts/gen-themes.mjs — no editar a mano */\n'
for (const t of TEMAS) {
  const slate = t.oscuro ? escalaOscura(t.h, t.s) : SLATE_CLARO
  const estado = t.oscuro ? ESTADO_OSCURO : ESTADO_CLARO
  css += `
html[data-theme='${t.id}'] {
  color-scheme: ${t.oscuro ? 'dark' : 'light'};
  --surface: ${t.surface};
  --color-page: ${t.page};
  --color-nav: ${t.nav};
  --color-nav-hover: ${t.navHover};
  --color-nav-fg: ${t.navFg};
  --color-nav-hi: ${t.navHi};
  --color-nav-line: ${t.navLine};
  --color-so-blue: ${t.accent};
  --color-so-green: ${t.green};
  --color-so-amber: ${t.amber};
  --color-so-red: ${t.danger};
${vars(slate, 'slate-')}
${vars(estado, '')}
${vars(t.acc, 'acc-')}
  --glow-punto: ${t.glow.punto};
  --glow-linea: ${t.glow.linea};
  --glow-halo: ${t.glow.halo};
  --login-bg: ${t.loginBg};
}
`
}
// Las superficies blancas (tarjetas, modales, menús) siguen al tema; text-white y bg-white/xx NO se tocan
css += `
html[data-theme] .bg-white { background-color: var(--surface); }
html[data-theme] body { background-color: var(--color-page); }

/* Zonas con diseño oscuro propio (login): restauran la escala estándar para no invertirse con el tema */
.palette-raw {
  color-scheme: light;
${vars(SLATE_CLARO, 'slate-')}
${vars(ESTADO_CLARO, '')}
}
`
fs.writeFileSync('src/themes.css', css)
console.log('temas:', TEMAS.map((t) => t.id).join(', '), '→ src/themes.css', css.length, 'bytes')
