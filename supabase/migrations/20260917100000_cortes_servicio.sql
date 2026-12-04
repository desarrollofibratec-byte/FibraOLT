-- Cortes y reconexiones de servicio + historial por contrato
alter table public.contratos
  add column if not exists ip_servicio text,
  add column if not exists mikrotik_device_id uuid references public.mikrotik_devices(id) on delete set null,
  add column if not exists corte_at timestamptz,
  add column if not exists corte_motivo text,
  add column if not exists corte_metodo text;

create table if not exists public.contrato_eventos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  contrato_id uuid not null references public.contratos(id) on delete cascade,
  cliente_id uuid references public.clientes(id) on delete set null,
  tipo text not null check (tipo in ('vinculo','desvinculo','corte','reconexion','corte_fallido','reconexion_fallida','servicio')),
  detalle text,
  motivo text,
  metodo text,
  usuario_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists contrato_eventos_idx on public.contrato_eventos(contrato_id, created_at desc);
create index if not exists contrato_eventos_tenant_idx on public.contrato_eventos(tenant_id, created_at desc);

alter table public.contrato_eventos enable row level security;
drop policy if exists contrato_eventos_tenant on public.contrato_eventos;
create policy contrato_eventos_tenant on public.contrato_eventos for all to authenticated
  using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
grant all on public.contrato_eventos to service_role;
revoke all on public.contrato_eventos from anon;
