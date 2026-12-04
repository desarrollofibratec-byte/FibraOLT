-- Acceso híbrido a la OLT: SSH (por defecto) o Telnet
alter table public.olt_devices add column if not exists protocol text not null default 'ssh' check (protocol in ('ssh','telnet'));
