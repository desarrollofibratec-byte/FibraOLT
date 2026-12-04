-- Salud por tarjeta (CPU / memoria / temperatura) de la OLT Huawei
alter table public.olt_devices add column if not exists salud_boards jsonb, add column if not exists salud_at timestamptz;
