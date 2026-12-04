# FASE 8 — TR-069 / GenieACS (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Documenta el esquema y los flujos **reales** del módulo TR-069. Punto clave: este módulo es **vendor-agnóstico** — no le importa si la ONT del cliente está en una OLT Huawei o VSOL, solo le importa el serial del CPE.
>
> **Consolidado 14/10/2026**: fusiona lo real y vigente de `06-tr069-cpe.md` (que ya no existe) — instalación de GenieACS fuera de Docker, el panel "Configurar ACS" con el script de auto-monitoreo, y el detalle de la vista con sus 4 pestañas. Se descartó de `06` el schema en inglés (`service_contract_id`) y las migraciones numeradas `029`/`030` (convención vieja que no coincide con los nombres de migración reales).

---

## Tabla de Contenidos

- [8.0 Arquitectura](#80-arquitectura)
- [8.1 Instalación de GenieACS](#81-instalación-de-genieacs)
- [8.2 Modelo de datos](#82-modelo-de-datos)
- [8.3 El problema del serial (y su solución)](#83-el-problema-del-serial-y-su-solución)
- [8.4 Sincronización con GenieACS](#84-sincronización-con-genieacs)
- [8.5 Vista TR-069 — lista y detalle](#85-vista-tr-069--lista-y-detalle)
- [8.6 Cambios remotos (WiFi, reboot)](#86-cambios-remotos-wifi-reboot)
- [8.7 Consumo de ancho de banda](#87-consumo-de-ancho-de-banda)
- [8.8 Prompt Claude — Crear el módulo completo](#88-prompt-claude--crear-el-módulo-completo)

---

## 8.0 Arquitectura

| Capa | Tecnología |
|------|------------|
| Frontend | `Tr069DevicesView.vue`, `Tr069DeviceDetailView.vue`, `AnchoBandaChart.vue` |
| Backend | Hono — `/api/tr069-devices`, `/api/tr069-sync`, `/api/genieacs`, `/api/genieacs-sync` |
| ACS (servidor TR-069) | **GenieACS** — corre aparte, en Docker (imagen comunitaria `drumsergio/genieacs`, no existe imagen oficial), con su propio MongoDB |
| Base de datos del panel | Supabase (`tr069_devices`, `tr069_performance_metrics`) — es una **caché**, la fuente de verdad de los parámetros CWMP vive en GenieACS |

El backend de Fosmikro nunca habla CWMP directamente con el CPE — siempre pasa por la **NBI (Northbound Interface)** de GenieACS, una API REST interna.

---

## 8.1 Instalación de GenieACS

El `docker-compose.yml` del proyecto (ver `02-instalacion-real.md` §2.5) ya resuelve esto para desarrollo/producción on-prem. Esta sección es la alternativa **sin Docker**, para un servidor donde se prefiera instalar GenieACS directo en el sistema operativo (Ubuntu 22.04/Debian 12, Node.js 18+, MongoDB 4.4-7.x):

| Puerto | Servicio | Descripción |
|---|---|---|
| 7547 | CWMP | Los CPEs se conectan aquí para sus sesiones Inform — debe ser accesible desde la red de los clientes |
| 7557 | NBI API | API REST interna — solo debe ser accesible desde el servidor de Fosmikro |
| 7567 | FS (File Server) | Firmwares y configs |
| 3000 | UI | Interfaz web propia de GenieACS |

```bash
npm install -g genieacs
sudo useradd -r -s /bin/false genieacs
sudo mkdir -p /opt/genieacs /opt/genieacs/ext && sudo chown genieacs /opt/genieacs/ext

cat <<EOF | sudo tee /opt/genieacs/genieacs.env
GENIEACS_CWMP_ACCESS_LOG_FILE=/var/log/genieacs/cwmp-access.log
GENIEACS_NBI_ACCESS_LOG_FILE=/var/log/genieacs/nbi-access.log
GENIEACS_FS_ACCESS_LOG_FILE=/var/log/genieacs/fs-access.log
GENIEACS_UI_ACCESS_LOG_FILE=/var/log/genieacs/ui-access.log
GENIEACS_DEBUG_FILE=/var/log/genieacs/debug.yaml
GENIEACS_EXT_DIR=/opt/genieacs/ext
EOF
sudo mkdir -p /var/log/genieacs && sudo chown genieacs /var/log/genieacs
```

Cuatro servicios systemd (`genieacs-cwmp`, `genieacs-nbi`, `genieacs-fs`, `genieacs-ui`), mismo patrón para los cuatro:

```ini
# /etc/systemd/system/genieacs-cwmp.service
[Unit]
Description=GenieACS CWMP
After=network.target

[Service]
User=genieacs
EnvironmentFile=/opt/genieacs/genieacs.env
ExecStart=/usr/bin/genieacs-cwmp
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now genieacs-cwmp genieacs-nbi genieacs-fs genieacs-ui
```

**Alternativa con PM2** (si el servidor ya usa PM2 para Fosmikro): `pm2 start genieacs-cwmp --name genieacs-cwmp` (y lo mismo para `-nbi`, `-fs`, `-ui`), luego `pm2 save`.

---

## 8.2 Modelo de datos

```sql
create table tr069_devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  genieacs_id text not null unique,   -- formato "OUI-ProductClass-SerialNumber"
  cpe_oui text,
  cpe_product_class text,
  cpe_serial text not null,
  contrato_id uuid references contratos(id) on delete set null,
  notes text,
  updated_at timestamptz not null default now()
);

-- Un contrato solo puede tener UN dispositivo TR-069 vinculado a la vez:
create unique index tr069_devices_contrato_unique
  on tr069_devices (contrato_id) where contrato_id is not null;

create table tr069_performance_metrics (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  tr069_device_id uuid not null references tr069_devices(id) on delete cascade,
  rx_power numeric,
  tx_power numeric,
  uptime integer,
  connection_status text,
  bytes_received bigint,
  bytes_sent bigint,
  collected_at timestamptz not null default now()
);
```

---

## 8.3 El problema del serial (y su solución)

La convención de serial GPON son 16 caracteres hexadecimales: los primeros 4 bytes son el ID del fabricante **en ASCII** (ej. `HWTC`, `ZTEG`), y los siguientes 4 son un número de equipo. La OLT siempre muestra esto como 16 caracteres hex crudos (ej. `5A4B5858C32BEAD8`) — pero cada fabricante de CPE decide por su cuenta cómo lo reporta vía TR-069 (`DeviceInfo.SerialNumber`): algunos lo devuelven igual (todo en hex), otros ya decodificado (`ZKXXC32BEAD8`). Sin resolver esto, buscar "por serial" entre la OLT y GenieACS falla para esos equipos aunque ambos sistemas estén viendo la misma ONT.

**Solución real** (`server/src/lib/ont-serial.ts`, función `candidatosSerialGpon`): genera todas las variantes plausibles del mismo serial (crudo, y decodificado si el prefijo resulta ASCII imprimible) y busca con `.in('cpe_serial', candidatos)` en vez de una igualdad exacta. Esta misma función se reutiliza en Inventario (`11-inventario.md`) para el mismo problema.

---

## 8.4 Sincronización con GenieACS

`POST /api/tr069-sync` (o `genieacs-sync`) recorre los dispositivos reportados por la NBI de GenieACS y hace upsert en `tr069_devices` por `genieacs_id`. El detalle en vivo (`Tr069DeviceDetailView.vue`) sí consulta la NBI directamente para traer valores frescos (SSID actual, IP WAN, estado de conexión) — la tabla de Supabase guarda lo mínimo necesario para vincular con un contrato/ONT, no todo el árbol de parámetros TR-069.

Proxy `/api/genieacs/*` — el frontend nunca llama directo al puerto 7557; todo pasa autenticado por este proxy Hono, que reenvía a la NBI local. El cliente TypeScript (`src/services/genieacs.ts`) expone, entre otras, `listDevices`, `getDevice`, `createTask`, `isTaskPending`, `rebootDevice`, `setWifi`, `listFaults`, `uploadFile`/`firmwareUpgrade`. Comportamiento real de una tarea: si el CPE está conectado en ese momento, GenieACS la aplica enseguida (HTTP 200/204); si no, la deja en cola (HTTP 202 + `taskId`) y el frontend hace *polling* cada 15s con `isTaskPending` hasta confirmarla.

---

## 8.5 Vista TR-069 — lista y detalle

**Lista** (`Tr069DevicesView.vue`) — fusiona dos fuentes: la NBI de GenieACS en vivo (`_lastInform`, IP WAN, SSID) y la caché de Supabase (modelo, contrato vinculado). Si GenieACS está offline, pasa solo a modo caché con un aviso ámbar, en vez de romperse. Estados por antigüedad del último *inform*:

| Estado | Criterio | Color |
|---|---|---|
| Online | menos de 48 h | Verde |
| Sin inform | entre 48 h y 30 días | Ámbar |
| Offline | más de 30 días | Gris |

Desde la lista, el panel **"Configurar ACS"** instala en GenieACS la *provision* y el *preset* `auto-monitor`, que ordenan a cada CPE reportar sus parámetros clave en cada *inform* (fabricante, modelo, serial, firmware, uptime, IP WAN, estado de conexión, SSID, canal — un `declare()` por parámetro).

**Detalle** (`Tr069DeviceDetailView.vue`), 4 pestañas:
1. **Información** — fabricante, modelo, serial, firmware/hardware, uptime, ID GenieACS, último *inform*, intervalo de *inform*.
2. **WAN** — detecta automáticamente PPPoE o IP/DHCP (PPPoE tiene prioridad, porque en FTTH la `WANIPConnection` es solo la interfaz subyacente); IP, gateway, DNS, MAC, usuario PPPoE.
3. **WiFi/LAN** — detecta múltiples radios (2.4/5 GHz); SSID, canal, cifrado, con formulario de edición y *polling* de 15s para confirmar.
4. **Faults** — errores reportados por GenieACS para ese dispositivo.

Acciones del panel: actualizar parámetros (fuerza sesión TR-069 inmediata), reiniciar (reboot RPC), actualizar firmware (modal con dos pestañas: elegir uno ya subido al ACS, o subir uno nuevo).

---

## 8.6 Cambios remotos (WiFi, reboot)

Todos los cambios (SSID, clave WiFi, reboot) se hacen con `SetParameterValues` / `Reboot` de CWMP, invocados vía la NBI de GenieACS, nunca directo al CPE. GenieACS encola la tarea y la aplica:

- Inmediatamente si el CPE es alcanzable por *connection-request* (requiere que el router no esté detrás de un NAT/firewall que bloquee la conexión entrante desde el servidor).
- En su próximo *periodic inform* si no lo es (por defecto, hasta 24h — configurable en `olt_line_profiles.inform_interval` cuando el push viene desde Huawei, ver `04-olt-huawei.md`).

Esto es exactamente lo que usa el bot de WhatsApp para el flujo de "cambiar WiFi" (`13-whatsapp.md`).

> Para que un ONT empiece a mandar *Inform* a GenieACS, la OLT Huawei tiene que tenerlo configurado en su `ont-lineprofile` (comando CLI real `tr069-server enable/acs-url/...`) — el comando completo vive en `04-olt-huawei.md`, sección de Line Profiles, junto al resto de la configuración de ese perfil.
>
> La app móvil fsMk (técnico en campo) tiene una vista TR-069 reducida sobre esta misma API — lista + 4 pestañas simplificadas, con un criterio de "online" más estricto (10 min en vez de 48h). Fuera del alcance de este documento (es del proyecto fsMk, no de fosmikro web).

---

## 8.7 Consumo de ancho de banda

Job `server/src/jobs/tr069-bandwidth-poll.ts`, cada 1 minuto: para cada `tr069_devices`, hace un *connection-request* + refresca `bytes_received`/`bytes_sent` (bytes acumulados WAN) desde GenieACS, inserta una fila en `tr069_performance_metrics`. La tasa (Mbps) se calcula al leer, no al guardar:

```typescript
const deltaS = (t2 - t1) / 1000
const deltaRx = curr.bytes_received - prev.bytes_received
if (deltaRx < 0) continue          // contador reiniciado, no una tasa negativa real
const down_mbps = (deltaRx * 8) / deltaS / 1_000_000
```

Se conserva 1 mes de historial, podado cada 30 ciclos del job (no en cada corrida).

---

## 8.8 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- BD: Supabase con RLS por tenant_id
- Ya existe: contratos

Implementa el módulo TR-069 integrado con GenieACS como ACS externo
(NO implementes tu propio servidor CWMP — GenieACS corre aparte, vía Docker,
imagen comunitaria "drumsergio/genieacs" con MongoDB):

1. docker-compose.yml: servicios mongodb (mongo:6) y genieacs
   (drumsergio/genieacs, puertos 7547 CWMP / 7557 NBI / 7567 FS / 3001 UI
   mapeado desde 3000 interno para no chocar con el backend).

2. Migración SQL:
   - tr069_devices: tenant_id, genieacs_id (unique, formato
     "OUI-ProductClass-SerialNumber"), cpe_oui, cpe_product_class,
     cpe_serial not null, contrato_id (FK contratos, on delete set null,
     ÍNDICE ÚNICO parcial where contrato_id is not null — un contrato solo
     puede tener un dispositivo TR-069), notes, updated_at con trigger
   - tr069_performance_metrics: tenant_id, tr069_device_id FK cascade,
     rx_power, tx_power, uptime, connection_status, bytes_received bigint,
     bytes_sent bigint, collected_at
   - RLS estándar en ambas

3. server/src/lib/ont-serial.ts:
   - función candidatosSerialGpon(serialOlt): si el serial son 16 hex,
     decodifica los primeros 4 bytes como ASCII si son imprimibles
     (0x20-0x7e) y genera esa variante además del original crudo; devuelve
     un array de candidatos para usar con .in('cpe_serial', candidatos) en
     vez de una igualdad exacta

4. server/src/routes/genieacs.ts: cliente delgado de la NBI de GenieACS
   (fetch a http://localhost:7557/devices, /tasks, etc.)

5. server/src/routes/tr069-sync.ts: POST que recorre los devices de la NBI
   y hace upsert en tr069_devices por genieacs_id

6. server/src/routes/tr069-devices.ts:
   - GET /api/tr069-devices, GET /:id (con datos en vivo desde la NBI)
   - GET /by-serial/:serial → usa candidatosSerialGpon para buscar,
     responde 404 si no hay gestión TR-069 vinculada (el frontend debe
     dejar ese espacio vacío, sin mostrar error)
   - POST /:id/wifi { ssid?, password? } → SetParameterValues vía NBI
   - POST /:id/reboot → Reboot vía NBI
   - GET /:id/bandwidth-history?rango=30m|1h|1d|1w → calcula tasas Mbps
     a partir de tr069_performance_metrics (ver algoritmo de deltas abajo)

7. server/src/jobs/tr069-bandwidth-poll.ts: cada 1 minuto, para cada
   tr069_devices, refresca bytes WAN vía NBI e inserta una fila en
   tr069_performance_metrics. Poda el historial mayor a 30 días cada 30
   ciclos (no en cada corrida).

8. Algoritmo de cálculo de tasa (en la ruta bandwidth-history, NO al
   guardar la muestra):
   - Para cada par de muestras consecutivas: deltaS = diferencia de tiempo
     en segundos; deltaBytes = diferencia de bytes
   - Si deltaBytes < 0 (el contador se reinició, ej. CPE rebooteado),
     descarta ese intervalo — NO lo muestres como un pico negativo
   - Mbps = (deltaBytes * 8) / deltaS / 1_000_000
   - Agrupa en buckets de tiempo fijo según el rango pedido (1 min para
     30m/1h, 15 min para 1d, 2h para 1w) para no mandar miles de puntos

9. src/components/olt/AnchoBandaChart.vue: gráfico SVG simple (sin
   librerías de charts), líneas de bajada/subida, selector de rango,
   se refresca solo cada 60s.

10. src/views/tr069/Tr069DevicesView.vue, Tr069DeviceDetailView.vue

RESTRICCIONES IMPORTANTES:
- Nunca implementes tu propio servidor CWMP — todo pasa por la NBI de
  GenieACS, que corre como servicio aparte.
- Todas las búsquedas por serial deben usar candidatosSerialGpon, nunca una
  igualdad exacta contra cpe_serial.
- La tasa de ancho de banda se calcula al leer, nunca se guarda una tasa en
  la base de datos — solo bytes acumulados crudos.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] Buscar por serial encuentra el dispositivo aunque el CPE reporte el prefijo del fabricante ya decodificado a ASCII
- [ ] Un contrato nunca puede tener dos `tr069_devices` vinculados a la vez (probar el índice único parcial)
- [ ] Un reinicio del CPE (contador de bytes en 0) no genera un pico de "Mbps negativos" en el gráfico
- [ ] El historial de `tr069_performance_metrics` no crece indefinidamente (se poda pasados 30 días)
- [ ] `GET /by-serial/:serial` responde 404 limpio (no 500) cuando no hay gestión TR-069, y el frontend no muestra error por eso

## Notas Técnicas

- GenieACS es la única pieza de infraestructura de este módulo que **no** corre dentro del mismo proceso Node del resto de Fosmikro — es un servicio aparte con su propia base de datos (MongoDB). El panel solo le habla por HTTP (NBI).
- `candidatosSerialGpon` es la pieza de código más reutilizada entre módulos: TR-069 (este), Inventario (`11-inventario.md`) y el vínculo Huawei↔contrato (`04-olt-huawei.md`) la llaman igual.
