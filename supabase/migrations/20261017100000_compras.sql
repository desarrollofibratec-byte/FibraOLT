-- Fase 16: Compras. Entrada por XML (CFDI) o carga manual; al elegir cuenta destino se genera el asiento.
create or replace function pg_temp.rls_tenant(tabla text) returns void language plpgsql as $f$
begin
  execute format('alter table public.%I enable row level security', tabla);
  execute format('drop policy if exists %I on public.%I', tabla || '_tenant', tabla);
  execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', tabla || '_tenant', tabla);
  execute format('grant all on public.%I to service_role', tabla);
  execute format('revoke all on public.%I from anon', tabla);
end $f$;

create table if not exists public.compras (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  folio_fiscal text not null,                       -- UUID del CFDI del proveedor (único por tenant)
  numero text,                                      -- serie-folio del comprobante
  proveedor_rfc text not null,
  proveedor_razon_social text not null,
  fecha_emision date not null,
  subtotal_neto numeric(14,2) not null check (subtotal_neto >= 0),
  iva_valor numeric(14,2) not null default 0 check (iva_valor >= 0),
  valor_total numeric(14,2) not null check (valor_total >= 0),
  cuenta_destino_id uuid references public.cuentas_contables(id),
  asiento_id uuid references public.asientos_contables(id) on delete set null,
  estado text not null default 'pendiente' check (estado in ('pendiente','registrada')),
  xml_original text,
  created_at timestamptz not null default now(),
  unique (tenant_id, folio_fiscal)
);
create index if not exists compras_tenant_idx on public.compras(tenant_id, fecha_emision desc);
select pg_temp.rls_tenant('compras');
