# FASE 4 — OLT Huawei (esquema y comandos reales)

## ISP Manager Fosmikro — Curso de Desarrollo

> Este módulo documenta la implementación **real** de OLT Huawei en Fosmikro/GOATISP: `olt_devices` con columna `brand`, los comandos SSH reales que se ejecutan, y el patrón de vínculo con contrato/TR-069.
>
> **Consolidado 14/10/2026**: fusiona todo lo real y vigente de `04-administracion-olt.md` (que ya no existe; `05-gestion-ont.md` también se eliminó — describía un esquema distinto, `service_contracts.olt_serial`, que nunca se construyó así, sin contenido real verificado que preservar) — pese al título genérico, su contenido de comandos era 100% CLI Huawei (no aplica a V-SOL/ZTE, que tienen su propio CLI en `05-olt-vsol.md`/`06-olt-zte.md`). Se descartó de `04` la arquitectura de "un solo endpoint `/api/olt-ssh` con comando crudo" — la real es una sesión de shell interactiva reutilizada, con endpoints específicos por operación (ver 4.2).

---

## Tabla de Contenidos

- [4.0 Arquitectura](#40-arquitectura)
- [4.1 Modelo de datos](#41-modelo-de-datos)
- [4.2 El cliente SSH y sus reglas](#42-el-cliente-ssh-y-sus-reglas)
- [4.3 OLT Cards](#43-olt-cards)
- [4.4 PON Ports](#44-pon-ports)
- [4.5 Uplink Ports](#45-uplink-ports)
- [4.6 Perfiles y VLANs](#46-perfiles-y-vlans)
- [4.7 Registrar una ONT](#47-registrar-una-ont)
- [4.8 Administración de una ONT](#48-administración-de-una-ont)
- [4.9 Vínculo con contrato y con TR-069](#49-vínculo-con-contrato-y-con-tr-069)
- [4.10 Salud del equipo (job automático)](#410-salud-del-equipo-job-automático)
- [4.11 Consumo de ancho de banda](#411-consumo-de-ancho-de-banda)
- [4.12 Backup de configuración](#412-backup-de-configuración)
- [4.13 Tiempos de respuesta esperados](#413-tiempos-de-respuesta-esperados)
- [4.14 Prompt Claude — Crear el módulo completo](#414-prompt-claude--crear-el-módulo-completo)

---

## 4.0 Arquitectura

| Capa | Tecnología |
|------|------------|
| Frontend | Vue 3 + Pinia — `OltDevicesView.vue`, `OltDetailView.vue`, `AdministracionOntView.vue` |
| Backend | Hono — `/api/olt-devices`, `/api/olt`, `/api/olt-network`, `/api/olt-vlans`, `/api/olt-speed-profiles`, `/api/olt-line-profiles`, `/api/olt-backups` |
| Conexión al equipo | `ssh2` — sesión interactiva de shell, no comandos sueltos |
| Base de datos | Supabase (`olt_devices`, `olt_ont_inventory`, `olt_vlans`, `olt_speed_profiles`, `olt_line_profiles`, `olt_backups`) |

**Decisión clave:** `olt_devices` es la **misma tabla** que usa VSOL (ver `05-olt-vsol.md`), distinguida por la columna `brand`. Este documento cubre solo el camino `brand = 'huawei'`.

---

## 4.1 Modelo de datos

```sql
create table olt_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  nombre text not null,
  host text not null,
  brand text not null default 'huawei' check (brand in ('huawei','vsol')),
  ssh_port integer not null default 22,
  username text not null,
  password text not null,
  zona text,
  -- salud, llenada por el job (ver 4.7):
  cpu_percent integer,
  memoria_percent integer,
  temperatura_c numeric,
  uptime_texto text,
  firmware_version text,
  last_test_ok boolean,
  last_test_at timestamptz
);

create table olt_ont_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  frame integer not null,
  slot integer not null,
  port integer not null,
  ont_id integer not null,
  serial text,
  descripcion text,
  run_state text,
  tipo text,
  distancia_m numeric,
  rx_power_dbm numeric,
  tx_power_dbm numeric,
  olt_rx_power_dbm numeric,  -- potencia vista desde la propia OLT (distinta de rx_power_dbm)
  ultima_conexion text,
  actualizado_at timestamptz not null default now(),
  unique (olt_id, frame, slot, port, ont_id)
);
```

`olt_vlans`, `olt_speed_profiles`, `olt_line_profiles` y `olt_backups` son catálogos/caché aparte — esquema completo en 4.6 y 4.12.

---

## 4.2 El cliente SSH y sus reglas

`server/src/ssh/huawei-client.ts` abre **una sola sesión de shell interactiva** por operación (no una conexión por comando) y va enviando comandos en secuencia, leyendo el buffer hasta detectar el prompt de vuelta. Reglas aprendidas trabajando contra el equipo real:

- El buffer se limpia de ruido (mensajes de log espontáneos del equipo) **antes** de intentar detectar el prompt — si no, un mensaje asíncrono a mitad de sesión rompe la detección y produce timeouts falsos.
- Nunca se manda un comando completo seguido de `?` para "ver ayuda" salvo que sea exactamente lo que se quiere ejecutar — en el CLI real, un comando completo + `?` a veces **lo ejecuta**, no solo muestra ayuda.
- Toda sesión tiene un timeout duro — un comando que nunca hace match con el prompt no debe colgar la petición HTTP indefinidamente.

---

## 4.3 OLT Cards

Tarjetas físicas (boards/slots) instaladas en el chasis — en la MA5800 cada slot puede alojar tarjetas de línea PON (GPBD, GPHF) o de control (SCUN, PRTE).

```
display board 0
```

El `0` es el número de frame (chasis) — en una OLT con un solo chasis siempre es `0`. Salida cruda típica:

```
BRD  Type         Status          SubType  SubStatus  Online/Offline
0    --            --              --       --         --
1    SCUN          Active_normal   --       --         --
4    GPBH          Normal          --       --         --
```

Badge de color por estado en el frontend: `Active_normal` verde, `Normal` azul, `--` (vacío) gris, `Failed` rojo.

---

## 4.4 PON Ports

Puertos PON de una tarjeta específica — cada uno conecta físicamente las fibras que llegan a los domicilios (vía splitters).

```
display port state 0/X
```

Donde `X` es el slot de la tarjeta (ej. `0/4`). Salida cruda:

```
F/S/P   AdminState  OperState  Loopback  Desc
0/4/0   up          up         --        Puerto-Sector-Norte
0/4/2   up          down       --        --
0/4/3   down        down       --        --
```

Indicadores: `up/up` verde (puerto activo con tráfico), `up/down` amarillo (habilitado pero sin señal óptica), `down/down` rojo (administrativamente apagado).

---

## 4.5 Uplink Ports

Puertos Ethernet/fibra de alta capacidad hacia el núcleo de la red — monitorear su estado es crítico para saber si la OLT tiene salida a internet.

```
display interface GigabitEthernet brief
display interface XGigabitEthernet brief   # para puertos de 10G
```

```
Interface                   PHY   Protocol InUti OutUti   inErr  outErr
GigabitEthernet 0/9/0       up    up       0.01% 0.02%    0      0
XGigabitEthernet 0/10/0     up    up       12%   8%       0      0
```

---

## 4.6 Perfiles y VLANs

Antes de poder registrar una ONT hace falta, en la OLT: un `ont-lineprofile` (TCONT/GEM), un `ont-srvprofile` (puertos ETH/POTS/CATV), y una VLAN de servicio. El panel refleja esto con 3 pantallas (`OltLineProfilesTab`, catálogo de `ont_models`, `OltVlansTab`) que hacen **CRUD real contra la OLT** (no solo contra la base de datos) — cada alta/baja ejecuta el comando correspondiente por SSH y luego actualiza la caché en Supabase.

**VLANs** (`olt_vlans` — `vlan_id` 1-4094, único por OLT): tipo `smart` (traducción N:1), `standard` (IEEE 802.1Q), o `mux` (1:1, cada ONU en su propia VLAN).

**Speed Profiles** (`olt_speed_profiles` — `upstream_kbps`, `downstream_kbps`, `prioridad` QoS 0-7): el plan comercial aplicado al provisionar. Ejemplos típicos de un ISP:

| Nombre | Downstream | Upstream | Prioridad |
|---|---|---|---|
| Plan-10M | 10,240 kbps | 5,120 kbps | 0 |
| Plan-50M | 51,200 kbps | 25,600 kbps | 1 |
| Plan-100M | 102,400 kbps | 51,200 kbps | 2 |

Al registrar una ONT, el backend arma el comando de provisión con los kbps del perfil elegido:

```
ont-srvprofile gpon profile-id <ID> profile-name "<NOMBRE>"
tcont 1 dba-profile-id <DBA_ID>
gem add 1 eth tcont 1
commit
```

**Line Profiles** (`olt_line_profiles` — `acs_url`, `acs_username`, `acs_password`, `periodic_inform`, `inform_interval`): la configuración TR-069/CWMP que la OLT empuja a la ONT por OMCI al provisionarla, para que empiece a reportarse a GenieACS (ver `08-tr069-genieacs.md`) sin acceso físico al domicilio del cliente. Comando CLI real dentro de un `ont-lineprofile`:

```
ont-lineprofile gpon profile-id 10 profile-name "TR069-FTTH"
  tr069-server enable
  tr069-server acs-url http://TU_IP_PUBLICA:7547
  tr069-server acs-username admin
  tr069-server acs-password tu_password
  tr069-server periodic-inform enable
  tr069-server periodic-inform interval 300
commit
```

---

## 4.7 Registrar una ONT

Comando real ejecutado dentro de `interface gpon frame/slot`:

```
ont add <port> <ont-id> sn-auth <SERIAL> omci ont-lineprofile-id <LP> ont-srvprofile-id <SP> desc <DESCRIPCION>
service-port <ID> vlan <VLAN> gpon <frame>/<slot>/<port> ont <ont-id> gemport 1 multi-service user-vlan <VLAN> tag-transform translate
```

El backend:

1. Calcula el siguiente `ont-id` libre en ese puerto (consulta `olt_ont_inventory`, no la OLT en vivo).
2. Ejecuta el registro por SSH.
3. Si la respuesta no contiene un error conocido, hace upsert en `olt_ont_inventory`.
4. Si el formulario incluyó un `contratoId`, además llama al servicio de vínculo (ver 4.6).

---

## 4.8 Administración de una ONT

Pantalla `AdministracionOntView.vue` — la vista más completa del sistema, con estas secciones:

- **Potencia óptica**: dos orígenes reales y distintos — `rx_power_dbm`/`tx_power_dbm` (lo que la propia ONT reporta) y `olt_rx_power_dbm` ("Potencia vista desde la OLT", lo que mide el receptor de la propia OLT). Se muestran ambos porque pueden divergir y cada uno diagnostica un problema distinto (fibra vs. transceptor de la ONT).
- **Configuración en la OLT**: perfil de línea, perfil de servicio, VLAN — de solo lectura aquí, se cambian dando de baja y re-registrando.
- **Gestión TR-069**: si esta ONT tiene un `tr069_devices` vinculado (ver `08-tr069-genieacs.md`), muestra fabricante, firmware, IP WAN, SSID de ambas bandas, y un gráfico de consumo de ancho de banda (`AnchoBandaChart.vue`).
- **Cliente/contrato vinculado**: selects de cliente→contrato con botón para vincular/quitar.
- **Acciones**: activar, desactivar, eliminar (con confirmación, borra también el `service-port`).

---

## 4.9 Vínculo con contrato y con TR-069

`POST /api/olt/:oltId/onts/:frame/:slot/:port/:ontId/contrato { contratoId }`:

1. Si el contrato ya tenía otra ONT vinculada, la desvincula primero (nunca dos contratos apuntando a la misma posición).
2. Guarda la posición física en las 5 columnas de `contratos` (ver `03-clientes-contratos.md`).
3. Busca si ya existe un `tr069_devices` con ese mismo serial (probando también las variantes de codificación del serial — ver `candidatosSerialGpon` en `08-tr069-genieacs.md`) y, si existe, lo vincula también al contrato.

---

## 4.10 Salud del equipo (job automático)

Un job en `server/src/jobs/olt-health-check.ts` recorre **solo** `olt_devices` con `brand = 'huawei'` (filtro obligatorio — mandarle estos comandos a una fila VSOL rompe la conexión) cada minuto, pidiendo por SSH: CPU, memoria, temperatura, uptime y versión de firmware, y actualiza las columnas correspondientes de `olt_devices`. El panel nunca consulta esto en vivo al abrir la pantalla — siempre lee el último valor cacheado.

---

## 4.11 Consumo de ancho de banda

Para una ONT Huawei, el ancho de banda **no se mide en la OLT** — se mide en el CPE del cliente vía TR-069 (bytes WAN acumulados), en un job aparte (ver `08-tr069-genieacs.md`, sección de bandwidth). La OLT solo aporta la señal óptica y el estado.

---

## 4.12 Backup de configuración

Descarga la configuración completa de la OLT por SSH y la guarda en Supabase (`olt_backups`: `contenido` texto plano, `tamaño_kb`, `creado_por`) — para poder recuperarla ante un fallo de hardware o una configuración incorrecta.

```
display current-configuration
```

En equipos grandes puede superar 500KB de texto; la paginación Huawei (`---- More ( Press Q to break ) ----` cada 24 líneas) se limpia con una regex antes de guardar, o se evita pidiendo el comando con `| no-more` al final cuando la OLT lo admite. Flujo: pedir backup → SSH → limpiar paginación → calcular tamaño → insertar en `olt_backups` → confirmar con timestamp y tamaño en el frontend. La descarga se sirve como archivo `.txt` (`Content-Disposition: attachment`).

---

## 4.13 Tiempos de respuesta esperados

| Operación | Tiempo típico |
|---|---|
| Test de conectividad SSH | 100 - 400 ms |
| `display board 0` | 200 - 800 ms |
| `display port state 0/X` | 300 - 1,000 ms |
| `display current-configuration` (backup) | 5,000 - 30,000 ms |

---

## 4.14 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- Frontend: src/views/, src/stores/, src/components/
- BD: Supabase con RLS por tenant_id
- Ya existen: clientes, contratos (con columnas olt_device_id/olt_frame/
  olt_slot/olt_port/olt_ont_id), tr069_devices

Implementa el módulo de OLT Huawei con SSH real (librería ssh2):

1. Migración SQL: olt_devices (tenant_id, nombre, host, brand check
   ('huawei','vsol') default 'huawei', ssh_port default 22, username,
   password, zona, cpu_percent, memoria_percent, temperatura_c, uptime_texto,
   firmware_version, last_test_ok, last_test_at). olt_ont_inventory
   (tenant_id, olt_id FK, frame, slot, port, ont_id, serial, descripcion,
   run_state, tipo, distancia_m, rx_power_dbm, tx_power_dbm,
   olt_rx_power_dbm, ultima_conexion, actualizado_at, unique(olt_id, frame,
   slot, port, ont_id)). olt_vlans, olt_speed_profiles, olt_line_profiles,
   olt_backups como catálogos con tenant_id + RLS.

2. server/src/ssh/huawei-client.ts:
   - Abre UNA sesión de shell interactiva por operación (Client de ssh2 +
     .shell()), envía comandos en secuencia y detecta el prompt de vuelta
     con una regex sobre el buffer acumulado
   - Limpia el buffer de líneas de log espontáneas del equipo ANTES de
     evaluar si llegó al prompt (si no, un mensaje asíncrono a mitad de
     sesión rompe la detección y produce timeouts falsos)
   - Timeout duro configurable, nunca deja la sesión colgada
   - Nunca envía un comando completo seguido de "?" salvo que sea
     exactamente lo que se quiere ejecutar (en este CLI, a veces SÍ se
     ejecuta en vez de solo mostrar ayuda)

3. server/src/routes/olt-devices.ts: CRUD de olt_devices + POST /:id/test
   (abre sesión SSH de prueba) + GET /:id/config-actual (display
   current-configuration)

4. server/src/routes/olt-onts.ts:
   - GET  /:oltId/onts/:frame/:slot  → lista ONTs de ese puerto (desde caché)
   - POST /:oltId/onts  → registra: "ont add" + "service-port", con
     ont-lineprofile-id/ont-srvprofile-id resueltos del formulario;
     acepta contratoId opcional para vincular en el mismo paso
   - GET/POST /:oltId/onts/:frame/:slot/:port/:ontId/contrato  → ver/cambiar
     el contrato vinculado (desvincula el contrato previo si aplica, y
     busca un tr069_devices con el mismo serial para vincularlo también)
   - POST /:oltId/onts/.../activate | deactivate | DELETE

5. server/src/routes/olt-network.ts, olt-vlans.ts, olt-speed-profiles.ts,
   olt-line-profiles.ts, olt-backups.ts: CRUD real contra la OLT (cada
   alta/baja ejecuta el comando SSH correspondiente y refresca la caché)

6. server/src/jobs/olt-health-check.ts: cada 1 minuto, SOLO sobre
   olt_devices donde brand='huawei' (filtro obligatorio), pide CPU/memoria/
   temperatura/uptime/firmware por SSH y actualiza esas columnas.

7. src/views/olt/OltDevicesView.vue, OltDetailView.vue (tabs: ONTs, Puertos
   GPON, Uplinks, VLANs, Modelos ONT, Perfiles de línea, Speed profiles),
   AdministracionOntView.vue (potencia óptica con AMBOS orígenes —
   rx_power_dbm/tx_power_dbm de la ONT Y olt_rx_power_dbm de la OLT—,
   configuración en la OLT, sección Gestión TR-069 condicionada a que exista
   un tr069_devices vinculado, selects cliente→contrato, acciones
   activar/desactivar/eliminar)

RESTRICCIONES IMPORTANTES:
- El job de salud NUNCA debe correr sobre filas brand='vsol' — filtra
  explícitamente por brand en cada query del job.
- Todos los comandos SSH van en una sola sesión de shell por operación, no
  conexiones sueltas por comando.
- La contraseña de la OLT nunca se expone al frontend — solo el backend
  (service role) la lee de Supabase.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] El health-check job filtra explícitamente `brand='huawei'`
- [ ] Registrar una ONT calcula el `ont-id` libre desde la caché, no desde la OLT en vivo
- [ ] Eliminar una ONT borra también su `service-port`
- [ ] Vincular un contrato desvincula automáticamente cualquier vínculo previo de ese contrato
- [ ] La pantalla de Administración ONT muestra `rx_power_dbm` Y `olt_rx_power_dbm` como valores distintos
- [ ] Ningún timeout de SSH deja la petición HTTP colgada indefinidamente

## Notas Técnicas

- `olt_rx_power_dbm` (potencia vista desde la OLT) es un dato que **solo Huawei** reporta con esta semántica distinta a la de la propia ONT — al construir el equivalente VSOL (ver `05-olt-vsol.md`) hay que documentar explícitamente que ahí ambos valores vienen de la misma medición.
- El vínculo con TR-069 al registrar/vincular una ONT es "best effort": si no hay un `tr069_devices` con ese serial todavía (el CPE no ha hecho *inform* a GenieACS), simplemente no se vincula nada — no es un error.
