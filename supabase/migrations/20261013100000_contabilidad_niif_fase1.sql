-- Fase 15 (Fase 1): contabilidad NIIF — plan de cuentas, períodos, asientos con doble partida verificada en la base.
create or replace function pg_temp.rls_tenant(tabla text) returns void language plpgsql as $f$
begin
  execute format('alter table public.%I enable row level security', tabla);
  execute format('drop policy if exists %I on public.%I', tabla || '_tenant', tabla);
  execute format('create policy %I on public.%I for all to authenticated using (tenant_id = public.current_tenant_id()) with check (tenant_id = public.current_tenant_id())', tabla || '_tenant', tabla);
  execute format('grant all on public.%I to service_role', tabla);
  execute format('revoke all on public.%I from anon', tabla);
end $f$;

-- Roles: operador | contador | admin (se conservan los anteriores para no romper usuarios existentes)
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('admin','contador','operador','tecnico','cobranza','soporte'));

create table if not exists public.cuentas_contables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  codigo text not null,
  nombre text not null,
  tipo text not null check (tipo in ('activo','pasivo','patrimonio','ingreso','gasto')),
  naturaleza text not null check (naturaleza in ('deudora','acreedora')),
  activa boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, codigo)
);

create table if not exists public.periodos_contables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  anio integer not null check (anio between 2000 and 2100),
  mes integer not null check (mes between 1 and 12),
  estado text not null default 'abierto' check (estado in ('abierto','cerrado')),
  cerrado_at timestamptz,
  cerrado_por uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, anio, mes)
);

create table if not exists public.asientos_contables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  periodo_id uuid not null references public.periodos_contables(id),
  fecha date not null,
  concepto text not null,
  origen text not null default 'manual',           -- factura | cobro | devengo | depreciacion | provision | castigo | arrendamiento | compra | venta | manual
  origen_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists asientos_tenant_fecha_idx on public.asientos_contables(tenant_id, fecha desc);
create index if not exists asientos_origen_idx on public.asientos_contables(tenant_id, origen, origen_id);

