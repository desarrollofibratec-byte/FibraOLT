# FASE 3 — Clientes y Contratos (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Este módulo documenta el esquema **real** de Fosmikro/GOATISP (tablas `clientes`/`contratos`, en español), distinto del esquema genérico (`clients`/`service_contracts`, con stepper de 3 pasos y Kanban drag-and-drop) que aparece en el MEGA PROMPT del curso. Úsalo cuando quieras recrear exactamente lo que corre en producción.
>
> **Consolidado 14/10/2026**: `02-planes-servicio.md` y `08-clientes.md` ya no existen — ambos eran versiones aspiracionales (tablas en inglés — `plans`/`clients`/`service_contracts` —, estados `prospect/active/suspended/retired`, documentos/pagos/CSV/Kanban drag-and-drop, perfiles MikroTik por nombre) sin contenido real que preservar; incluso el comando SSH de desactivación de ONU que mostraba `08` no está verificado contra el equipo real (no aparece en `07-comandos-reales-olt-ont.md`), así que no se trasladó.

---

## Tabla de Contenidos

- [3.0 Arquitectura](#30-arquitectura)
- [3.1 Modelo de datos](#31-modelo-de-datos)
- [3.2 Zonas y planes](#32-zonas-y-planes)
- [3.3 Numeración automática de contratos](#33-numeración-automática-de-contratos)
- [3.4 Vínculo con la ONT física](#34-vínculo-con-la-ont-física)
- [3.5 Detalle de cliente: contratos resueltos](#35-detalle-de-cliente-contratos-resueltos)
- [3.6 Prompt Claude — Crear el módulo completo](#36-prompt-claude--crear-el-módulo-completo)

---

## 3.0 Arquitectura

Clientes y Contratos es el **núcleo** del sistema: casi todos los demás módulos (OLT, TR-069, WhatsApp, Inventario) terminan resolviendo "¿de qué cliente/contrato es esto?" contra estas dos tablas.

| Capa | Tecnología |
|------|------------|
| Frontend | Vue 3 + Pinia — `ClientesListView.vue`, `ClienteDetalleView.vue` |
| Backend | Hono — `/api/clientes`, `/api/contratos` |
| Base de datos | Supabase (`clientes`, `contratos`, `zonas`, `planes`) |

---

## 3.1 Modelo de datos

```sql
create table zonas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  nombre text not null,
  descripcion text
);

create table planes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  nombre text not null,
  velocidad_bajada_mbps integer not null,
  velocidad_subida_mbps integer not null,
  precio_mensual numeric(10,2) not null,
  activo boolean not null default true,
  olt_speed_profile_id uuid references olt_speed_profiles(id) on delete set null
);

create table clientes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  zona_id uuid references zonas(id) on delete set null,
  nombre_completo text not null,
  cedula_ruc text,
  telefono text,
  email text,
  direccion text,
  estado text not null default 'activo' check (estado in ('activo','suspendido','retirado')),
  lat numeric,
  lng numeric
);

create table contratos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  cliente_id uuid not null references clientes(id) on delete cascade,
  plan_id uuid references planes(id) on delete set null,
  numero text not null,
  fecha_inicio date not null default current_date,
  estado text not null default 'activo' check (estado in ('activo','suspendido','finalizado')),
  -- posición física de la ONT que da servicio a este contrato (ver 3.4)
  olt_device_id uuid references olt_devices(id) on delete set null,
  olt_frame integer,
  olt_slot integer,
  olt_port integer,
  olt_ont_id integer,
  unique (tenant_id, numero)
);
```

RLS estándar en las 4 tablas: `tenant_id = (select tenant_id from perfiles where id = auth.uid())`.

**Nota real:** `planes` está atado a `olt_speed_profiles` (el perfil de velocidad de la OLT Huawei) — así el sistema sabe automáticamente qué `ont-lineprofile-id` real empujar cuando se registra una ONT con ese plan, sin que el técnico tenga que recordarlo.

---

## 3.2 Zonas y planes

Ambas son catálogos simples, cargados una sola vez por sesión (`useCatalogosStore().ensureLoaded()`) y reutilizados en toda la app: el selector de zona del formulario de cliente, el mapa de Infraestructura, el módulo de Inventario (para ubicar equipos por zona), etc.

---

## 3.3 Numeración automática de contratos

`contratos.numero` es único por tenant (`unique (tenant_id, numero)`), generado en el backend al crear el contrato — nunca lo escribe el usuario a mano, para evitar colisiones entre técnicos trabajando en paralelo.

---

## 3.4 Vínculo con la ONT física

Un contrato **no tiene** una tabla intermedia de "ONT asignada" — guarda directamente la posición física en sus propias columnas: `olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id`. Esto es intencional: es la misma posición que usa el módulo OLT Huawei para identificar una ONT (`interface gpon frame/slot/port`, ONT ID dentro del puerto), así que consultar "¿qué ONT tiene este contrato?" es un único `select` sin joins intermedios.

- Si el contrato no tiene ONT asignada todavía (instalación pendiente), estas 5 columnas quedan `null`.
- El vínculo se crea/quita desde la pantalla **Administración ONT** (módulo OLT Huawei), no desde el formulario de cliente.
- **Solo aplica a Huawei.** VSOL no guarda posición en `contratos` todavía — ver `05-olt-vsol.md`.

---

## 3.5 Detalle de cliente: contratos resueltos

`GET /api/clientes/:id` no devuelve los contratos "en crudo" — el backend los enriquece antes de responder:

1. Trae el cliente + sus contratos (con `planes` embebido vía join).
2. Para cada contrato con posición OLT completa, busca la ONT correspondiente en `olt_ont_inventory` (serial, `run_state`, modelo) y la adjunta como `contrato.ont`.
3. (Si existe el módulo de Inventario) también adjunta `contrato.inventario_item` — el equipo de bodega vinculado a ese contrato, si lo hay.

El frontend (`ClienteDetalleView.vue`) muestra, por cada contrato: número, plan, precio, fecha, y — si tiene ONT — un enlace directo a `/olt/:oltId/ont/:frame/:slot/:port/:ontId` con el modelo y serial; si no tiene, un aviso "Sin ONT vinculada".

---

## 3.6 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- Frontend: src/views/, src/stores/, src/components/
- BD: Supabase PostgreSQL con RLS por tenant_id
- Multi-tenant: cada query incluye .eq('tenant_id', tenantId)
- Tailwind CSS 4 puro, sin librerías de componentes externas
- Estado global: Pinia

Implementa el módulo de Clientes y Contratos con este esquema EXACTO
(nombres de tabla y columna en español, no traducir a inglés):

1. Migración SQL (supabase/migrations/):
   - zonas: tenant_id, nombre, descripcion
   - planes: tenant_id, nombre, velocidad_bajada_mbps, velocidad_subida_mbps,
     precio_mensual numeric(10,2), activo boolean default true
   - clientes: tenant_id, zona_id (FK zonas, on delete set null), nombre_completo,
     cedula_ruc, telefono, email, direccion, estado (check: activo/suspendido/
     retirado, default activo), lat, lng
   - contratos: tenant_id, cliente_id (FK clientes, on delete cascade, not null),
     plan_id (FK planes, on delete set null), numero (unique por tenant_id),
     fecha_inicio date default current_date, estado (check: activo/suspendido/
     finalizado, default activo), y CINCO columnas para la posición física de
     la ONT: olt_device_id (FK, nullable), olt_frame, olt_slot, olt_port,
     olt_ont_id (todas integer, nullable) — estas se llenan desde el módulo OLT,
     no desde este formulario.
   - RLS estándar del proyecto en las 4 tablas.

2. server/src/routes/clientes.ts:
   - GET    /api/clientes?estado=&zona_id=&q=  → lista con filtros
   - GET    /api/clientes/:id  → cliente + zonas(nombre) + array de contratos,
     cada contrato con planes embebido y, si tiene las 5 columnas OLT llenas,
     un campo "ont" resuelto desde olt_ont_inventory (serial, run_state,
     ont_models.nombre)
   - POST   /api/clientes
   - PATCH  /api/clientes/:id

3. server/src/routes/contratos.ts:
   - POST   /api/contratos  → genera "numero" único por tenant en el backend
   - PATCH  /api/contratos/:id  (cambiar estado, plan)
   - DELETE /api/contratos/:id

4. src/stores/clientes.ts (Pinia): lista, actual, loading; fetchLista(filtros),
   fetchDetalle(id), crear, actualizar, cambiarEstado, eliminar.

5. src/stores/catalogos.ts (Pinia): zonas[], planes[], loaded; ensureLoaded()
   que los carga una sola vez y se reutiliza en toda la app.

6. src/views/clientes/ClientesListView.vue:
   - Toggle lista/kanban (kanban simple por estado: activo/suspendido/retirado,
     sin drag-and-drop obligatorio)
   - Buscador con debounce 300ms, filtro por estado
   - Modal de alta/edición (ClienteFormModal.vue)

7. src/views/clientes/ClienteDetalleView.vue:
   - Datos del cliente editables inline
   - Lista de contratos con: número, plan, precio, fecha, y por cada uno:
     si tiene "ont" resuelta → enlace a /olt/:oltId/ont/:frame/:slot/:port/:ontId
     con modelo+serial; si no → "Sin ONT vinculada" en ámbar
   - Botón "Nuevo contrato", select de estado por contrato, eliminar contrato

RESTRICCIONES IMPORTANTES:
- Todos los nombres de tabla/columna en español, exactamente como se listan arriba.
- El vínculo ONT↔contrato NO es una tabla aparte — son las 5 columnas
  directamente en "contratos", y se escriben desde el módulo OLT, nunca desde
  el formulario de cliente.
- No inventes campos de facturación/pagos en este módulo — eso es un módulo
  aparte, no construido en este sistema todavía.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] `contratos.numero` nunca se repite dentro del mismo tenant
- [ ] Crear/editar cliente no permite tocar las columnas `olt_*` de sus contratos
- [ ] El detalle de cliente resuelve la ONT de cada contrato sin N+1 queries (un solo `select ... in (...)` para todas las posiciones)
- [ ] Cambiar el estado de un contrato a "suspendido" no borra su posición OLT (solo Administración ONT o "quitar vínculo" la borra)

## Notas Técnicas

- `planes.olt_speed_profile_id` es el puente real entre "qué le vendiste al cliente" y "qué perfil de velocidad existe en la OLT" — sin este campo, cada registro de ONT requeriría elegir el perfil a mano y el riesgo de desajuste (cobrar 100 Mbps, provisionar 50) es real.
- El campo `contratos.olt_device_id` apunta a `olt_devices`, la misma tabla que comparten Huawei y VSOL (ver `05-olt-vsol.md`) — pero hoy solo se llena para contratos con ONT en una OLT Huawei.
