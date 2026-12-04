-- Monitoreo de disponibilidad de OLT y MikroTik + historial de alertas
alter table public.olt_devices
  add column if not exists monitor_ok boolean,
  add column if not exists monitor_at timestamptz,
  add column if not exists monitor_fallos integer not null default 0,
  add column if not exists monitor_desde timestamptz,
  add column if not exists monitor_error text;
alter table public.mikrotik_devices
  add column if not exists monitor_ok boolean,
  add column if not exists monitor_at timestamptz,
  add column if not exists monitor_fallos integer not null default 0,
  add column if not exists monitor_desde timestamptz,
  add column if not exists monitor_error text;

create table if not exists public.alertas_red (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  tipo text not null check (tipo in ('olt','mikrotik')),
  equipo_id uuid not null,            -- sin FK: el historial sobrevive si se borra el equipo
  nombre text not null,
  host text,
  evento text not null check (evento in ('caida','recuperado')),
  detalle text,
  created_at timestamptz not null default now()
);
create index if not exists alertas_red_tenant_idx on public.alertas_red(tenant_id, created_at desc);

alter table public.alertas_red enable row level security;
drop policy if exists alertas_red_tenant on public.alertas_red;
create policy alertas_red_tenant on public.alertas_red for all to authenticated
  using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
grant all on public.alertas_red to service_role;
revoke all on public.alertas_red from authenticated, anon;
