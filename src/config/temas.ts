// Fichas de los temas (nombre y vista previa del selector). Los colores reales viven en src/themes.css,
// generado por scripts/gen-themes.mjs — al agregar un tema, agrégalo en ambos lugares.
export interface Tema {
  id: string
  nombre: string
  descripcion: string
  oscuro: boolean
  /** colores de la miniatura: fondo de página, superficie, barra superior, acento */
  vista: { page: string; surface: string; nav: string; accent: string }
  /** color de la barra del navegador móvil */
  navegador: string
}

export const TEMAS: Tema[] = [
  { id: 'claro', nombre: 'Blanco', descripcion: 'Limpio y luminoso', oscuro: false, navegador: '#ffffff', vista: { page: '#f4f7fb', surface: '#ffffff', nav: '#ffffff', accent: '#2563eb' } },
  { id: 'oscuro', nombre: 'Oscuro', descripcion: 'Negro con acento rojo', oscuro: true, navegador: '#0c0d10', vista: { page: '#111215', surface: '#1a1b20', nav: '#0c0d10', accent: '#f0414b' } },
  { id: 'azul', nombre: 'Azul oscuro', descripcion: 'Noche con luz cian', oscuro: true, navegador: '#030a14', vista: { page: '#0b1424', surface: '#111d33', nav: '#030a14', accent: '#38b6ff' } },
  { id: 'esmeralda', nombre: 'Verde oscuro', descripcion: 'Bosque esmeralda', oscuro: true, navegador: '#030a07', vista: { page: '#0a1511', surface: '#10211b', nav: '#030a07', accent: '#10b981' } },
  { id: 'violeta', nombre: 'Violeta oscuro', descripcion: 'Neón nocturno', oscuro: true, navegador: '#07040f', vista: { page: '#120d20', surface: '#1b1430', nav: '#07040f', accent: '#9061f9' } },
]

export const TEMA_POR_DEFECTO = 'claro'
export const CLAVE_TEMA = 'fibraolt_tema'
