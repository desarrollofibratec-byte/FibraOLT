-- Fase 1: multi-tenant base. Un tenant por defecto + perfiles ligados a auth.users.
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  slug text unique not null,
  created_at timestamptz not null default now()
);

insert into public.tenants (id, nombre, slug)
values ('00000000-0000-0000-0000-000000000001', 'FibraOLT', 'fibraolt')
on conflict (id) do nothing;

create table if not exists public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  nombre text,
  email text,
  rol text not null default 'admin' check (rol in ('admin','tecnico','cobranza','soporte')),
  created_at timestamptz not null default now()
);
create index if not exists perfiles_tenant_idx on public.perfiles(tenant_id);

-- Tenant del usuario autenticado (usado por las policies RLS)
create or replace function public.current_tenant_id()
returns uuid language sql stable security definer set search_path = public as $$
  select tenant_id from public.perfiles where id = auth.uid()
$$;

-- Al crear un usuario en Supabase Auth se crea su perfil en el tenant por defecto
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, email, nombre)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email,'@',1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Perfiles para usuarios que ya existían antes de esta migración
insert into public.perfiles (id, email, nombre)
select id, email, split_part(email,'@',1) from auth.users
on conflict (id) do nothing;

alter table public.tenants enable row level security;
alter table public.perfiles enable row level security;

drop policy if exists tenants_select on public.tenants;
create policy tenants_select on public.tenants for select to authenticated
  using (id = public.current_tenant_id());

drop policy if exists perfiles_select on public.perfiles;
create policy perfiles_select on public.perfiles for select to authenticated
  using (tenant_id = public.current_tenant_id());
