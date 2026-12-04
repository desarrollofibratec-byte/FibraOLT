-- Fases 3-6: Clientes/Contratos + OLT Huawei / V-SOL / ZTE

-- ============ CATALOGOS BASE ============
create table if not exists public.zonas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  descripcion text
);

create table if not exists public.ont_models (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  fabricante text,
  puertos_eth integer not null default 1,
  wifi boolean not null default false,
  catv boolean not null default false,
  unique (tenant_id, nombre)
);

-- ============ OLT DEVICES (compartida por huawei/vsol/zte) ============
alter table public.olt_devices drop constraint if exists olt_devices_brand_check;
alter table public.olt_devices add constraint olt_devices_brand_check check (brand in ('huawei','vsol','zte'));
alter table public.olt_devices
  add column if not exists ssh_port integer not null default 22,
  add column if not exists zona text,
  add column if not exists cpu_percent integer,
  add column if not exists memoria_percent integer,
  add column if not exists temperatura_c numeric,
  add column if not exists uptime_texto text,
  add column if not exists firmware_version text,
  add column if not exists snmp_community text not null default 'public',
  add column if not exists snmp_version text not null default '2c';
alter table public.olt_devices drop constraint if exists olt_devices_snmp_version_check;
alter table public.olt_devices add constraint olt_devices_snmp_version_check check (snmp_version in ('1','2c'));

-- ============ CLIENTES (esquema real en español) ============
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='clientes' and column_name='nombre') then
    alter table public.clientes rename column nombre to nombre_completo;
  end if;
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name='clientes' and column_name='cedula') then
    alter table public.clientes rename column cedula to cedula_ruc;
  end if;
end $$;
alter table public.clientes
  add column if not exists zona_id uuid references public.zonas(id) on delete set null,
  add column if not exists lat numeric,
  add column if not exists lng numeric;
alter table public.clientes drop constraint if exists clientes_estado_check;
-- 'cortado' se conserva porque el Dashboard (17) lo cuenta; 'retirado' viene de 03.
alter table public.clientes add constraint clientes_estado_check check (estado in ('activo','suspendido','cortado','retirado'));

-- ============ HUAWEI: catalogos y ONTs ============
-- contratos.olt_ont_id pasa de uuid (FK) a integer: ahora guarda la posicion fisica (03 §3.4)
alter table public.contratos drop column if exists olt_ont_id;
drop table if exists public.olt_ont_inventory cascade;

create table public.olt_ont_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  frame integer not null,
  slot integer not null,
  port integer not null,
  ont_id integer not null,
  serial text,
  descripcion text,
  run_state text,
  tipo text,
  distancia_m numeric,
  rx_power_dbm numeric,
  tx_power_dbm numeric,
  olt_rx_power_dbm numeric,   -- potencia vista desde la propia OLT (distinta de rx_power_dbm)
  ultima_conexion text,
  actualizado_at timestamptz not null default now(),
  unique (olt_id, frame, slot, port, ont_id)
);
create index olt_ont_inv_tenant_state_idx on public.olt_ont_inventory(tenant_id, run_state);

create table if not exists public.olt_vlans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  vlan_id integer not null check (vlan_id between 1 and 4094),
  tipo text not null default 'smart' check (tipo in ('smart','standard','mux')),
  nombre text,
  unique (olt_id, vlan_id)
);

create table if not exists public.olt_speed_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  profile_id integer not null,   -- mismo ID para dba-profile y ont-lineprofile (07 §1.1)
  nombre text not null,
  upstream_kbps integer not null,
  downstream_kbps integer not null,
  prioridad integer not null default 0 check (prioridad between 0 and 7),
  traffic_table_index integer,   -- indice inbound del service-port (07 §4.1)
  unique (olt_id, profile_id)
);

create table if not exists public.olt_line_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  profile_id integer not null,
  nombre text not null,
  dba_profile_id integer,
  acs_url text,
  acs_username text,
  acs_password text,
  periodic_inform boolean not null default true,
  inform_interval integer not null default 300,
  unique (olt_id, profile_id)
);

create table if not exists public.olt_backups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  contenido text not null,
  tamano_kb numeric not null,
  creado_por uuid,
  created_at timestamptz not null default now()
);

-- ============ PLANES y CONTRATOS ============
create table if not exists public.planes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  velocidad_bajada_mbps integer not null,
  velocidad_subida_mbps integer not null,
  precio_mensual numeric(10,2) not null,
  activo boolean not null default true,
  olt_speed_profile_id uuid references public.olt_speed_profiles(id) on delete set null
);

alter table public.contratos drop constraint if exists contratos_estado_check;
update public.contratos set estado='finalizado' where estado='cancelado';
alter table public.contratos add constraint contratos_estado_check check (estado in ('activo','suspendido','finalizado'));
alter table public.contratos
  add column if not exists plan_id uuid references public.planes(id) on delete set null,
  add column if not exists fecha_inicio date not null default current_date,
  add column if not exists olt_device_id uuid references public.olt_devices(id) on delete set null,
  add column if not exists olt_frame integer,
  add column if not exists olt_slot integer,
  add column if not exists olt_port integer,
  add column if not exists olt_ont_id integer;
