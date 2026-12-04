-- Fase 9: MikroTik (API binaria de RouterOS, puerto 8728 / 8729 TLS)
create table if not exists public.mikrotik_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  host text not null,
  port integer not null default 8728 check (port between 1 and 65535),
  username text not null,
  password text not null,
  use_tls boolean not null default false,
  lat numeric,
  lng numeric,
  last_test_ok boolean,
  last_test_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mikrotik_devices_tenant_idx on public.mikrotik_devices(tenant_id);

-- Trazabilidad de IPs bloqueadas (el router solo conoce el estado actual)
create table if not exists public.bloqueos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  mikrotik_device_id uuid not null references public.mikrotik_devices(id) on delete cascade,
  ip text not null,
  comentario text,
  cliente_id uuid references public.clientes(id) on delete set null,
  bloqueado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  desbloqueado_at timestamptz
);
create index if not exists bloqueos_device_idx on public.bloqueos(mikrotik_device_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['mikrotik_devices','bloqueos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_tenant', t);
    execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', t||'_tenant', t);
    execute format('grant all on public.%I to service_role', t);
    -- Todo acceso pasa por el backend (service_role): el navegador no lee estas tablas directamente
    execute format('revoke all on public.%I from authenticated, anon', t);
  end loop;
end $$;
