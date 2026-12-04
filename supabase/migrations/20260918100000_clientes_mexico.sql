-- Registro de clientes por país (hoy México; el catálogo vive en server/src/lib/paises.ts)
-- cedula_ruc pasa a "documento" + "tipo_documento" (RFC / CURP / INE / otro)
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'clientes' and column_name = 'cedula_ruc') then
    alter table public.clientes rename column cedula_ruc to documento;
  end if;
end $$;

alter table public.clientes
  add column if not exists pais text not null default 'MX',
  add column if not exists tipo_documento text,
  add column if not exists telefono2 text,              -- WhatsApp / alterno
  add column if not exists calle text,
  add column if not exists num_ext text,
  add column if not exists num_int text,
  add column if not exists colonia text,
  add column if not exists municipio text,
  add column if not exists estado_region text,           -- entidad federativa
  add column if not exists codigo_postal text,
  add column if not exists referencias text,             -- entre calles / color de fachada
  add column if not exists fecha_instalacion date,
  add column if not exists dia_pago smallint check (dia_pago between 1 and 31),
  add column if not exists notas text;

-- Los clientes que ya tenían documento se asumen RFC
update public.clientes set tipo_documento = 'RFC' where documento is not null and tipo_documento is null;

create index if not exists clientes_tenant_documento_idx on public.clientes(tenant_id, documento) where documento is not null;
create index if not exists clientes_tenant_telefono_idx on public.clientes(tenant_id, telefono) where telefono is not null;
