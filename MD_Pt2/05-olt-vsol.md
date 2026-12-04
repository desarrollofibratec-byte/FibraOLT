# FASE 5 — OLT V-SOL (misma tabla, otro protocolo)

## ISP Manager Fosmikro — Curso de Desarrollo

> Módulo construido **después** del de Huawei, replicando la misma experiencia de usuario pero traducida a los comandos reales de V-SOL — y con una decisión de arquitectura importante: comparte tabla con Huawei en vez de vivir aparte.

---

## Tabla de Contenidos

- [5.0 Arquitectura y la decisión de unificar](#50-arquitectura-y-la-decisión-de-unificar)
- [5.1 Modelo de datos](#51-modelo-de-datos)
- [5.2 El cliente SSH V-SOL](#52-el-cliente-ssh-v-sol)
- [5.3 SNMP: estado y tráfico en tiempo real](#53-snmp-estado-y-tráfico-en-tiempo-real)
- [5.4 Registrar una ONU](#54-registrar-una-onu)
- [5.5 Administración de una ONU](#55-administración-de-una-onu)
- [5.6 Lo que V-SOL NO puede hacer (y cómo se documentó)](#56-lo-que-v-sol-no-puede-hacer-y-cómo-se-documentó)
- [5.7 Prompt Claude — Crear el módulo completo](#57-prompt-claude--crear-el-módulo-completo)

---

## 5.0 Arquitectura y la decisión de unificar

**Primera versión (descartada):** una tabla `vsol_olt_devices` completamente aparte de `olt_devices`, con su propia pantalla, su propia entrada de menú. Funcionaba, pero duplicaba toda la capa de "lista de OLT" y obligaba a mantener dos flujos de alta idénticos.

**Versión real, actual:** VSOL vive en la **misma tabla** `olt_devices` que Huawei, distinguida por `brand = 'vsol'`. Una migración de unificación (`vsol_unificar_olt_devices`) migró las filas existentes preservando su `id`, repuntó las foreign keys de los catálogos VSOL hacia `olt_devices`, y borró la tabla vieja. El selector de marca en el formulario de alta de OLT (`huawei` / `vsol`) es lo único que cambia qué protocolo de comandos usa el sistema.

| Capa | Tecnología |
|------|------------|
| Frontend | `VsolOltDetailView.vue`, `VsolAdministracionOnuView.vue` (misma estructura de tabs que Huawei) |
| Backend | Hono — todo bajo `/api/vsol-olt/*` |
| Conexión al equipo | `ssh2` (CLI propio) + `net-snmp` (estado/tráfico) |
| Base de datos | `olt_devices` (compartida) + `vsol_*_profiles`, `vsol_vlans`, `vsol_ont_inventory`, `vsol_ont_bandwidth_history` |

---

## 5.1 Modelo de datos

```sql
-- olt_devices es la MISMA tabla de 04-olt-huawei.md — VSOL solo agrega columnas SNMP:
alter table olt_devices
  add column snmp_community text not null default 'public',
  add column snmp_version text not null default '2c' check (snmp_version in ('1','2c'));

create table vsol_dba_profiles (       -- "traffic table" (ancho de banda)
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  profile_id integer not null,
  nombre text not null,
  tipo integer not null default 4,
  maximo_kbps integer not null,
  unique (olt_id, profile_id)
);

create table vsol_onu_profiles (       -- modelo/tipo de ONU
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  profile_id integer not null,
  nombre text not null,
  puertos_eth integer not null default 1,
  unique (olt_id, profile_id)
);

create table vsol_srv_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  profile_id integer not null,
  nombre text not null,
  vlan_id integer not null,
  prioridad integer not null default 0,
  unique (olt_id, profile_id)
);

create table vsol_line_profiles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  profile_id integer not null,
  nombre text not null,
  dba_profile_id uuid references vsol_dba_profiles(id) on delete set null,
  vlan_id integer not null,
  unique (olt_id, profile_id)
);

create table vsol_vlans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  vlan_id integer not null check (vlan_id between 1 and 4094),
  nombre text not null,
  unique (olt_id, vlan_id)
);

create table vsol_ont_inventory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  port integer not null,
  onu_id integer not null,
  serial text not null,
  descripcion text,
  onu_profile_id uuid references vsol_onu_profiles(id) on delete set null,
  dba_profile_id uuid references vsol_dba_profiles(id) on delete set null,
  vlan_id integer,
  modelo_id uuid references ont_models(id) on delete set null,
  run_state text,
  rx_power_dbm numeric,
  tx_power_dbm numeric,
  actualizado_at timestamptz not null default now(),
  unique (olt_id, port, onu_id)
);

create table vsol_ont_bandwidth_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  port integer not null,
  onu_id integer not null,
  bytes_in bigint not null,
  bytes_out bigint not null,
  collected_at timestamptz not null default now()
);
```

`ont_models` (catálogo de modelos físicos) **se reutiliza tal cual** del módulo Huawei — no se duplica.

---

## 5.2 El cliente SSH V-SOL

`server/src/ssh/vsol-client.ts` — CLI distinto al de Huawei (estilo Cisco/Zebra: `enable` con contraseña aparte, `configure terminal`), con las mismas reglas de robustez que Huawei más una propia:

- El equipo emite de forma **espontánea y asíncrona** una línea de ruido tipo `User Login... Logined from ...` en cualquier momento de la sesión, no solo al conectar. Si no se filtra antes de buscar el prompt, rompe la detección y produce timeouts falsos — mismo síntoma que en Huawei pero causa distinta.
- Mismo cuidado con `?`: escribir un comando completo seguido de `?` puede ejecutarlo en vez de solo mostrar ayuda.

---

## 5.3 SNMP: estado y tráfico en tiempo real

A diferencia de Huawei (todo por SSH), V-SOL expone estado y contadores de tráfico también por **SNMP** (`net-snmp`, comunidad/versión configurables por OLT — ver columnas `snmp_community`/`snmp_version` arriba). Cada ONU aparece como su propia interfaz `GPON0<puerto>ONU<id>` en la tabla estándar `ifTable`.

**Dos bugs reales de la librería, no opcionales de resolver:**

1. `session.walk()` **no respeta el límite del subárbol** pedido — sigue recorriendo el resto del MIB hasta agotar el timeout. Usar `session.subtree()` en su lugar, que sí se detiene correctamente.
2. En algún punto de la tabla, el equipo devuelve un valor mal formado que la librería interpreta como `IpAddress` y dispara un `error` asíncrono no relacionado con los datos — sin un `session.on('error', () => {})`, esto tumba el proceso.

SNMP se usa para: estado online/offline de cada ONU (columna `ifOperStatus`), uptime de la OLT, y contadores `ifInOctets`/`ifOutOctets` por ONU (para el gráfico de ancho de banda — ver 5.5).

---

## 5.4 Registrar una ONU

Mismo concepto que Huawei, sintaxis distinta, ejecutado dentro de `interface gpon 0/<puerto>`:

```
onu add <onu-id> sn <SERIAL> onu-profile-id <perfil ONU> dba-profile-id <perfil DBA> desc <DESCRIPCION>
```

seguido de la configuración de VLAN de servicio sobre esa misma ONU. El backend calcula el siguiente `onu-id` libre igual que Huawei (desde la caché, nunca en vivo).

> Los comandos de eliminar y cambiar estado (`comandoEliminarOnu`, `comandoCambiarEstadoOnu`) están tomados de la ayuda interactiva del equipo pero **no verificados end-to-end** contra hardware real en producción — verificarlos antes de confiar en ellos ciegamente.

---

## 5.5 Administración de una ONU

`VsolAdministracionOnuView.vue` replica la estructura de la pantalla equivalente de Huawei, con las adaptaciones reales del hardware:

- **Potencia óptica**: en este equipo, Rx/Tx **ya se consultan desde la propia OLT** (`show onu optical-info`) — no hay, como en Huawei, dos orígenes distintos. La caja "Potencia vista desde la OLT" se muestra igual por consistencia visual, pero es la misma medición.
- **Consumo de ancho de banda**: vía los contadores SNMP de la interfaz GPON de esa ONU (no TR-069, salvo que el CPE también reporte a GenieACS). Un job propio (`vsol-bandwidth-poll.ts`) guarda una muestra por minuto en `vsol_ont_bandwidth_history`; la tasa (Mbps) se calcula al leer, como diferencia entre dos muestras consecutivas, descartando un delta negativo (contador reiniciado) en vez de mostrarlo como pico.
- **Gestión TR-069**: sección idéntica a la de Huawei — es vendor-agnóstica, indexada por serial del CPE, funciona igual sin código adicional.
- **Modelo detectado**: el modelo real reportado por la ONU (vía OMCI) se cruza contra `ont_models` igual que en Huawei (`resolverModeloId`).

---

## 5.6 Lo que V-SOL NO puede hacer (y cómo se documentó)

Dos limitaciones reales de este hardware, confirmadas exhaustivamente (no asumidas):

1. **Sin CPU/memoria/temperatura.** Probado tanto por CLI (`show cpu`, `show memory`, `show environment` → todos responden "% Unknown command.") como por SNMP (recorrido completo de la rama privada del fabricante — no existe el OID). El panel muestra estos indicadores como "—" con un comentario explícito en el código, en vez de inventar un valor o esconder el campo silenciosamente.
2. **Sin push de TR-069 desde la OLT.** Huawei puede empujar el perfil de ACS directamente al registrar una ONT (`ont tr069-server-profile`); V-SOL no tiene ese mecanismo en su CLI. Cada CPE debe apuntar a GenieACS configurado manualmente. Una vez que lo hace, el resto del flujo TR-069 es idéntico entre ambas marcas.

---

## 5.7 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Ya existe el módulo OLT Huawei completo (olt_devices con brand check
  ('huawei','vsol'), ont_models, el patrón de health-check job, TR-069)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- BD: Supabase con RLS por tenant_id

Implementa el soporte para OLT V-SOL, REUTILIZANDO olt_devices (no crear
una tabla aparte) y ont_models (no duplicar el catálogo de modelos):

1. Migración SQL:
   - alter table olt_devices: agregar snmp_community text default 'public',
     snmp_version text check ('1','2c') default '2c'
   - vsol_dba_profiles, vsol_onu_profiles, vsol_srv_profiles,
     vsol_line_profiles, vsol_vlans, vsol_ont_inventory: todas con
     olt_id uuid references olt_devices(id) on delete cascade (NO una tabla
     vsol_olt_devices aparte)
   - vsol_ont_bandwidth_history: olt_id, port, onu_id, bytes_in bigint,
     bytes_out bigint, collected_at
   - RLS estándar en todas

2. server/src/ssh/vsol-client.ts:
   - CLI estilo Cisco/Zebra: enable + contraseña aparte, configure terminal
   - Filtra ruido asíncrono del equipo (líneas tipo "User Login... Logined
     from...") del buffer ANTES de evaluar el prompt — este equipo las
     emite en cualquier momento de la sesión, no solo al conectar
   - Mismo cuidado que Huawei con "?": nunca completar un comando + "?"
     salvo que sea intencional (puede ejecutarse en vez de mostrar ayuda)

3. server/src/lib/vsol-snmp.ts (usa net-snmp):
   - Usa session.subtree() para enumerar columnas de ifTable, NUNCA
     session.walk() (bug conocido: no respeta el límite del subárbol pedido)
   - session.on('error', () => {}) obligatorio antes de cualquier walk/get
     (el equipo devuelve un valor mal formado en algún punto de la tabla
     que la librería interpreta como IpAddress y dispara un error asíncrono
     que tumba el proceso si no se captura)
   - Cada ONU es su propia interfaz "GPON0<puerto>ONU<id>" — extrae
     port/onuId de ese nombre con regex
   - Función de estado: uptime de sysUpTime + ifOperStatus por ONU
   - Función de tráfico: ifInOctets/ifOutOctets por ONU (Counter32, se
     reinicia cada ~4GB — la tasa se calcula en el consumidor, no aquí)

4. server/src/routes/vsol-*.ts (dba-profiles, onu-profiles, srv-profiles,
   line-profiles, vlans, onts, network, sync), todos mount bajo
   /api/vsol-olt/*, replicando el patrón de olt-*.ts de Huawei pero con los
   comandos y parsers de vsol-client.ts / vsol-snmp.ts.

5. server/src/jobs/olt-health-check.ts (el YA EXISTENTE): agrégale el
   filtro .eq('brand','huawei') explícito — sin este filtro, el job envía
   comandos Huawei a filas VSOL y rompe la conexión.

6. server/src/jobs/vsol-bandwidth-poll.ts (nuevo, cada 1 minuto): para cada
   olt_devices con brand='vsol', consulta tráfico SNMP y guarda una fila en
   vsol_ont_bandwidth_history por ONU.

7. src/components/olt/OltDeviceFormModal.vue (el YA EXISTENTE): agrega
   selector de marca (huawei/vsol) y, si es vsol, campos de comunidad/
   versión SNMP.

8. src/views/vsol/VsolOltDetailView.vue: mismos tabs que Huawei (ONUs,
   Puertos GPON, Uplinks, VLANs, Modelos ONU, Perfiles de línea, Traffic
   tables, Perfiles de servicio) — cabecera de salud muestra CPU/Memoria/
   Temperatura como "—" con comentario explicando que este hardware no los
   expone (NO lo escondas ni inventes un valor).

9. src/views/vsol/VsolAdministracionOnuView.vue: misma estructura que
   AdministracionOntView.vue de Huawei — potencia óptica (una sola caja real
   más la etiqueta "vista desde la OLT" por consistencia visual, aclarando
   en un tooltip que es la misma medición), gráfico de ancho de banda (vía
   SNMP, no TR-069), sección Gestión TR-069 (reutiliza el mismo componente/
   store que Huawei, sin cambios), configuración en la OLT.

RESTRICCIONES IMPORTANTES:
- NO crear vsol_olt_devices ni ninguna tabla de OLT aparte — todo pasa por
  olt_devices con brand='vsol'.
- NO simular ni estimar CPU/memoria/temperatura para VSOL — mostrar "—".
- El job de health-check de Huawei DEBE excluir brand='vsol' explícitamente.
- session.subtree(), nunca session.walk(), para todo lo que sea SNMP.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] Crear una OLT con marca "vsol" NO crea ninguna fila fuera de `olt_devices`
- [ ] El job de salud de Huawei nunca envía comandos a una fila `brand='vsol'`
- [ ] `session.subtree()` se usa en todo el módulo SNMP (cero usos de `session.walk()`)
- [ ] Un error SNMP asíncrono no tumba el proceso backend completo
- [ ] La UI muestra "—" (no un cero ni un valor inventado) para CPU/memoria/temperatura de VSOL
- [ ] El gráfico de ancho de banda de una ONU VSOL usa datos de `vsol_ont_bandwidth_history`, no de `tr069_performance_metrics`

## Notas Técnicas

- La unificación de tablas fue una decisión tomada **después** de construir VSOL por separado — si estás recreando el sistema desde cero, ahórrate el paso intermedio e implementa `olt_devices` compartida desde el principio.
- `ont_models` es el único catálogo verdaderamente compartido entre ambas marcas — todo lo demás (perfiles, VLANs, inventario) tiene su propia tabla `vsol_*` en paralelo a la `olt_*` de Huawei, porque los campos que necesita cada protocolo no son iguales (ej. V-SOL no tiene "srv-profile" con el mismo significado que Huawei).
