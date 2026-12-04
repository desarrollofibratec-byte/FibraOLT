-- Varios servidores TR-069 (GenieACS). tr069_devices.acs_id null = servidor por defecto (GENIEACS_NBI).
create table if not exists public.acs_servidores (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.current_tenant_id(),
  nombre text not null,
  nbi_url text not null,
  usuario text,
  password text,
  activo boolean not null default true,
  notas text,
  created_at timestamptz not null default now(),
  unique (tenant_id, nombre)
);
alter table public.acs_servidores enable row level security;
drop policy if exists acs_servidores_tenant on public.acs_servidores;
create policy acs_servidores_tenant on public.acs_servidores using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id());
alter table public.tr069_devices add column if not exists acs_id uuid references public.acs_servidores(id) on delete restrict;
create index if not exists tr069_devices_acs_idx on public.tr069_devices(acs_id);
