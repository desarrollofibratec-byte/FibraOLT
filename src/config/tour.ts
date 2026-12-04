// Recorrido guiado del sistema. Cada paso puede llevar a una pantalla (`ruta`) y resaltar un elemento (`data-tour="…"`).
// Sin `objetivo` el paso se muestra centrado (bienvenida, explicaciones generales).
// Para agregar un paso: añade el objeto aquí y, si resalta algo, pon data-tour="mi-id" en ese elemento de la pantalla.
import { BRAND } from './brand'

export interface PasoTour {
  ruta?: string
  /** valor de data-tour del elemento a resaltar */
  objetivo?: string
  titulo: string
  texto: string
  /** puntos cortos opcionales bajo el texto */
  puntos?: string[]
}

export const TOUR: PasoTour[] = [
  {
    ruta: '/',
    titulo: `Bienvenido a ${BRAND.name}`,
    texto: 'Este sistema te ayuda a administrar tu red de fibra: tus clientes, las OLT (los equipos que "reparten" la fibra) y los MikroTik (los routers). En unos minutos verás qué hace cada parte. Puedes salir cuando quieras con Esc.',
  },
  {
    ruta: '/',
    objetivo: 'nav',
    titulo: 'El menú de módulos',
    texto: 'Desde aquí te mueves por todo el sistema. Está ordenado por grupos: General, Red, Operación y Finanzas.',
    puntos: ['Los módulos con candado 🔒 son funciones que llegarán más adelante.', 'Hoy están activos: Dashboard, Clientes y contratos, OLT y MikroTik.'],
  },
  {
    ruta: '/',
    objetivo: 'dash-resumen',
    titulo: 'Resumen del negocio',
    texto: 'Las tarjetas de arriba te dan el pulso del negocio de un vistazo: cuántos clientes y contratos tienes y cómo van.',
  },
  {
    ruta: '/',
    objetivo: 'dash-red',
    titulo: 'Estado de la red en vivo',
    texto: 'Aquí ves tus OLT y MikroTik y si están funcionando. El sistema los revisa solo cada 30 segundos.',
    puntos: ['Verde = responde con normalidad.', 'Rojo = dejó de responder (se apagó, perdió internet o se desconectó). Te avisamos con una franja roja, un sonido y una notificación del navegador.'],
  },
  {
    ruta: '/',
    objetivo: 'campana',
    titulo: 'La campana de alertas',
    texto: 'Si algún equipo se cae, aquí aparece un número rojo con cuántos están sin respuesta. Al pulsarla te lleva al panel de estado. La alerta se quita sola cuando el equipo vuelve.',
  },
  {
    ruta: '/',
    objetivo: 'temas',
    titulo: 'Elige tu tema de color',
    texto: 'Cambia la apariencia del sistema a tu gusto: FibraOLT (rojo), Blanco, Oscuro, Azul oscuro, Verde oscuro o Violeta oscuro. Tu elección se guarda en tu cuenta y te sigue a cualquier computadora.',
  },
  {
    ruta: '/clientes',
    objetivo: 'nuevo-cliente',
    titulo: 'Clientes y contratos',
    texto: 'Aquí registras a tus clientes y sus contratos: datos personales, plan de internet, estado del servicio (activo, suspendido, cortado) y a qué equipo de red está conectado.',
    puntos: ['Con "Nuevo cliente" das de alta una persona.', 'Puedes verlos como lista o como tablero (Kanban) según su estado.', 'Dentro de cada cliente administras sus contratos y su ONU.'],
  },
  {
    ruta: '/olt',
    objetivo: 'nueva-olt',
    titulo: 'OLT: el corazón de la fibra',
    texto: 'La OLT es el equipo de tu central que conecta con las ONU/ONT de tus clientes. El sistema trabaja con Huawei, V-SOL y ZTE.',
    puntos: [
      'Al agregar una OLT se prueba la conexión primero; si no conecta, no se guarda. Así nunca queda un equipo mal configurado.',
      'Dentro de cada OLT: "Sincronizar" lee las ONU registradas, "Buscar ONUs nuevas" muestra las que están conectadas pero sin registrar, y "Registrar" las da de alta.',
      'También ves el estado de las tarjetas y puertos, CPU, memoria y temperatura, y puedes descargar su configuración (Backups).',
    ],
  },
  {
    ruta: '/mikrotik',
    objetivo: 'nuevo-mikrotik',
    titulo: 'MikroTik: tus routers',
    texto: 'Los MikroTik son los routers que dan internet a tus clientes. El sistema se conecta por la API de RouterOS, igual que haría un técnico, y valida la conexión antes de guardar.',
    puntos: [
      'Dentro de cada MikroTik hay pestañas: usuarios PPPoE, administradores, firewall IPv4/IPv6, pools y direcciones IP.',
      'Bloqueos: corta o restablece a un cliente por su IP.',
      'WireGuard: crea túneles VPN seguros con una vista previa antes de tocar el router.',
      'Backups: descarga la configuración del router.',
    ],
  },
  {
    ruta: '/mikrotik',
    objetivo: 'usuario',
    titulo: 'Tu cuenta',
    texto: 'Aquí ves con qué correo entraste, puedes activar la verificación en dos pasos (muy recomendable) y cerrar sesión. Cada empresa solo ve sus propios datos.',
  },
  {
    ruta: '/mikrotik',
    objetivo: 'guia',
    titulo: '¡Listo!',
    texto: 'Ya conoces las partes principales. Cuando quieras repetir este recorrido, pulsa este botón de Guía en la barra superior.',
  },
]
