import type { Component } from 'vue'
import {
  HomeIcon, UsersIcon, ServerStackIcon, SignalIcon, GlobeAltIcon, MapIcon, CubeIcon,
  LifebuoyIcon, ChatBubbleLeftRightIcon, TvIcon, DocumentTextIcon, CalculatorIcon,
  BanknotesIcon, RocketLaunchIcon, ShoppingBagIcon, ShoppingCartIcon, ShieldCheckIcon,
} from '@heroicons/vue/24/outline'

export interface AppModule {
  label: string
  icon: Component
  to: string
  /** true = implementado y navegable. false = bloqueado ("Próximamente"). */
  active: boolean
  /** Módulo de permisos que lo gobierna ('admin' = solo administradores). Sin valor = visible para todos. */
  modulo?: string
}

export interface ModuleGroup {
  title: string
  modules: AppModule[]
}

// Para activar un módulo cuando se construya su fase: cambiar `active` a true.
export const MODULE_GROUPS: ModuleGroup[] = [
  {
    title: 'General',
    modules: [
      { label: 'Dashboard', icon: HomeIcon, to: '/', active: true },
      { label: 'Clientes y contratos', icon: UsersIcon, to: '/clientes', active: true, modulo: 'clientes' },
      { label: 'Alta de servicio', icon: RocketLaunchIcon, to: '/alta-servicio', active: true, modulo: 'clientes' },
    ],
  },
  {
    title: 'Red',
    modules: [
      { label: 'OLT', icon: ServerStackIcon, to: '/olt', active: true, modulo: 'olt' },
      { label: 'MikroTik', icon: SignalIcon, to: '/mikrotik', active: true, modulo: 'mikrotik' },
      { label: 'TR-069 / GenieACS', icon: GlobeAltIcon, to: '/tr069', active: true, modulo: 'tr069' },
      { label: 'Infraestructura', icon: MapIcon, to: '/infraestructura', active: true, modulo: 'infraestructura' },
    ],
  },
  {
    title: 'Operación',
    modules: [
      { label: 'Inventario', icon: CubeIcon, to: '/inventario', active: true, modulo: 'infraestructura' },
      { label: 'Soporte', icon: LifebuoyIcon, to: '/soporte', active: true, modulo: 'soporte' },
      { label: 'WhatsApp', icon: ChatBubbleLeftRightIcon, to: '/whatsapp', active: true, modulo: 'whatsapp' },
      { label: 'Streaming', icon: TvIcon, to: '/streaming', active: true, modulo: 'streaming' },
    ],
  },
  {
    title: 'Finanzas',
    modules: [
      { label: 'Facturación (CFDI)', icon: DocumentTextIcon, to: '/facturacion', active: true, modulo: 'facturacion' },
      { label: 'Contabilidad', icon: CalculatorIcon, to: '/contabilidad', active: true, modulo: 'contabilidad' },
      { label: 'Cobros y caja', icon: BanknotesIcon, to: '/cobros', active: false },
      { label: 'Compras', icon: ShoppingBagIcon, to: '/compras', active: true, modulo: 'compras' },
      { label: 'Ventas', icon: ShoppingCartIcon, to: '/ventas', active: true, modulo: 'ventas' },
    ],
  },
  {
    title: 'Administración',
    modules: [
      { label: 'Usuarios y privilegios', icon: ShieldCheckIcon, to: '/usuarios', active: true, modulo: 'admin' },
    ],
  },
]
