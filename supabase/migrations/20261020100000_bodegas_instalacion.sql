-- Fase 16: bodegas con CRUD real, técnico instalador y estado 'vendido' en inventario.
alter table public.bodegas add column if not exists direccion text;
alter table public.inventario_items add column if not exists instalado_por uuid references public.perfiles(id) on delete set null;
alter table public.inventario_items drop constraint if exists inventario_items_estado_check;
alter table public.inventario_items add constraint inventario_items_estado_check check (estado in ('disponible','asignado','instalado','dañado','baja','vendido'));
