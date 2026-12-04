-- Fases 10–13: Infraestructura (mapa), Inventario, Soporte y WhatsApp. Todo con tenant_id y RLS por tenant.
-- Atajo para repetir la política estándar en cada tabla
create or replace function pg_temp.rls_tenant(tabla text) returns void language plpgsql as $f$
begin
  execute format('alter table public.%I enable row level security', tabla);
  execute format('drop policy if exists %I on public.%I', tabla || '_tenant', tabla);
  execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', tabla || '_tenant', tabla);
  execute format('grant all on public.%I to service_role', tabla);
  execute format('revoke all on public.%I from anon', tabla);
end $f$;

-- ===== 10. Infraestructura =====
alter table public.olt_devices add column if not exists lat double precision, add column if not exists lng double precision;

create table if not exists public.infra_elementos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  tipo text not null default 'caja_nap' check (tipo in ('caja_nap','splitter','manga','armario','poste','camara','otro')),
  potencia text, spliteo text,
  activo boolean not null default true,
  imagen_url text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  notas text,
  updated_at timestamptz not null default now()
);
create index if not exists infra_elementos_tenant_idx on public.infra_elementos(tenant_id, tipo);

create table if not exists public.ont_ubicaciones (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  olt_id uuid not null references public.olt_devices(id) on delete cascade,
  serial text not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  notas text,
  updated_at timestamptz not null default now(),
  unique (olt_id, serial)
);

-- ===== 11. Inventario =====
create table if not exists public.bodegas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null, activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, nombre)
);
create table if not exists public.inventario_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text not null,
  categoria text not null default 'otro' check (categoria in ('ont','router','antena','cable','conector','herramienta','otro')),
  marca text, modelo text, serial text,
  cantidad integer not null default 1 check (cantidad >= 0),
  unidad text not null default 'unidad',
  estado text not null default 'disponible' check (estado in ('disponible','asignado','instalado','dañado','baja')),
  cliente_id uuid references public.clientes(id) on delete set null,
  contrato_id uuid references public.contratos(id) on delete set null,
  zona_id uuid references public.zonas(id) on delete set null,
  bodega_id uuid references public.bodegas(id) on delete set null,
  notas text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inventario_tenant_idx on public.inventario_items(tenant_id, categoria, estado);
create index if not exists inventario_serial_idx on public.inventario_items(tenant_id, upper(serial)) where serial is not null;
create index if not exists inventario_contrato_idx on public.inventario_items(contrato_id) where contrato_id is not null;

-- ===== 12. Soporte =====
create table if not exists public.soporte_grupos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  nombre text not null, activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, nombre)
);
create table if not exists public.soporte_problemas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  titulo text not null,
  descripcion_cliente text not null,
  solucion_autogestionable text,
  requiere_visita boolean not null default true,
  orden integer not null default 0,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, titulo)
);
create table if not exists public.soporte_tickets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  cliente_id uuid references public.clientes(id) on delete set null,
  contrato_id uuid references public.contratos(id) on delete set null,
  problema_id uuid references public.soporte_problemas(id) on delete set null,
  problema_titulo text,
  canal text not null default 'whatsapp' check (canal in ('whatsapp','panel')),
  telefono text,
  estado text not null default 'pendiente' check (estado in ('pendiente','resuelto_autogestion','agendado','en_proceso','resuelto','cancelado')),
  grupo_id uuid references public.soporte_grupos(id) on delete set null,
  fecha_visita date,
  hora_visita integer check (hora_visita is null or hora_visita between 8 and 19),
  notas text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resuelto_at timestamptz
);
create index if not exists soporte_tickets_estado_idx on public.soporte_tickets(tenant_id, estado, created_at desc);
-- Un grupo no puede tener dos visitas en el mismo bloque: lo garantiza la base, no solo el código
create unique index if not exists soporte_tickets_grupo_slot_uq on public.soporte_tickets(tenant_id, grupo_id, fecha_visita, hora_visita)
  where estado = 'agendado' and grupo_id is not null;

-- ===== 13. WhatsApp =====
create table if not exists public.whatsapp_conversaciones (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  telefono text not null,
  estado text not null default 'menu',
  cliente_id uuid references public.clientes(id) on delete set null,
  datos jsonb not null default '{}'::jsonb,
  requiere_atencion boolean not null default false,
  actualizado_at timestamptz not null default now(),
  unique (tenant_id, telefono)
);
create table if not exists public.whatsapp_mensajes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  telefono text not null,
  direccion text not null check (direccion in ('entrante','saliente')),
  texto text,
  wa_message_id text,
  created_at timestamptz not null default now()
);
create unique index if not exists whatsapp_mensajes_dedup on public.whatsapp_mensajes(tenant_id, wa_message_id) where wa_message_id is not null;
create index if not exists whatsapp_mensajes_tel_idx on public.whatsapp_mensajes(tenant_id, telefono, created_at desc);

select pg_temp.rls_tenant(t) from unnest(array['infra_elementos','ont_ubicaciones','bodegas','inventario_items','soporte_grupos','soporte_problemas','soporte_tickets','whatsapp_conversaciones','whatsapp_mensajes']) t;

-- Semillas por tenant existente
insert into public.soporte_grupos (tenant_id, nombre) select t.id, 'Grupo ' || g from public.tenants t, generate_series(1,4) g on conflict do nothing;
insert into public.soporte_problemas (tenant_id, titulo, descripcion_cliente, solucion_autogestionable, requiere_visita, orden)
select t.id, p.titulo, p.descr, p.sol, p.visita, p.orden from public.tenants t, (values
  ('Router sin luces / no enciende', 'Tu router parece no tener energía.', 'Revisa que el cable de corriente esté bien conectado y que el enchufe tenga luz. Desconecta el router 30 segundos y vuelve a conectarlo.', true, 1),
  ('Sin WiFi pero con luz de internet', 'El router tiene señal de internet pero no ves la red WiFi.', 'Apaga el router, espera 30 segundos y enciéndelo. Acércate al equipo y busca de nuevo la red.', true, 2),
  ('Luz PON / LOS en rojo', 'Una luz roja en LOS o PON suele indicar un corte o poca señal en la fibra.', null, true, 3),
  ('Internet lento', 'Tu conexión va más lenta de lo normal.', 'Reinicia el router y prueba con un cable de red directo al equipo. Si sigue lento, agendamos una revisión.', true, 4),
  ('Sin servicio total', 'No tienes internet en ningún dispositivo.', null, true, 5)
) as p(titulo, descr, sol, visita, orden) on conflict do nothing;
insert into public.bodegas (tenant_id, nombre) select id, 'Bodega principal' from public.tenants on conflict do nothing;
