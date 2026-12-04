-- Backups de configuración de MikroTik (/export por SSH: la API binaria de RouterOS no puede ejecutar /export)
alter table public.mikrotik_devices add column if not exists ssh_port integer not null default 22 check (ssh_port between 1 and 65535);
create table if not exists public.mikrotik_backups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  mikrotik_device_id uuid not null references public.mikrotik_devices(id) on delete cascade,
  contenido text not null,
  tamano_kb numeric not null,
  creado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists mikrotik_backups_dev_idx on public.mikrotik_backups(mikrotik_device_id, created_at desc);
alter table public.mikrotik_backups enable row level security;
drop policy if exists mikrotik_backups_tenant on public.mikrotik_backups;
create policy mikrotik_backups_tenant on public.mikrotik_backups for all to authenticated
  using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
grant all on public.mikrotik_backups to service_role;
revoke all on public.mikrotik_backups from authenticated, anon;
