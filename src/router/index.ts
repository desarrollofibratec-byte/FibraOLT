import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { usePermisosStore } from '@/stores/permisos'
import { MODULE_GROUPS } from '@/config/modules'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('@/views/auth/LoginView.vue'), meta: { public: true } },
    { path: '/restablecer', name: 'restablecer', component: () => import('@/views/auth/RestablecerView.vue'), meta: { public: true } },
    {
      path: '/',
      component: () => import('@/components/layout/AppLayout.vue'),
      children: [
        { path: '', name: 'dashboard', component: () => import('@/views/DashboardView.vue') },
        { path: 'seguridad', name: 'seguridad', component: () => import('@/views/SeguridadView.vue') },

        // Clientes y contratos (Fase 2)
        { path: 'clientes', name: 'clientes', component: () => import('@/views/clientes/ClientesListView.vue') },
        { path: 'clientes/nuevo', name: 'cliente-nuevo', component: () => import('@/views/clientes/ClienteFormView.vue') },
        { path: 'clientes/catalogos', name: 'catalogos', component: () => import('@/views/clientes/CatalogosView.vue') },
        { path: 'facturacion', name: 'facturacion', component: () => import('@/views/facturacion/FacturacionView.vue') },
        { path: 'clientes/:id/editar', name: 'cliente-editar', component: () => import('@/views/clientes/ClienteFormView.vue') },
        { path: 'clientes/:id', name: 'cliente-detalle', component: () => import('@/views/clientes/ClienteDetalleView.vue') },

        // TR-069 / GenieACS (Fase 8)
        { path: 'alta-servicio', name: 'alta-servicio', component: () => import('@/views/alta/AltaServicioView.vue') },
        { path: 'tr069', name: 'tr069', component: () => import('@/views/tr069/Tr069DevicesView.vue') },
        { path: 'tr069/servidores', name: 'tr069-servidores', component: () => import('@/views/tr069/Tr069ServidoresView.vue') },
        { path: 'tr069/:id', name: 'tr069-detalle', component: () => import('@/views/tr069/Tr069DeviceDetailView.vue') },

        { path: 'compras', name: 'compras', component: () => import('@/views/compras/ComprasView.vue') },
        { path: 'ventas', name: 'ventas', component: () => import('@/views/ventas/VentasView.vue') },
        { path: 'usuarios', name: 'usuarios', component: () => import('@/views/usuarios/UsuariosView.vue') },
        { path: 'contabilidad', name: 'contabilidad', component: () => import('@/views/contabilidad/ContabilidadView.vue') },
        { path: 'streaming', name: 'streaming', component: () => import('@/views/streaming/StreamingView.vue') },

        // Infraestructura e inventario (Fases 10–11)
        { path: 'infraestructura', name: 'infraestructura', component: () => import('@/views/infraestructura/InfraestructuraView.vue') },
        { path: 'infraestructura/topologia', name: 'infra-topologia', component: () => import('@/views/infraestructura/TopologiaView.vue') },
        { path: 'infraestructura/diagrama', name: 'infra-diagrama', component: () => import('@/views/infraestructura/DiagramaView.vue') },
        { path: 'infraestructura/olts', name: 'infra-olts', component: () => import('@/views/infraestructura/InfraOltsView.vue') },
        { path: 'infraestructura/sitios', name: 'infra-sitios', component: () => import('@/views/infraestructura/SitiosRutasView.vue') },
        { path: 'infraestructura/elementos/nuevo', name: 'infra-elemento-nuevo', component: () => import('@/views/infraestructura/ElementoFormView.vue') },
        { path: 'infraestructura/elementos/:id/editar', name: 'infra-elemento-editar', component: () => import('@/views/infraestructura/ElementoFormView.vue') },
        { path: 'inventario', alias: '/infraestructura/inventario', name: 'inventario', component: () => import('@/views/infraestructura/InventarioView.vue') },

        // Soporte y WhatsApp (Fases 12–13)
        { path: 'soporte', name: 'soporte', component: () => import('@/views/soporte/SoporteView.vue') },
        { path: 'whatsapp', name: 'whatsapp', component: () => import('@/views/whatsapp/WhatsappView.vue') },

        // MikroTik (Fase 9)
        { path: 'mikrotik', name: 'mikrotik', component: () => import('@/views/mikrotik/MikrotikDevicesView.vue') },
        { path: 'mikrotik/:deviceId', name: 'mikrotik-detalle', component: () => import('@/views/mikrotik/MikrotikDetailView.vue') },

        // OLT — lista común a las 3 marcas
        { path: 'olt', name: 'olt', component: () => import('@/views/olt/OltDevicesView.vue') },
        // Huawei
        { path: 'olt/:oltId', name: 'olt-detalle', component: () => import('@/views/olt/OltDetailView.vue') },
        { path: 'olt/:oltId/registrar', name: 'olt-registrar', component: () => import('@/views/olt/OntRegistroView.vue'), props: { brand: 'huawei' } },
        { path: 'olt/:oltId/ont/:frame/:slot/:port/:ontId', name: 'olt-ont', component: () => import('@/views/olt/AdministracionOntView.vue') },
        // V-SOL
        { path: 'vsol-olt/:oltId', name: 'vsol-detalle', component: () => import('@/views/vsol/VsolOltDetailView.vue') },
        { path: 'vsol-olt/:oltId/registrar', name: 'vsol-registrar', component: () => import('@/views/olt/OntRegistroView.vue'), props: { brand: 'vsol' } },
        { path: 'vsol-olt/:oltId/onu/:port/:onuId', name: 'vsol-onu', component: () => import('@/views/vsol/VsolAdministracionOnuView.vue') },
        // ZTE
        { path: 'zte-olt/:oltId', name: 'zte-detalle', component: () => import('@/views/zte/ZteOltDetailView.vue') },
        { path: 'zte-olt/:oltId/registrar', name: 'zte-registrar', component: () => import('@/views/olt/OntRegistroView.vue'), props: { brand: 'zte' } },
        { path: 'zte-olt/:oltId/onu/:frame/:slot/:port/:onuId', name: 'zte-onu', component: () => import('@/views/zte/ZteAdministracionOnuView.vue') },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (!auth.ready) await auth.init()
  if (!to.meta.public && !auth.isLoggedIn) return { name: 'login' }
  // Contraseña correcta pero falta el código de la app: solo se puede estar en el login (paso de código)
  if (!to.meta.public && auth.requiereMfa) return { name: 'login' }
  if (to.name === 'login' && auth.isLoggedIn && !auth.requiereMfa) return { name: 'dashboard' }
  // Permisos por módulo: la ruta se asocia al módulo por su primer segmento (el backend vuelve a validar siempre)
  if (!to.meta.public && auth.isLoggedIn) {
    const permisos = usePermisosStore()
    if (!permisos.cargado) await permisos.cargar()
    const base = '/' + (to.path.split('/')[1] ?? '')
    const mod = MODULE_GROUPS.flatMap((g) => g.modules).find((m) => m.to === base)
    if (mod && !permisos.puedeVerRuta(mod.modulo)) return { name: 'dashboard' }
  }
})
