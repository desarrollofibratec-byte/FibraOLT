-- Preapertura del módulo de facturación (México, CFDI 4.0). Aún sin timbrado con PAC.

-- Datos fiscales del receptor, en el cliente
alter table public.clientes
  add column if not exists requiere_factura boolean not null default false,
  add column if not exists razon_social text,          -- tal como aparece en la constancia de situación fiscal
  add column if not exists regimen_fiscal text,        -- clave SAT, ej. 601, 612, 626
  add column if not exists uso_cfdi text,              -- clave SAT, ej. G03
  add column if not exists cp_fiscal text,
  add column if not exists email_facturacion text;

-- Datos del emisor (uno por tenant)
create table if not exists public.facturacion_config (
  tenant_id uuid primary key references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  rfc_emisor text,
  razon_social text,
  regimen_fiscal text,
  cp_expedicion text,
  serie text not null default 'A',
  siguiente_folio integer not null default 1 check (siguiente_folio > 0),
  pac text,                                            -- proveedor de timbrado (pendiente de integrar)
  ambiente text not null default 'pruebas' check (ambiente in ('pruebas', 'produccion')),
  updated_at timestamptz not null default now()
);

-- Facturas / CFDI
create table if not exists public.facturas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  cliente_id uuid references public.clientes(id) on delete set null,
  contrato_id uuid references public.contratos(id) on delete set null,
  serie text,
  folio integer,
  periodo text,                                        -- ej. 2026-12
  concepto text,
  subtotal numeric(12,2) not null default 0,
  iva numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  moneda text not null default 'MXN',
  metodo_pago text not null default 'PUE' check (metodo_pago in ('PUE', 'PPD')),
  forma_pago text,                                     -- clave SAT: 01 efectivo, 03 transferencia, 04 tarjeta crédito, 28 tarjeta débito, 99 por definir
  estado text not null default 'borrador' check (estado in ('borrador', 'timbrada', 'cancelada')),
  uuid_cfdi text,                                      -- folio fiscal, solo cuando está timbrada
  xml_url text,
  pdf_url text,
  created_at timestamptz not null default now()
);
create index if not exists facturas_tenant_estado_idx on public.facturas(tenant_id, estado, created_at desc);
create index if not exists facturas_cliente_idx on public.facturas(cliente_id);
create unique index if not exists facturas_tenant_serie_folio_idx on public.facturas(tenant_id, serie, folio) where folio is not null;

alter table public.facturacion_config enable row level security;
alter table public.facturas enable row level security;
drop policy if exists facturacion_config_tenant on public.facturacion_config;
create policy facturacion_config_tenant on public.facturacion_config for all to authenticated
  using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
drop policy if exists facturas_tenant on public.facturas;
create policy facturas_tenant on public.facturas for all to authenticated
  using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
grant all on public.facturacion_config, public.facturas to service_role;
revoke all on public.facturacion_config, public.facturas from anon;
