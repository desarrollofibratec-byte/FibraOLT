-- Infraestructura integral (estilo Tomodat): sitios → OLT → puertos PON → splitters (cascada) → NAP → clientes, y rutas de fibra.
-- Reutiliza infra_elementos (splitters, NAP, mangas…) y contratos (cliente). Integridad en la base, no solo en el código.

-- ===== Sitios / PoPs / Centrales =====
create table if not exists public.infra_sitios (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  tipo text not null default 'pop' check (tipo in ('central','pop','nodo','cabina')),
  zona_id uuid references public.zonas(id) on delete set null,
  direccion text,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  notas text,
  created_at timestamptz not null default now(),
  unique (tenant_id, nombre)
);
alter table public.olt_devices
  add column if not exists sitio_id uuid references public.infra_sitios(id) on delete set null,
  add column if not exists rack text;

-- ===== Puertos PON (registro por OLT; estado lo alimenta la sincronización en vivo) =====
create table if not exists public.olt_puertos_pon (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  frame integer not null default 0, slot integer not null default 0, port integer not null,
  capacidad integer not null default 128 check (capacidad between 1 and 1024),   -- ONUs máximas que se permiten en el puerto
  admin_state text, oper_state text, modulo text,
  tx_power_dbm numeric, temperatura_c numeric,
  vlan integer, perfil text, notas text,
  observado_at timestamptz,
  unique (olt_id, frame, slot, port)
);

-- ===== infra_elementos: jerarquía, capacidad y relación con OLT/PON =====
alter table public.infra_elementos
  add column if not exists sitio_id uuid references public.infra_sitios(id) on delete set null,
  add column if not exists parent_id uuid references public.infra_elementos(id) on delete restrict,
  add column if not exists olt_id uuid references public.olt_devices(id) on delete set null,
  add column if not exists pon_frame integer, add column if not exists pon_slot integer, add column if not exists pon_port integer,
  add column if not exists capacidad_puertos integer check (capacidad_puertos between 1 and 512),
  add column if not exists created_at timestamptz not null default now();
alter table public.infra_elementos drop constraint if exists infra_elementos_no_self_parent;
alter table public.infra_elementos add constraint infra_elementos_no_self_parent check (parent_id is null or parent_id <> id);
create index if not exists infra_elementos_parent_idx on public.infra_elementos(parent_id) where parent_id is not null;
create index if not exists infra_elementos_pon_idx on public.infra_elementos(olt_id, pon_frame, pon_slot, pon_port) where olt_id is not null;

-- ===== Rutas / troncal de fibra (aristas con llaves foráneas reales) =====
create table if not exists public.infra_rutas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  tipo text not null default 'troncal' check (tipo in ('troncal','distribucion','acometida')),
  hilos integer check (hilos between 1 and 1152),
  longitud_m numeric check (longitud_m >= 0),
  desde_sitio_id uuid references public.infra_sitios(id) on delete cascade,
  desde_olt_id uuid references public.olt_devices(id) on delete cascade,
  desde_elemento_id uuid references public.infra_elementos(id) on delete cascade,
  hasta_sitio_id uuid references public.infra_sitios(id) on delete cascade,
  hasta_elemento_id uuid references public.infra_elementos(id) on delete cascade,
  puntos jsonb not null default '[]'::jsonb,        -- trazado intermedio [[lat,lng],…]
  notas text,
  created_at timestamptz not null default now(),
  constraint infra_rutas_un_origen check (num_nonnulls(desde_sitio_id, desde_olt_id, desde_elemento_id) = 1),
  constraint infra_rutas_un_destino check (num_nonnulls(hasta_sitio_id, hasta_elemento_id) = 1)
);

-- ===== Cliente → caja/splitter y puerto que ocupa =====
alter table public.contratos
  add column if not exists nap_id uuid references public.infra_elementos(id) on delete restrict,
  add column if not exists nap_puerto integer check (nap_puerto >= 1);
alter table public.contratos drop constraint if exists contratos_nap_completo;
alter table public.contratos add constraint contratos_nap_completo check ((nap_id is null) = (nap_puerto is null));
create unique index if not exists contratos_nap_puerto_uq on public.contratos(nap_id, nap_puerto) where nap_id is not null;

