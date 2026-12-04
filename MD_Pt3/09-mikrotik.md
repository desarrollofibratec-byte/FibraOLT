# FASE 9 — MikroTik (API RouterOS real, no REST)

## ISP Manager Fosmikro — Curso de Desarrollo

> Corrige un punto importante frente al MEGA PROMPT del curso: la implementación real **no usa la REST API** de RouterOS (`/rest/...`, HTTPS) — usa la **API binaria clásica** de RouterOS vía la librería `routeros`, puerto 8728 (o 8729 con TLS).
>
> **Consolidado 14/10/2026**: este documento fusiona lo que antes vivía repartido entre este archivo y `03-mikrotik.md` (versión más vieja, pre-implementación, que describía una REST API y una ruta `/api/mikrotik-local` que nunca se construyeron así). `03-mikrotik.md` ya no existe — todo lo real y vigente de ahí (IP Address, Firewall con el comando base de bloqueo, Pool IPv6, tabla de puertos) está acá abajo, en las secciones 9.5-9.8.

---

## Tabla de Contenidos

- [9.0 Arquitectura](#90-arquitectura)
- [9.1 Modelo de datos](#91-modelo-de-datos)
- [9.2 El cliente RouterOS y su bug real](#92-el-cliente-routeros-y-su-bug-real)
- [9.3 PPP Secrets (usuarios PPPoE)](#93-ppp-secrets-usuarios-pppoe)
- [9.4 Usuarios administradores del router](#94-usuarios-administradores-del-router)
- [9.5 Firewall IPv4/IPv6 y bloqueo de IPs](#95-firewall-ipv4ipv6-y-bloqueo-de-ips)
- [9.6 IP Address y Pool IPv6](#96-ip-address-y-pool-ipv6)
- [9.7 Puertos de referencia](#97-puertos-de-referencia)
- [9.8 Prompt Claude — Crear el módulo completo](#98-prompt-claude--crear-el-módulo-completo)

---

## 9.0 Arquitectura

| Capa | Tecnología |
|------|------------|
| Frontend | `MikrotikDevicesView.vue`, `MikrotikDetailView.vue` |
| Backend | Hono — `/api/mikrotik-devices`, `/api/mikrotik-network` |
| Conexión al equipo | **API binaria de RouterOS** (`routeros` npm package), puerto 8728/8729, no REST |
| Base de datos | Supabase (`mikrotik_devices`, `bloqueos`) |

Igual que con las OLT: el navegador nunca ve host/usuario/password del router — solo conoce el `deviceId` (UUID) y manda su JWT de Supabase; el backend recupera las credenciales con el service role.

---

## 9.1 Modelo de datos

```sql
create table mikrotik_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  nombre text not null,
  host text not null,
  port integer not null default 8728,
  username text not null,
  password text not null,
  use_tls boolean not null default false,   -- agregado en migración posterior
  lat numeric,
  lng numeric,
  last_test_ok boolean,
  last_test_at timestamptz
);

-- Defensa en profundidad: ni siquiera con RLS de por medio, un usuario
-- autenticado puede leer la contraseña — solo el service_role (backend).
revoke select (password) on mikrotik_devices from authenticated;

create table bloqueos (          -- trazabilidad de IPs bloqueadas
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  mikrotik_device_id uuid not null references mikrotik_devices(id) on delete cascade,
  ip text not null,
  comentario text,
  cliente_id uuid references clientes(id) on delete set null,
  bloqueado_por uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  desbloqueado_at timestamptz
);
```

---

## 9.2 El cliente RouterOS y su bug real

```typescript
import { RouterOSAPI } from 'routeros'
```

**Bug real de la librería, confirmado en pruebas:** `api.connect()` a veces **nunca resuelve ni rechaza** la promesa — el socket se cierra sin disparar los eventos que la propia librería escucha, tanto en conexión plana como TLS, cuando el puerto rechaza el handshake. Sin un timeout propio, el usuario se queda con un botón "Probar conexión" colgado para siempre.

**Solución real:** envolver toda operación en un `Promise.race` contra un timeout duro (10s: 8s de timeout propio de la librería + 2s de margen), y también envolver el `close()` con su propio timeout corto (3s) — cerrar la conexión también puede colgarse.

```typescript
export const HARD_TIMEOUT_MS = (8 + 2) * 1000

export function conTimeout<T>(promise: Promise<T>, ms: number, mensaje: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(mensaje)), ms)
    promise.then(
      (v) => { clearTimeout(timer); resolve(v) },
      (e) => { clearTimeout(timer); reject(e) },
    )
  })
}
```

---

## 9.3 PPP Secrets (usuarios PPPoE)

`GET /api/mikrotik-network/:deviceId/ppp-secrets` — lista los usuarios PPPoE configurados en el router (`/ppp/secret` de RouterOS), con su perfil y estado habilitado/deshabilitado. Es de solo lectura en la versión actual (la administración de contratos/suspensión vive en el módulo de Clientes, no aquí).

---

## 9.4 Usuarios administradores del router

Aparte de los PPP secrets (usuarios de clientes), hay una pestaña separada para los **usuarios con acceso administrativo al RouterOS mismo** (`/user` de RouterOS):

- `GET /:deviceId/users` — lista con nombre y grupo.
- `POST /:deviceId/users/:userId/password` — cambia la contraseña (con toggle de mostrar/ocultar en el formulario, para verificar que se está escribiendo bien antes de guardar).
- `POST /:deviceId/users/:userId/estado` — habilita/deshabilita el usuario.

---

## 9.5 Firewall IPv4/IPv6 y bloqueo de IPs

- `GET /:deviceId/firewall` y `/:deviceId/ipv6-firewall` — reglas de firewall existentes, de solo lectura.
- `PATCH`/`DELETE /:deviceId/ipv6-firewall/:ruleId` — edición puntual de reglas IPv6.
- `GET /:deviceId/ipv6-pool` — pools de direcciones IPv6 configurados.
- `GET /:deviceId/ip-address` — IPs configuradas en las interfaces del router.
- **Bloqueo de clientes por IP**: `POST /:deviceId/bloquear { ip, comentario, cliente_id? }` agrega la IP a una *address-list* de bloqueados en el router y registra el evento en la tabla `bloqueos` (quién, cuándo, por qué); `POST /:deviceId/desbloquear` la quita de ambos lados. `GET /:deviceId/bloqueos` trae el historial desde Supabase (no desde el router — el router solo tiene el estado actual).

**Regla de firewall que hace el bloqueo efectivo** — tiene que existir de antemano en el router, Fosmikro no la crea sola (solo agrega/quita IPs de la *address-list*):

```
/ip firewall filter add chain=forward src-address-list=bloqueados action=drop comment="Clientes bloqueados fosmikro"
```

Colores por `action` en la tabla del frontend (`/ip/firewall/filter/print`): `accept` verde, `drop` rojo, `reject` amarillo.

---

## 9.6 IP Address y Pool IPv6

**IP Address** (`/ip/address/print`) — IPs asignadas en las interfaces del router: dirección (con prefijo, ej. `192.168.1.1/24`), red calculada, interfaz (`eth1`, `pppoe-out1`...), si es dinámica o estática, si está activa.

**Pool IPv6** (`/ipv6/pool/print`) — prefijos IPv6 configurados (nombre, prefijo, longitud de prefijo). Importa en un ISP real porque los proveedores reciben bloques IPv6 de su upstream (LACNIC/NIC Ecuador) y esto permite ver cuántos `/64` quedan disponibles para clientes nuevos, diagnosticar si un cliente ya tiene asignación IPv6 activa, y planificar la expansión de la red.

---

## 9.7 Puertos de referencia

| Puerto | Protocolo | Uso |
|---|---|---|
| 8728 | TCP | API MikroTik sin TLS — el que usa Fosmikro por defecto |
| 8729 | TCP | API MikroTik sobre TLS (`use_tls = true`) |
| 8291 | TCP | Winbox — **no se usa** en Fosmikro |
| 22 | TCP | SSH del MikroTik — módulo aparte, no lo usa este |

> **Nota de seguridad:** el puerto 8728/8729 solo debe ser accesible desde la red interna donde corre el backend de Fosmikro — nunca exponerlo directo a Internet.

---

## 9.8 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- BD: Supabase con RLS por tenant_id
- Ya existe: clientes

Implementa el módulo MikroTik usando la API BINARIA de RouterOS (paquete
npm "routeros", NO la REST API):

1. Migración SQL:
   - mikrotik_devices: tenant_id, nombre, host, port integer default 8728,
     username, password, use_tls boolean default false, lat, lng,
     last_test_ok, last_test_at. RLS estándar + "revoke select (password)
     on mikrotik_devices from authenticated" (defensa en profundidad además
     del RLS).
   - bloqueos: tenant_id, mikrotik_device_id FK cascade, ip, comentario,
     cliente_id (FK clientes, on delete set null), bloqueado_por (FK
     auth.users), created_at, desbloqueado_at. RLS estándar.

2. server/src/mikrotik/client.ts:
   - import { RouterOSAPI } from 'routeros'
   - HARD_TIMEOUT_MS = 10000 (8s propios + 2s margen)
   - conTimeout<T>(promise, ms, mensaje): envuelve cualquier operación en
     un Promise.race contra un timeout propio — OBLIGATORIO porque
     api.connect() de esta librería a veces nunca resuelve ni rechaza
     cuando el puerto rechaza el handshake (bug real, confirmado)
   - closeMikrotik(api): cierra con su propio timeout de 3s, nunca deja
     colgada la petición aunque close() también se cuelgue

3. server/src/routes/mikrotik-devices.ts: CRUD de mikrotik_devices
   (el SELECT público nunca incluye la columna password) + POST /:id/test

4. server/src/routes/mikrotik-network.ts, todo detrás de
   getMikrotikCredenciales(tenantId, deviceId) + conTimeout:
   - GET /:deviceId/ip-address       → /ip/address print
   - GET /:deviceId/firewall         → /ip/firewall/filter print
   - GET /:deviceId/ipv6-firewall    → /ipv6/firewall/filter print
   - PATCH/DELETE /:deviceId/ipv6-firewall/:ruleId
   - GET /:deviceId/ipv6-pool        → /ipv6/pool print
   - GET /:deviceId/users            → /user print
   - POST /:deviceId/users/:userId/password → /user/set password=...
   - POST /:deviceId/users/:userId/estado   → /user/set disabled=yes/no
   - GET /:deviceId/ppp-secrets      → /ppp/secret print
   - GET /:deviceId/bloqueos         → historial desde Supabase (tabla
     bloqueos), no desde el router
   - POST /:deviceId/bloquear  { ip, comentario, cliente_id? } → agrega la
     IP a la address-list de bloqueados en el router (/ip/firewall/
     address-list/add) + inserta en tabla bloqueos
   - POST /:deviceId/desbloquear { ip } → quita de la address-list +
     actualiza desbloqueado_at

5. src/stores/mikrotikDevices.ts, mikrotikNetwork.ts (Pinia)

6. src/views/mikrotik/MikrotikDevicesView.vue, MikrotikDetailView.vue con
   tabs: PPP Secrets, Usuarios administradores (con toggle mostrar/ocultar
   contraseña al cambiarla), Firewall IPv4, Firewall IPv6, IPv6 Pool,
   IP Address, Bloqueos (con botón bloquear/desbloquear IP)

RESTRICCIONES IMPORTANTES:
- Es la API binaria de RouterOS (paquete "routeros"), NUNCA la REST API
  (/rest/...) ni fetch/axios directo al router.
- TODA operación contra el router pasa por conTimeout — nunca una llamada
  directa a RouterOSAPI sin el wrapper de timeout.
- La contraseña del router jamás se selecciona en ningún SELECT que pueda
  llegar al frontend.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] Ninguna ruta de `mikrotik-devices`/`mikrotik-network` puede colgarse más de `HARD_TIMEOUT_MS` aunque el router no responda
- [ ] El campo `password` de `mikrotik_devices` nunca llega al frontend (ni por RLS accidental ni por un `select *`)
- [ ] Bloquear una IP la agrega tanto a la address-list del router como a la tabla `bloqueos`; desbloquear hace ambas cosas también
- [ ] Cambiar la contraseña de un usuario administrador tiene un toggle de mostrar/ocultar antes de guardar

## Notas Técnicas

- El puerto por defecto (8728) es el de la **API clásica sin TLS**; `use_tls` cambia al puerto 8729 y activa TLS en la conexión — ambos casos deben pasar por el mismo `conTimeout`, el bug de `connect()` colgado ocurre en los dos.
- La tabla `bloqueos` es la única fuente de verdad del **historial** de bloqueos (quién bloqueó, cuándo, por qué) — el router en sí mismo solo sabe el estado actual (bloqueada o no), no el historial.