alter table public.contratos alter column numero set not null;
alter table public.contratos drop constraint if exists contratos_tenant_numero_key;
alter table public.contratos add constraint contratos_tenant_numero_key unique (tenant_id, numero);

-- ============ V-SOL ============
create table if not exists public.vsol_dba_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  profile_id integer not null, nombre text not null,
  tipo integer not null default 4, maximo_kbps integer not null,
  unique (olt_id, profile_id)
);
create table if not exists public.vsol_onu_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  profile_id integer not null, nombre text not null, puertos_eth integer not null default 1,
  unique (olt_id, profile_id)
);
create table if not exists public.vsol_srv_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  profile_id integer not null, nombre text not null, vlan_id integer not null, prioridad integer not null default 0,
  unique (olt_id, profile_id)
);
create table if not exists public.vsol_line_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  profile_id integer not null, nombre text not null,
  dba_profile_id uuid references public.vsol_dba_profiles(id) on delete set null,
  vlan_id integer not null,
  unique (olt_id, profile_id)
);
create table if not exists public.vsol_vlans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  vlan_id integer not null check (vlan_id between 1 and 4094), nombre text not null,
  unique (olt_id, vlan_id)
);
create table if not exists public.vsol_ont_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  port integer not null, onu_id integer not null, serial text not null, descripcion text,
  onu_profile_id uuid references public.vsol_onu_profiles(id) on delete set null,
  dba_profile_id uuid references public.vsol_dba_profiles(id) on delete set null,
  vlan_id integer,
  modelo_id uuid references public.ont_models(id) on delete set null,
  run_state text, rx_power_dbm numeric, tx_power_dbm numeric,
  actualizado_at timestamptz not null default now(),
  unique (olt_id, port, onu_id)
);
create table if not exists public.vsol_ont_bandwidth_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  port integer not null, onu_id integer not null,
  bytes_in bigint not null, bytes_out bigint not null,
  collected_at timestamptz not null default now()
);
create index if not exists vsol_bw_idx on public.vsol_ont_bandwidth_history(olt_id, port, onu_id, collected_at desc);

-- ============ ZTE ============
create table if not exists public.zte_ont_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  frame integer not null, slot integer not null, port integer not null, onu_id integer not null,
  serial text not null, modelo text,
  modelo_id uuid references public.ont_models(id) on delete set null,
  tcont_profile text, vlan_usuario integer, vlan_nucleo integer,
  eth_port integer not null default 1,
  nombre text, descripcion text, service_name text,
  run_state text, rx_power_dbm numeric, tx_power_dbm numeric,
  actualizado_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (olt_id, frame, slot, port, onu_id)
);
create table if not exists public.zte_vlans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  vlan_id integer not null check (vlan_id between 1 and 4094),
  unique (olt_id, vlan_id)
);
create table if not exists public.zte_tcont_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  nombre text not null, assured_kbps integer not null, maximum_kbps integer not null,
  unique (olt_id, nombre)
);
create table if not exists public.zte_onu_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  nombre text not null, pon_type text not null default 'gpon',
  max_tcont integer not null default 8, max_gemport integer not null default 32,
  max_switch_perslot integer not null default 8, max_flow_perswitch integer not null default 8,
  max_iphost integer not null default 5, puertos_eth integer not null default 1, puertos_wifi integer not null default 0,
  unique (olt_id, nombre)
);

-- ============ RLS + GRANTS ============
do $$
declare t text;
begin
  foreach t in array array[
    'zonas','planes','ont_models','olt_ont_inventory','olt_vlans','olt_speed_profiles','olt_line_profiles','olt_backups',
    'vsol_dba_profiles','vsol_onu_profiles','vsol_srv_profiles','vsol_line_profiles','vsol_vlans','vsol_ont_inventory','vsol_ont_bandwidth_history',
    'zte_ont_inventory','zte_vlans','zte_tcont_profiles','zte_onu_types'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_tenant', t);
    execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', t||'_tenant', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant select, insert, update, delete on public.zonas, public.planes to authenticated;

-- Las credenciales de las OLT NUNCA son legibles desde el navegador: solo el backend (service_role)
revoke all on public.olt_devices from authenticated, anon;
revoke all on public.olt_line_profiles, public.olt_backups from authenticated, anon;
revoke all on public.olt_ont_inventory, public.olt_vlans, public.olt_speed_profiles from authenticated, anon;
revoke all on public.vsol_dba_profiles, public.vsol_onu_profiles, public.vsol_srv_profiles, public.vsol_line_profiles,
  public.vsol_vlans, public.vsol_ont_inventory, public.vsol_ont_bandwidth_history from authenticated, anon;
revoke all on public.zte_ont_inventory, public.zte_vlans, public.zte_tcont_profiles, public.zte_onu_types from authenticated, anon;
revoke all on public.ont_models from authenticated, anon;