create table if not exists public.asiento_detalles (
  id uuid primary key default gen_random_uuid(),
  asiento_id uuid not null references public.asientos_contables(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  cuenta_id uuid not null references public.cuentas_contables(id),
  debe numeric(14,2) not null default 0 check (debe >= 0),
  haber numeric(14,2) not null default 0 check (haber >= 0),
  detalle text,
  check (debe = 0 or haber = 0)
);
create index if not exists asiento_detalles_asiento_idx on public.asiento_detalles(asiento_id);
create index if not exists asiento_detalles_cuenta_idx on public.asiento_detalles(tenant_id, cuenta_id);

-- Barrera real contra asientos descuadrados. CREATE TRIGGER normal (no CONSTRAINT TRIGGER): los constraint triggers
-- exigen FOR EACH ROW y aquí hay que sumar todas las filas del mismo INSERT antes de decidir.
create or replace function public.verificar_balance_asiento() returns trigger language plpgsql as $$
declare r record;
begin
  for r in
    select d.asiento_id, sum(d.debe) as td, sum(d.haber) as th
    from public.asiento_detalles d
    where d.asiento_id in (select distinct asiento_id from inserted)
    group by d.asiento_id
  loop
    if r.td <> r.th then
      raise exception 'Asiento descuadrado (%): debe % <> haber %', r.asiento_id, r.td, r.th using errcode = '23514';
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists asiento_detalles_balance on public.asiento_detalles;
create trigger asiento_detalles_balance after insert on public.asiento_detalles
  referencing new table as inserted for each statement execute function public.verificar_balance_asiento();

-- Plan de cuentas inicial (se siembra por tenant)
create or replace function public.sembrar_plan_cuentas(p_tenant uuid) returns void language sql as $$
  insert into public.cuentas_contables (tenant_id, codigo, nombre, tipo, naturaleza)
  select p_tenant, c.codigo, c.nombre, c.tipo, c.nat from (values
    ('1.1.01','Caja y bancos','activo','deudora'),
    ('1.1.02','Cuentas por cobrar a clientes','activo','deudora'),
    ('1.1.03','(-) Provisión de cuentas incobrables','activo','acreedora'),
    ('1.1.05','Crédito tributario IVA','activo','deudora'),
    ('1.1.06','Inventario de equipos','activo','deudora'),
    ('1.2.01','Propiedad, planta y equipo','activo','deudora'),
    ('1.2.02','(-) Depreciación acumulada','activo','acreedora'),
    ('2.1.01','Cuentas por pagar a proveedores','pasivo','acreedora'),
    ('2.1.02','IVA por pagar','pasivo','acreedora'),
    ('2.1.03','Pasivo del contrato (ingreso diferido)','pasivo','acreedora'),
    ('2.1.04','Otras cuentas por pagar','pasivo','acreedora'),
    ('2.1.05','Obligaciones laborales','pasivo','acreedora'),
    ('3.1.01','Capital','patrimonio','acreedora'),
    ('3.2.01','Resultados acumulados','patrimonio','acreedora'),
    ('4.1.01','Ingresos por servicio de internet','ingreso','acreedora'),
    ('4.1.02','Ingresos por instalación','ingreso','acreedora'),
    ('4.1.03','Ingresos por servicios adicionales','ingreso','acreedora'),
    ('4.1.04','Ingresos por venta de equipos','ingreso','acreedora'),
    ('4.1.05','Ingresos por mora y reconexión','ingreso','acreedora'),
    ('4.1.06','Ingresos por streaming','ingreso','acreedora'),
    ('5.1.01','Costo del servicio de internet','gasto','deudora'),
    ('5.1.02','Costo de instalaciones','gasto','deudora'),
    ('5.1.03','Costo de equipos vendidos','gasto','deudora'),
    ('5.2.01','Gasto por depreciación','gasto','deudora'),
    ('5.2.02','Gasto por arrendamientos','gasto','deudora'),
    ('5.2.03','Gasto por deterioro de cartera','gasto','deudora'),
    ('5.2.04','Gastos administrativos','gasto','deudora'),
    ('5.2.05','Gastos de ventas','gasto','deudora'),
    ('5.2.06','Gastos de personal','gasto','deudora'),
    ('5.2.07','Servicios básicos','gasto','deudora'),
    ('5.2.08','Gastos financieros','gasto','deudora'),
    ('5.2.09','Otros gastos','gasto','deudora')
  ) as c(codigo, nombre, tipo, nat)
  on conflict (tenant_id, codigo) do nothing;
$$;
select public.sembrar_plan_cuentas(id) from public.tenants;
create or replace function public.tenant_sembrar_cuentas() returns trigger language plpgsql as $$
begin perform public.sembrar_plan_cuentas(new.id); return new; end $$;
drop trigger if exists tenants_sembrar_cuentas on public.tenants;
create trigger tenants_sembrar_cuentas after insert on public.tenants for each row execute function public.tenant_sembrar_cuentas();

-- Facturas: tipo, vínculo contable y estado de cobro
alter table public.facturas
  add column if not exists tipo text not null default 'mensualidad' check (tipo in ('mensualidad','cargo_adicional','venta')),
  add column if not exists asiento_id uuid references public.asientos_contables(id) on delete set null,
  add column if not exists fecha_vencimiento date,
  add column if not exists pagada_at timestamptz,
  add column if not exists castigada_at timestamptz;
create unique index if not exists facturas_mensualidad_unica_idx on public.facturas(tenant_id, contrato_id, periodo) where tipo = 'mensualidad' and estado <> 'cancelada';

create table if not exists public.factura_items (
  id uuid primary key default gen_random_uuid(),
  factura_id uuid not null references public.facturas(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  descripcion text not null,
  cantidad numeric(12,2) not null default 1,
  precio_unitario numeric(12,2) not null,
  inventario_item_id uuid references public.inventario_items(id) on delete set null
);
create index if not exists factura_items_factura_idx on public.factura_items(factura_id);

-- Reconocimiento del ingreso devengado (una fila por factura de mensualidad y período: idempotente)
create table if not exists public.devengo_reconocimientos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  factura_id uuid not null references public.facturas(id) on delete cascade,
  periodo_id uuid not null references public.periodos_contables(id),
  asiento_id uuid references public.asientos_contables(id) on delete set null,
  monto numeric(14,2) not null,
  unique (factura_id)
);

-- Depreciación (NIC 16): costo y fecha de inicio en el ítem; vida útil por categoría
alter table public.inventario_items
  add column if not exists costo_unitario numeric(12,2) check (costo_unitario is null or costo_unitario >= 0),
  add column if not exists fecha_inicio_depreciacion date;
create table if not exists public.politicas_depreciacion (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  categoria text not null,
  vida_util_meses integer not null check (vida_util_meses > 0),
  unique (tenant_id, categoria)
);
create table if not exists public.inventario_item_depreciaciones (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  item_id uuid not null references public.inventario_items(id) on delete cascade,
  periodo_id uuid not null references public.periodos_contables(id),
  monto numeric(14,2) not null,
  asiento_id uuid references public.asientos_contables(id) on delete set null,
  unique (item_id, periodo_id)
);

-- Deterioro de cartera (NIIF 9 simplificada): matriz de antigüedad
create table if not exists public.politicas_deterioro_cartera (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  dias_desde integer not null check (dias_desde >= 0),
  dias_hasta integer check (dias_hasta is null or dias_hasta >= dias_desde),
  porcentaje numeric(5,2) not null check (porcentaje between 0 and 100),
  unique (tenant_id, dias_desde)
);

-- Arrendamientos (NIIF 16 vía PYMES: gasto mensual directo)
create table if not exists public.arrendamientos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  concepto text not null,
  proveedor text,
  monto_cuota numeric(12,2) not null check (monto_cuota > 0),
  fecha_inicio date not null,
  fecha_fin date,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  check (fecha_fin is null or fecha_fin >= fecha_inicio)
);
create table if not exists public.arrendamiento_gastos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade default '00000000-0000-0000-0000-000000000001',
  arrendamiento_id uuid not null references public.arrendamientos(id) on delete cascade,
  periodo_id uuid not null references public.periodos_contables(id),
  monto numeric(14,2) not null,
  asiento_id uuid references public.asientos_contables(id) on delete set null,
  unique (arrendamiento_id, periodo_id)
);

select pg_temp.rls_tenant(t) from unnest(array['cuentas_contables','periodos_contables','asientos_contables','asiento_detalles','factura_items','devengo_reconocimientos','politicas_depreciacion','inventario_item_depreciaciones','politicas_deterioro_cartera','arrendamientos','arrendamiento_gastos']) t;
