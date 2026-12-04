-- Tablas mínimas que consume el Dashboard (Fase 19). Las fases 2-5 las extienden.
create table if not exists public.clientes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  cedula text,
  telefono text,
  email text,
  direccion text,
  estado text not null default 'activo' check (estado in ('activo','suspendido','cortado')),
  created_at timestamptz not null default now()
);
create index if not exists clientes_tenant_estado_idx on public.clientes(tenant_id, estado);
create index if not exists clientes_tenant_created_idx on public.clientes(tenant_id, created_at desc);

create table if not exists public.olt_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  host text not null,
  brand text not null default 'huawei' check (brand in ('huawei','vsol','zte')),
  username text,
  password text,
  extra_params jsonb not null default '{}',
  last_test_ok boolean,           -- true = ok, false = caída, null = sin probar
  last_test_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists olt_devices_tenant_idx on public.olt_devices(tenant_id);

create table if not exists public.olt_ont_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid references public.olt_devices(id) on delete cascade,
  serial text not null,
  frame int, slot int, port int, ont_id int,
  run_state text,                 -- online | offline
  rx_power_dbm numeric(6,2),
  updated_at timestamptz not null default now()
);
create index if not exists olt_ont_inv_tenant_state_idx on public.olt_ont_inventory(tenant_id, run_state);

create table if not exists public.contratos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  numero text,
  estado text not null default 'activo' check (estado in ('activo','suspendido','cancelado')),
  olt_ont_id uuid references public.olt_ont_inventory(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists contratos_tenant_estado_idx on public.contratos(tenant_id, estado);

do $$
declare t text;
begin
  foreach t in array array['clientes','olt_devices','olt_ont_inventory','contratos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_tenant', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())',
      t||'_tenant', t);
  end loop;
end $$;
