-- Sondeo en vivo de ONTs: desde cuándo está en su estado actual y cuándo se leyó la potencia por última vez.
alter table public.olt_ont_inventory add column if not exists estado_desde timestamptz, add column if not exists potencia_at timestamptz;
alter table public.vsol_ont_inventory add column if not exists estado_desde timestamptz;
alter table public.zte_ont_inventory add column if not exists estado_desde timestamptz, add column if not exists potencia_at timestamptz;
