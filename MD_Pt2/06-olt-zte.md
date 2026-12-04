# FASE 6 — OLT ZTE (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Tercera marca de OLT soportada, junto a Huawei (`04-olt-huawei.md`) y VSOL (`05-olt-vsol.md`). A diferencia de esas dos, **la mayoría de los comandos de este módulo vienen confirmados directamente del manual oficial de la ZTE C620** (con capturas de terminal reales), no solo de pruebas contra un equipo de cliente — pero varias operaciones (eliminar ONU, activar/desactivar, potencia óptica, borrar VLAN/perfil) **no están verificadas end-to-end** todavía. Este documento marca explícitamente cuál es cuál.

---

## Tabla de Contenidos

- [6.0 Arquitectura](#60-arquitectura)
- [6.1 Modelo de datos](#61-modelo-de-datos)
- [6.2 Conexión SSH y CLI estilo Cisco](#62-conexión-ssh-y-cli-estilo-cisco)
- [6.3 Direccionamiento de interfaces](#63-direccionamiento-de-interfaces)
- [6.4 Registro de una ONU (confirmado end-to-end)](#64-registro-de-una-onu-confirmado-end-to-end)
- [6.5 Catálogos: VLANs, perfiles TCONT y tipos de ONU](#65-catálogos-vlans-perfiles-tcont-y-tipos-de-onu)
- [6.6 Sincronización (`sync`)](#66-sincronización-sync)
- [6.7 Qué NO está confirmado todavía](#67-qué-no-está-confirmado-todavía)
- [6.8 Qué NO está implementado todavía](#68-qué-no-está-implementado-todavía)
- [6.9 Panel: pestañas de `ZteOltDetailView.vue`](#69-panel-pestañas-de-zteoltdetailviewevue)
- [6.10 Prompt Claude — Crear el módulo completo](#610-prompt-claude--crear-el-módulo-completo)

---

## 6.0 Arquitectura

| Capa | Archivo real |
|---|---|
| Conexión SSH (login + CLI) | `server/src/ssh/zte-client.ts` |
| Constructores de comandos | `server/src/ssh/zte-commands.ts` |
| Parsers de salida CLI | `server/src/ssh/zte-parsers.ts` |
| Credenciales (filtra `brand = 'zte'`) | `server/src/lib/zte.ts` |
| Rutas: ONUs | `server/src/routes/zte-onts.ts` → `/api/zte-olt/*` |
| Rutas: catálogos (VLANs/TCONT/tipos ONU) | `server/src/routes/zte-profiles.ts` |
| Rutas: sincronización | `server/src/routes/zte-sync.ts` |
| Panel | `src/views/zte/ZteOltDetailView.vue` + `src/components/zte/tabs/*` |

**Comparte tabla con Huawei y VSOL:** no existe una tabla `zte_devices` aparte — es una fila más de `olt_devices` con `brand = 'zte'` (mismo patrón que VSOL). `getZteCredenciales()` siempre filtra por ese `brand` para no mandarle comandos ZTE a una OLT de otra marca por error.

---

## 6.1 Modelo de datos

**Migraciones:** `supabase/migrations/20260929100000_zte_olt.sql` y `20260930100000_zte_profiles.sql`.

```sql
alter table olt_devices add constraint olt_devices_brand_check check (brand in ('huawei', 'vsol', 'zte'));

create table zte_ont_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  olt_id uuid not null references olt_devices(id) on delete cascade,
  frame integer not null,
  slot integer not null,
  port integer not null,
  onu_id integer not null,
  serial text not null,
  modelo text,                         -- "type" real enviado a la OLT, ej. "ZTE-F625"
  modelo_id uuid references ont_models(id) on delete set null,
  tcont_profile text,                  -- perfil DBA ya existente en la OLT, ej. "U-FULL"
  vlan_usuario integer,                -- "user-vlan" del service-port
  vlan_nucleo integer,                 -- "vlan" (core) del service-port
  eth_port integer not null default 1, -- puerto eth_0/<N> configurado (pon-onu-mng)
  nombre text,
  descripcion text,
  service_name text,
  run_state text,
  rx_power_dbm numeric,
  tx_power_dbm numeric,
  actualizado_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (olt_id, frame, slot, port, onu_id)
);

create table zte_vlans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  olt_id uuid not null references olt_devices(id) on delete cascade,
  vlan_id integer not null check (vlan_id between 1 and 4094),
  unique (olt_id, vlan_id)
);

create table zte_tcont_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  olt_id uuid not null references olt_devices(id) on delete cascade,
  nombre text not null,
  assured_kbps integer not null,
  maximum_kbps integer not null,
  unique (olt_id, nombre)
);

create table zte_onu_types (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  olt_id uuid not null references olt_devices(id) on delete cascade,
  nombre text not null,
  pon_type text not null default 'gpon',
  max_tcont integer not null default 8,
  max_gemport integer not null default 32,
  max_switch_perslot integer not null default 8,
  max_flow_perswitch integer not null default 8,
  max_iphost integer not null default 5,
  puertos_eth integer not null default 1,
  puertos_wifi integer not null default 0,
  unique (olt_id, nombre)
);
```

RLS estándar en las 4 tablas: `tenant_id = (select tenant_id from perfiles where id = auth.uid())`.

> **No hay tabla de "traffic-profile"** (perfil de sentido descendente por GEM port) — el manual confirma cómo crearlo pero no trae un comando `show` para leerlo de vuelta del equipo, y el flujo de registro de ONU ya confirmado con el cliente no lo usa. Se dejó fuera hasta tener un comando de lectura confirmado.

---

## 6.2 Conexión SSH y CLI estilo Cisco

`server/src/ssh/zte-client.ts` — mismo patrón que `vsol-client.ts`: el login SSH deja en modo usuario (`ZXAN>`), hace falta `enable` + contraseña aparte para llegar a modo privilegiado (`ZXAN#`). Se reutiliza la misma contraseña de SSH para el paso de `enable` (el manual usa `zxr10` de fábrica en su ejemplo, pero un equipo real ya configurado casi seguro la cambió).

```typescript
const PROMPT_RE = /[#>]\s*\r?$/              // termina en ">" (usuario) o "#" (privilegiado/config/...)
const PASSWORD_PROMPT_RE = /Password:\s*$/    // "enable" SÍ pide password aparte
export const CTRL_Z = '\x1a'                  // regresa de un salto a modo privilegiado desde cualquier submodo
```

`runZteCommands()` antepone siempre `['enable', '<password>', 'conf t']` (salvo `configMode: false`, usado para comandos de solo lectura como `show ...`) antes de ejecutar los comandos pedidos, uno por uno, esperando el prompt después de cada uno.

**Detección de error:** igual criterio que VSOL — un comando rechazado no rompe el protocolo SSH, el prompt vuelve normal pero el texto trae un mensaje. `verificarFalloZte()` busca líneas con `Unknown command`, `Invalid input`, `incomplete`, `Error` o `Failure`.

---

## 6.3 Direccionamiento de interfaces

```
gpon_olt-<frame>/<slot>/<port>           — puerto PON de la OLT
gpon_onu-<frame>/<slot>/<port>:<onu-id>  — interfaz propia de cada ONU registrada
```

> **Nota real del desarrollo:** la primera secuencia de comandos, probada a mano contra el equipo del cliente, usaba el orden inverso de guiones (`gpon-olt_F/S/P`). Al conseguir el manual oficial con capturas de terminal reales, se confirmó que el orden correcto es `gpon_olt-F/S/P` (guion bajo entre "gpon" y "olt"/"onu", luego guion) — se corrigió todo el código para seguir el manual, por ser más confiable que texto tecleado a mano.

---

## 6.4 Registro de una ONU (confirmado end-to-end)

Única secuencia de este módulo **probada completa contra el equipo real del cliente** (`comandoRegistrarOnu` en `zte-commands.ts`):

```
interface gpon_olt-1/1/1
onu 3 type ZTE-F625 sn ZTEGC1234567
exit
interface gpon_onu-1/1/1:3
name <nombre>
description <descripcion>
sn-bind enable sn
tcont 1 name PPP profile U-FULL
gemport 1 name PPP unicast tcont 1 dir both
encrypt 1 enable downstream
switchport mode hybrid vport 1
service-port 1 vport 1 user-vlan <vlanUsuario> vlan <vlanNucleo>
exit
pon-onu-mng gpon_onu-1/1/1:3
vlan port eth_0/1 mode tag vlan <vlanNucleo>
service internet type internet gemport 1 vlan <vlanNucleo>
<Ctrl+Z>
write
```

`POST /api/zte-olt/:oltId/onts` ejecuta esto vía SSH y, si no hay error, refleja el resultado en `zte_ont_inventory` (`run_state` arranca en `'offline'` hasta el próximo `sync`).

**Importante:** el perfil TCONT (`U-FULL` en el ejemplo) se referencia **por nombre libre** — no se valida contra `zte_onu_types` en este endpoint; debe existir ya en la OLT (creado manualmente o vía 6.5) antes de registrar la ONU, igual que `modeloNombre` ("type") debe coincidir exactamente con un tipo de ONU ya dado de alta en el equipo.

---

## 6.5 Catálogos: VLANs, perfiles TCONT y tipos de ONU

Los tres, confirmados por el manual:

```
vlan <N>
exit
```

```
gpon
profile tcont <nombre> type 3 assured <X> maximum <Y>
exit
```
Lectura: `show gpon profile tcont` (fuera del submodo `gpon`, a nivel `(config)#`).

```
pon
onu-type <nombre> gpon max-tcont <N>
onu-type <nombre> gpon max-gemport <N>
onu-type <nombre> gpon max-switch-perslot <N>
onu-type <nombre> gpon max-flow-perswitch <N>
onu-type <nombre> gpon max-iphost <N>
onu-type-if <nombre> eth_0/<N>   -- uno por cada puerto Ethernet físico
onu-type-if <nombre> wifi_0/<N>  -- uno por cada puerto WiFi físico, si aplica
exit
```
Lectura: `show onu-type`.

`POST /api/zte-olt/:oltId/sync-catalogos` trae los tres catálogos ya existentes en el equipo (vía `show run`, `show gpon profile tcont`, `show onu-type`) antes de usar el panel, para no perder configuración hecha de antes.

---

## 6.6 Sincronización (`sync`)

`POST /api/zte-olt/:oltId/sync` (`server/src/routes/zte-sync.ts`) — mismo patrón que `vsol-sync.ts`:

1. Lee `show run` completo y extrae todas las ONU ya registradas (`parseOnusRegistradas`) → upsert en `zte_ont_inventory`.
2. Agrupa por puerto físico (`frame/slot/port`) para abrir **una sola sesión SSH por puerto**, no una por ONU.
3. Por cada puerto: `show pon onu information gpon_olt-F/S/P` (confirmado por el manual, incluye columna `State` — `working` = online) → actualiza `run_state`.
4. Si una ONU está online: intenta leer potencia óptica con `show pon power attenuation gpon_onu-F/S/P:ID` (**no confirmado** por el manual, ver 6.7) — si falla o no hay comando, deja `rx_power_dbm`/`tx_power_dbm` en `null`, nunca inventa un valor.
5. Cruza el `modelo` reportado contra el catálogo `ont_models` (igual criterio que Huawei/VSOL) para enlazar foto/puertos/WiFi/CATV automáticamente.

---

## 6.7 Qué NO está confirmado todavía

Estos comandos existen en el código (sintaxis típica pública de esta familia de CLI) pero **no fueron verificados contra un equipo real** — probarlos con cuidado antes de confiar en ellos en producción:

| Operación | Comando usado | Riesgo si está mal |
|---|---|---|
| Potencia óptica de una ONU | `show pon power attenuation gpon_onu-F/S/P:ID` | Bajo — de fallar, el parser simplemente no encuentra nada y deja `null` |
| Eliminar una ONU | `interface gpon_olt-F/S/P` → `no onu <id>` | Medio — podría no borrar nada, o (si la sintaxis real difiere) aplicar algo no previsto |
| Activar/desactivar una ONU | `onu <id> admin-state enable\|disable` | Medio |
| Borrar una VLAN | `no vlan <N>` | Bajo |
| Borrar un perfil TCONT | `gpon` → `no profile tcont <nombre>` | Bajo |
| Borrar un tipo de ONU | `pon` → `no onu-type <nombre>` | Bajo |

Todas estas rutas sí ejecutan `verificarFalloZte()` después de correr el comando — si la OLT responde con un mensaje de error reconocible, la ruta falla con 502 en vez de reportar éxito falso.

---

## 6.8 Qué NO está implementado todavía

A diferencia de Huawei (`04-olt-huawei.md`), este módulo **no tiene vínculo cliente/contrato**:

- No existe un `contrato_id` en `zte_ont_inventory`.
- No hay endpoint para "vincular/desvincular" una ONU ZTE a un cliente desde el panel.
- No hay health-check automático ni refresco periódico de inventario (`server/src/jobs/olt-health-check.ts` solo cubre Huawei) — el único refresco es manual, con el botón de sincronizar (`POST /sync`).

Si se necesita ese vínculo, seguir el mismo patrón ya implementado en `olt-onts.ts` (Huawei): agregar `contrato_id` a `zte_ont_inventory`, un endpoint `PATCH` que vincule/desvincule (desvinculando primero cualquier vínculo previo del mismo contrato), y buscar/crear un `tr069_devices` con el mismo serial si existe.

---

## 6.9 Panel: pestañas de `ZteOltDetailView.vue`

```
ZteOltDetailView.vue
├── ONUs             — ZteOntsTab.vue       (inventario, registrar, eliminar, activar/desactivar)
├── Tipos de ONU     — ZteOnuTypesTab.vue   (CRUD de onu-type + onu-type-if)
├── Perfiles TCONT   — ZteTcontProfilesTab.vue (DBA, assured/maximum kbps)
└── VLANs            — ZteVlansTab.vue
```

Administración puntual de una ONU: `src/views/zte/ZteAdministracionOnuView.vue` (ruta `zte-olt/:oltId/onu/:frame/:slot/:port/:onuId`).

---

## 6.10 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Ya existen los módulos OLT Huawei (olt_devices, olt-devices.ts) y VSOL
  (mismo olt_devices con brand='vsol', ver 05-olt-vsol.md) — comparten tabla,
  distinguidos por la columna "brand"
- SSH con la librería "ssh2" ya se usa en vsol-client.ts — mismo patrón:
  shell interactivo, detectar el prompt por regex, avanzar comando por
  comando esperando a que el buffer deje de cambiar (idle settle ~400ms)

Agrega la tercera marca de OLT: ZTE (familia ZXA10 C300/C600/C620).
CLI estilo Cisco: login deja en modo usuario "ZXAN>", "enable" + password
lleva a modo privilegiado "ZXAN#", "conf t" entra a configuración. Ctrl+Z
(byte 0x1A) regresa a modo privilegiado desde cualquier submodo.

1. Migración SQL:
   - Agregar 'zte' al check constraint de olt_devices.brand
   - zte_ont_inventory: tenant_id, olt_id, frame/slot/port/onu_id (unique
     juntos), serial, modelo (el "type" enviado a la OLT), modelo_id (FK a
     ont_models), tcont_profile (nombre libre, perfil ya existente en la
     OLT), vlan_usuario, vlan_nucleo, eth_port default 1, nombre,
     descripcion, service_name, run_state, rx_power_dbm, tx_power_dbm
   - zte_vlans: tenant_id, olt_id, vlan_id (unique juntos)
   - zte_tcont_profiles: tenant_id, olt_id, nombre (unique con olt_id),
     assured_kbps, maximum_kbps
   - zte_onu_types: tenant_id, olt_id, nombre (unique con olt_id), pon_type
     default 'gpon', max_tcont, max_gemport, max_switch_perslot,
     max_flow_perswitch, max_iphost, puertos_eth, puertos_wifi
   - RLS estándar en las 4 tablas

2. server/src/ssh/zte-client.ts: runZteCommands(conn, commands, opts) —
   antepone ['enable', password, 'conf t'] (salvo configMode:false) antes
   de los comandos. Detecta prompt con /[#>]\s*\r?$/, password con
   /Password:\s*$/, confirmaciones y/n, paginación --More--. verificarFalloZte()
   busca "Unknown command|Invalid input|incomplete|Error|Failure" en la salida.

3. server/src/ssh/zte-commands.ts:
   - ifOlt(f,s,p) = `gpon_olt-${f}/${s}/${p}`, ifOnu(f,s,p,id) =
     `gpon_onu-${f}/${s}/${p}:${id}`
   - comandoRegistrarOnu: interface <ifOlt> → onu <id> type <modelo> sn
     <serial> → exit → interface <ifOnu> → name/description → sn-bind
     enable sn → tcont 1 name PPP profile <tcontProfile> → gemport 1 name
     PPP unicast tcont 1 dir both → encrypt 1 enable downstream →
     switchport mode hybrid vport 1 → service-port 1 vport 1 user-vlan
     <X> vlan <Y> → exit → pon-onu-mng <ifOnu> → vlan port eth_0/<N> mode
     tag vlan <Y> → service <nombre> type internet gemport 1 vlan <Y> →
     Ctrl+Z → write
   - comandoCrearVlan: vlan <N> / exit
   - comandoCrearTcontProfile: gpon / profile tcont <nombre> type 3
     assured <X> maximum <Y> / exit
   - comandoCrearOnuType: pon / onu-type <nombre> gpon max-tcont <N> (y
     max-gemport, max-switch-perslot, max-flow-perswitch, max-iphost por
     separado) / onu-type-if <nombre> eth_0/<N> por cada puerto eth /
     onu-type-if <nombre> wifi_0/<N> por cada puerto wifi / exit
   - Lecturas: show pon uncfg, show pon onu information <ifOlt>, show gpon
     profile tcont, show onu-type, show run
   - Todas terminan en Ctrl+Z + write cuando modifican algo

4. server/src/lib/zte.ts: getZteCredenciales(tenantId, oltId) — igual que
   VSOL pero filtrando brand='zte'

5. server/src/routes/zte-onts.ts montado en /api/zte-olt:
   GET /:oltId/onts, GET /:oltId/onts/siguiente-id, POST /:oltId/onts,
   DELETE /:oltId/onts/:frame/:slot/:port/:onuId,
   POST /:oltId/onts/:frame/:slot/:port/:onuId/activate|deactivate

6. server/src/routes/zte-profiles.ts: CRUD de /:oltId/vlans,
   /:oltId/tcont-profiles, /:oltId/onu-types + POST
   /:oltId/sync-catalogos (lee show run + show gpon profile tcont + show
   onu-type y hace upsert con ignoreDuplicates para no perder lo ya hecho
   a mano)

7. server/src/routes/zte-sync.ts: POST /:oltId/sync — lee show run,
   extrae ONUs registradas, agrupa por puerto físico (una sesión SSH por
   puerto), por cada una show pon onu information para estado, y si está
   online intenta show pon power attenuation para potencia (si falla,
   deja null, nunca inventa un valor)

8. Frontend: src/views/zte/ZteOltDetailView.vue con pestañas (ONUs, Tipos
   de ONU, Perfiles TCONT, VLANs) en src/components/zte/tabs/, y
   src/views/zte/ZteAdministracionOnuView.vue para una ONU puntual. Agrega
   las rutas en src/router/index.ts siguiendo el patrón de VSOL.

RESTRICCIONES IMPORTANTES:
- Marca explícitamente en comentarios qué comandos vienen confirmados por
  un manual/equipo real y cuáles son sintaxis típica sin verificar — no
  mezclarlos sin distinción.
- Nunca inventar un valor de potencia óptica si el comando de lectura
  falla — dejar null.
- Reutilizar el mismo criterio de manejo de errores SSH que ya existe en
  vsol-client.ts (un comando rechazado no rompe la conexión, solo aparece
  en el texto de salida).

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] `olt_devices.brand` acepta `'zte'` y `getZteCredenciales` filtra correctamente por esa marca
- [ ] Registrar una ONU ejecuta la secuencia completa de 6.4 sin errores contra un equipo real
- [ ] `sync` refleja correctamente las ONUs ya registradas, su estado (`online`/`offline`) y, cuando aplica, su potencia óptica
- [ ] Los catálogos (VLANs, TCONT, tipos de ONU) se pueden crear desde el panel y sincronizar lo que ya existía en el equipo
- [ ] Las operaciones marcadas como "no confirmadas" (6.7) están claramente señaladas en el código, no mezcladas como si fueran igual de confiables que el registro de ONU

## Notas Técnicas

- El manual oficial de la ZTE C620 (con capturas de terminal) fue la fuente de verdad para corregir el direccionamiento de interfaces (`gpon_olt-`/`gpon_onu-`) frente a lo que se había probado primero a mano contra el equipo del cliente — ante un conflicto entre "lo que probó el cliente" y "lo que dice el manual con capturas", se priorizó el manual.
- Este módulo es el más joven de los tres (Huawei, VSOL, ZTE) — por eso todavía no tiene vínculo cliente/contrato ni entra en el health-check automático (ver 6.8). Si se agrega, seguir el patrón ya probado en Huawei (`04-olt-huawei.md`), no inventar uno nuevo.