-- ===== Triggers de integridad =====
-- Un nodo reparte su capacidad entre clientes directos y elementos hijos.
create or replace function public.infra_ocupacion(p_id uuid, p_excluir_contrato uuid default null, p_excluir_hijo uuid default null) returns integer
language sql stable as $$
  select (select count(*) from public.contratos c where c.nap_id = p_id and (p_excluir_contrato is null or c.id <> p_excluir_contrato))::int
       + (select count(*) from public.infra_elementos h where h.parent_id = p_id and (p_excluir_hijo is null or h.id <> p_excluir_hijo))::int
$$;

create or replace function public.trg_contratos_nap() returns trigger language plpgsql as $$
declare cap integer; el record;
begin
  if new.nap_id is null then return new; end if;
  select id, tenant_id, capacidad_puertos, nombre into el from public.infra_elementos where id = new.nap_id;
  if not found or el.tenant_id <> new.tenant_id then raise exception 'La caja o splitter indicado no existe' using errcode = 'P0001'; end if;
  cap := el.capacidad_puertos;
  if cap is null then raise exception '«%» no tiene capacidad definida: indica cuántos puertos tiene antes de asignarle clientes', el.nombre using errcode = 'P0001'; end if;
  if new.nap_puerto > cap then raise exception 'El puerto % no existe en «%» (tiene % puertos)', new.nap_puerto, el.nombre, cap using errcode = 'P0001'; end if;
  if public.infra_ocupacion(new.nap_id, new.id) >= cap then raise exception '«%» está llena (% de % puertos ocupados)', el.nombre, public.infra_ocupacion(new.nap_id, new.id), cap using errcode = 'P0001'; end if;
  return new;
end $$;
drop trigger if exists contratos_nap on public.contratos;
create trigger contratos_nap before insert or update of nap_id, nap_puerto on public.contratos for each row execute function public.trg_contratos_nap();

create or replace function public.trg_infra_jerarquia() returns trigger language plpgsql as $$
declare p record; cursor_id uuid; saltos integer := 0;
begin
  if new.parent_id is null then return new; end if;
  select id, tenant_id, tipo, nombre, capacidad_puertos into p from public.infra_elementos where id = new.parent_id;
  if not found or p.tenant_id <> new.tenant_id then raise exception 'El elemento superior no existe' using errcode = 'P0001'; end if;
  if p.tipo not in ('splitter','manga','armario','caja_nap') then raise exception 'Un elemento de tipo «%» no puede tener elementos colgando', p.tipo using errcode = 'P0001'; end if;
  -- sin ciclos: subir por la cadena de padres no debe volver a este elemento
  cursor_id := new.parent_id;
  while cursor_id is not null loop
    if cursor_id = new.id then raise exception 'Esa relación crearía un ciclo en la red' using errcode = 'P0001'; end if;
    saltos := saltos + 1; if saltos > 50 then raise exception 'Cascada demasiado profunda' using errcode = 'P0001'; end if;
    select parent_id into cursor_id from public.infra_elementos where id = cursor_id;
  end loop;
  if p.capacidad_puertos is not null and public.infra_ocupacion(new.parent_id, null, new.id) >= p.capacidad_puertos then
    raise exception '«%» no tiene puertos libres (% de %)', p.nombre, public.infra_ocupacion(new.parent_id, null, new.id), p.capacidad_puertos using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists infra_jerarquia on public.infra_elementos;
create trigger infra_jerarquia before insert or update of parent_id on public.infra_elementos for each row execute function public.trg_infra_jerarquia();

-- No se puede reducir la capacidad por debajo de lo ya ocupado
create or replace function public.trg_infra_capacidad() returns trigger language plpgsql as $$
begin
  if new.capacidad_puertos is not null and new.capacidad_puertos < public.infra_ocupacion(new.id) then
    raise exception '«%» ya tiene % puertos ocupados: no se puede bajar la capacidad a %', new.nombre, public.infra_ocupacion(new.id), new.capacidad_puertos using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists infra_capacidad on public.infra_elementos;
create trigger infra_capacidad before update of capacidad_puertos on public.infra_elementos for each row execute function public.trg_infra_capacidad();

-- ===== RLS =====
do $$ declare t text; begin
  foreach t in array array['infra_sitios','olt_puertos_pon','infra_rutas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_tenant', t);
    execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', t || '_tenant', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
