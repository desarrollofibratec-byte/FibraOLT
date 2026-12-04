-- Permisos explicitos: el backend (service_role) y el frontend autenticado (RLS filtra por tenant)
grant usage on schema public to authenticated, service_role;
grant all on public.tenants, public.perfiles, public.clientes, public.olt_devices,
             public.olt_ont_inventory, public.contratos to service_role;
grant select on public.tenants, public.perfiles to authenticated;
grant select, insert, update, delete on public.clientes, public.olt_devices,
             public.olt_ont_inventory, public.contratos to authenticated;
alter default privileges in schema public grant all on tables to service_role;

-- Las funciones SECURITY DEFINER no deben ser invocables via /rest/v1/rpc por anon
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.current_tenant_id() from public, anon;
grant execute on function public.current_tenant_id() to authenticated, service_role;
