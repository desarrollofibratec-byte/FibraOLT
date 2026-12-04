-- Fase 16: permisos por módulo y usuario (ninguno / lectura / escritura). El rol admin siempre pasa.
create table if not exists public.permisos_usuario (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  usuario_id uuid not null references public.perfiles(id) on delete cascade,
  modulo text not null,
  nivel text not null default 'ninguno' check (nivel in ('ninguno','lectura','escritura')),
  unique (tenant_id, usuario_id, modulo)
);
create index if not exists permisos_usuario_idx on public.permisos_usuario(tenant_id, usuario_id);
alter table public.permisos_usuario enable row level security;
drop policy if exists permisos_usuario_propios on public.permisos_usuario;
create policy permisos_usuario_propios on public.permisos_usuario for select to authenticated using (usuario_id = auth.uid());
grant all on public.permisos_usuario to service_role;
revoke all on public.permisos_usuario from anon;

-- Backfill: al activar el gateo en un sistema en uso, todos los usuarios existentes conservan acceso total (si no, quedan bloqueados)
insert into public.permisos_usuario (tenant_id, usuario_id, modulo, nivel)
select p.tenant_id, p.id, m.modulo, 'escritura'
from public.perfiles p
cross join (values ('clientes'),('infraestructura'),('facturacion'),('contabilidad'),('compras'),('ventas'),('soporte'),('streaming'),('whatsapp'),('olt'),('tr069'),('mikrotik')) as m(modulo)
on conflict (tenant_id, usuario_id, modulo) do nothing;

-- Cada tenant necesita al menos un admin o el módulo de Usuarios queda inalcanzable: se promueve al primer usuario
update public.perfiles set rol = 'admin'
where id in (
  select distinct on (tenant_id) id from public.perfiles p
  where not exists (select 1 from public.perfiles a where a.tenant_id = p.tenant_id and a.rol = 'admin')
  order by tenant_id, created_at
);
