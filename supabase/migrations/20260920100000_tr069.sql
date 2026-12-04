-- Fase 8: TR-069 / GenieACS. Es una CACHÉ: la fuente de verdad de los parámetros CWMP vive en GenieACS.

create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

create table if not exists public.tr069_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  genieacs_id text not null unique,            -- "OUI-ProductClass-SerialNumber"
  cpe_oui text,
  cpe_product_class text,
  cpe_serial text not null,
  contrato_id uuid references public.contratos(id) on delete set null,
  notes text,
  updated_at timestamptz not null default now()
);
-- Un contrato solo puede tener UN dispositivo TR-069 vinculado a la vez
create unique index if not exists tr069_devices_contrato_unique on public.tr069_devices (contrato_id) where contrato_id is not null;
create index if not exists tr069_devices_tenant_serial_idx on public.tr069_devices (tenant_id, cpe_serial);
drop trigger if exists tr069_devices_updated_at on public.tr069_devices;
create trigger tr069_devices_updated_at before update on public.tr069_devices for each row execute function public.set_updated_at();

create table if not exists public.tr069_performance_metrics (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  tr069_device_id uuid not null references public.tr069_devices(id) on delete cascade,
  rx_power numeric,
  tx_power numeric,
  uptime integer,
  connection_status text,
  bytes_received bigint,                        -- contadores acumulados WAN: NUNCA se guarda una tasa
  bytes_sent bigint,
  collected_at timestamptz not null default now()
);
create index if not exists tr069_metrics_device_idx on public.tr069_performance_metrics (tr069_device_id, collected_at desc);
create index if not exists tr069_metrics_collected_idx on public.tr069_performance_metrics (collected_at);

alter table public.tr069_devices enable row level security;
alter table public.tr069_performance_metrics enable row level security;
drop policy if exists tr069_devices_tenant on public.tr069_devices;
create policy tr069_devices_tenant on public.tr069_devices for all to authenticated
  using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
drop policy if exists tr069_metrics_tenant on public.tr069_performance_metrics;
create policy tr069_metrics_tenant on public.tr069_performance_metrics for all to authenticated
  using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
grant all on public.tr069_devices, public.tr069_performance_metrics to service_role;
revoke all on public.tr069_devices, public.tr069_performance_metrics from anon;
