-- Fase 14: Streaming IPTV (catálogo, canales en vivo, credenciales Xtream Codes, planes).
create or replace function pg_temp.rls_tenant(tabla text) returns void language plpgsql as $f$
begin
  execute format('alter table public.%I enable row level security', tabla);
  execute format('drop policy if exists %I on public.%I', tabla || '_tenant', tabla);
  execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', tabla || '_tenant', tabla);
  execute format('grant all on public.%I to service_role', tabla);
  execute format('revoke all on public.%I from anon', tabla);
end $f$;

create table if not exists public.streaming_categorias (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  xtream_id integer generated always as identity,
  nombre text not null,
  tipo text not null check (tipo in ('vivo','pelicula','serie')),
  orden integer not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, tipo, nombre)
);

create table if not exists public.streaming_contenido (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  xtream_id integer generated always as identity,
  categoria_id uuid references public.streaming_categorias(id) on delete set null,
  tipo text not null check (tipo in ('pelicula','serie')),
  titulo text not null,
  sinopsis text,
  portada_url text,
  anio integer,
  generos text,
  puntuacion numeric(3,1),
  duracion_segundos integer,
  carpeta_hls text,
  estado_proceso text not null default 'sin_archivo' check (estado_proceso in ('sin_archivo','procesando','listo','error')),
  error_proceso text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists streaming_contenido_tenant_idx on public.streaming_contenido(tenant_id, tipo);

create table if not exists public.streaming_episodios (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  xtream_id integer generated always as identity,
  serie_id uuid not null references public.streaming_contenido(id) on delete cascade,
  temporada integer not null default 1,
  numero integer not null default 1,
  titulo text not null,
  sinopsis text,
  duracion_segundos integer,
  carpeta_hls text,
  estado_proceso text not null default 'sin_archivo' check (estado_proceso in ('sin_archivo','procesando','listo','error')),
  error_proceso text,
  created_at timestamptz not null default now(),
  unique (serie_id, temporada, numero)
);

create table if not exists public.streaming_canales (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  xtream_id integer generated always as identity,
  categoria_id uuid references public.streaming_categorias(id) on delete set null,
  nombre text not null,
  logo_url text,
  url_origen text not null,
  carpeta_hls text,
  estado text not null default 'detenido' check (estado in ('detenido','iniciando','transmitiendo')),
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists streaming_canales_tenant_idx on public.streaming_canales(tenant_id, estado);

-- Planes: qué canales/contenido ve cada uno (credencial sin plan = catálogo completo)
create table if not exists public.streaming_planes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  descripcion text,
  created_at timestamptz not null default now(),
  unique (tenant_id, nombre)
);
create table if not exists public.streaming_planes_canales (
  plan_id uuid not null references public.streaming_planes(id) on delete cascade,
  canal_id uuid not null references public.streaming_canales(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  primary key (plan_id, canal_id)
);
create table if not exists public.streaming_planes_contenido (
  plan_id uuid not null references public.streaming_planes(id) on delete cascade,
  contenido_id uuid not null references public.streaming_contenido(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  primary key (plan_id, contenido_id)
);

create table if not exists public.streaming_credenciales (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  contrato_id uuid not null references public.contratos(id) on delete cascade,
  usuario text not null,
  password text not null,
  max_conexiones integer not null default 1 check (max_conexiones between 1 and 5),
  streaming_plan_id uuid references public.streaming_planes(id) on delete set null,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (contrato_id)
);
-- El usuario Xtream es global: la app IPTV solo manda usuario/clave/URL, sin tenant
create unique index if not exists streaming_credenciales_usuario_idx on public.streaming_credenciales(lower(usuario));

select pg_temp.rls_tenant(t) from unnest(array['streaming_categorias','streaming_contenido','streaming_episodios','streaming_canales','streaming_planes','streaming_planes_canales','streaming_planes_contenido','streaming_credenciales']) t;
