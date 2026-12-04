# FASE 10 — Infraestructura (mapa, esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Documenta `infra_elementos` con nombres de columna reales, en español, y con `tenant_id` desde el primer día (con RLS por tenant).
>
> **Consolidado 14/10/2026**: `07-infraestructura.md` ya no existe — describía la tabla en inglés (`name`/`is_active`/`image_url`, sin `tenant_id`) y nunca se construyó así.
>
> **Actualización 14/10/2026**: `ont_ubicaciones` ganó una columna `notas` (texto libre) — el marcador de cada ONT en el mapa puede mostrar una descripción propia en vez del serial crudo (`olt_ont_inventory.descripcion`, que es un espejo de solo lectura de la OLT). Se edita desde el mismo popup, enlace "Editar ubicación →".

---

## Tabla de Contenidos

- [10.0 Arquitectura](#100-arquitectura)
- [10.1 Modelo de datos](#101-modelo-de-datos)
- [10.2 Las cuatro capas del mapa](#102-las-cuatro-capas-del-mapa)
- [10.3 El mapa ES el editor de coordenadas](#103-el-mapa-es-el-editor-de-coordenadas)
- [10.4 Relación con Inventario](#104-relación-con-inventario)
- [10.5 Prompt Claude — Crear el módulo completo](#105-prompt-claude--crear-el-módulo-completo)
- [10.6 Capa "ONTs activas": auto-ubicación y potencia óptica](#106-capa-onts-activas-auto-ubicación-y-potencia-óptica)

---

## 10.0 Arquitectura

| Capa | Tecnología |
|------|------------|
| Frontend | `InfrastructuraView.vue` — Leaflet + OpenStreetMap (gratis, sin API key) |
| Backend | Hono — `/api/infra` |
| Base de datos | Supabase (`infra_elementos`) + lectura de `olt_devices` y `clientes` para las otras dos capas |

El mapa no es una pantalla "de solo lectura" — es el **editor real** de las coordenadas de cada elemento: arrastrar un marcador guarda su nueva posición inmediatamente.

---

## 10.1 Modelo de datos

```sql
create table infra_elementos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),   -- desde el día 1, no "para después"
  nombre text not null,
  tipo text not null default 'caja_nap'
    check (tipo in ('caja_nap','splitter','manga','armario','poste','camara','otro')),
  potencia text,          -- texto libre, ej. "-15 dBm"
  spliteo text,           -- texto libre, ej. "1:8"
  activo boolean not null default true,
  imagen_url text,
  lat double precision not null,
  lng double precision not null,
  notas text,
  updated_at timestamptz not null default now()
);
```

RLS estándar: `tenant_id = (select tenant_id from perfiles where id = auth.uid())`.

**Tipos soportados:** `caja_nap`, `splitter`, `manga` (de empalme), `armario`, `poste`, `camara`, `otro` — cada uno con su propio color e ícono en el mapa.

**Tabla añadida (30/09/2026) para la 4ª capa — `ont_ubicaciones`:**

```sql
create table ont_ubicaciones (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id),
  olt_id uuid not null references olt_devices(id) on delete cascade,
  serial text not null,       -- serial de la ONT tal como la reporta la OLT
  lat double precision not null,
  lng double precision not null,
  updated_at timestamptz not null default now(),
  unique (olt_id, serial)
);
```

RLS estándar. A diferencia de `infra_elementos` (donde cada fila es un elemento físico completo), aquí una fila solo guarda **dónde está ubicada** una ONT que ya existe como registro de inventario de la OLT (`olt_ont_inventory` / `vsol_ont_inventory` / `zte_ont_inventory`) — el resto de sus datos (potencia, estado, descripción) se lee en vivo de esas tablas, no se duplica aquí.

---

## 10.2 Las cuatro capas del mapa

Cuatro capas de marcadores, cada una con su propio toggle de visibilidad:

1. **OLT** — desde `olt_devices` (ambas marcas, Huawei y VSOL). Color según `last_test_ok`: verde si la última prueba de conexión fue exitosa, rojo si no.
2. **Clientes / ONUs** — desde `clientes` que tengan `lat`/`lng` cargados, con un resumen de sus contratos activos al hacer clic.
3. **Elementos pasivos** (`infra_elementos`) — cajas NAP, splitters, mangas, armarios, postes, cámaras. Color e ícono según `tipo`; gris si `activo = false`.
4. **ONTs activas** (`ont_ubicaciones` + inventario en vivo de cada marca de OLT) — ver 10.6.

Un panel de estadísticas arriba del mapa resume: cuántas OLT, cuántas en línea, cuántas caídas, cuántos clientes ubicados, cuántos elementos pasivos, cuántas ONTs activas ubicadas.

---

## 10.3 El mapa ES el editor de coordenadas

No existe un formulario aparte de "editar latitud/longitud" para un elemento pasivo — **arrastrar su marcador en el mapa** dispara automáticamente `PATCH /api/infra/elementos/:id { lat, lng }`. El formulario modal (`InfraElementoFormModal.vue`) solo edita los demás campos (nombre, tipo, potencia, spliteo, notas, foto).

Al crear un elemento nuevo, se hace clic en el punto del mapa donde está físicamente — no se escriben coordenadas a mano.

---

## 10.4 Relación con Inventario

`infra_elementos` documenta la **red pasiva** (lo que no tiene número de serie ni se "asigna" a un cliente: cajas, splitters, postes). El módulo de Inventario (`11-inventario.md`) documenta **equipos activos con serial** (ONTs, routers) que sí pueden vincularse a un cliente/contrato. Son complementarios, no se solapan: si algún día se quisiera ver los items de inventario como una cuarta capa del mapa, bastaría con que `inventario_items` tuviera sus propias `lat`/`lng` opcionales — hoy no las tiene, se ubica solo por `zona_id`.

---

## 10.5 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- BD: Supabase con RLS por tenant_id
- Ya existen: olt_devices (con last_test_ok), clientes (con lat/lng)

Implementa el módulo de Infraestructura como un mapa Leaflet interactivo:

1. Migración SQL: infra_elementos con tenant_id (NOT NULL desde el
   principio, con RLS — no lo dejes para "una fase futura"), nombre,
   tipo (check: caja_nap/splitter/manga/armario/poste/camara/otro, default
   caja_nap), potencia (text libre), spliteo (text libre), activo boolean
   default true, imagen_url, lat double precision not null, lng double
   precision not null, notas, updated_at con trigger. RLS estándar.

2. server/src/routes/infra.ts:
   - GET    /api/infra/elementos
   - POST   /api/infra/elementos
   - PATCH  /api/infra/elementos/:id   (usado también para el drag-and-drop
     de coordenadas — el mismo endpoint sirve para editar cualquier campo,
     incluyendo solo lat/lng)
   - DELETE /api/infra/elementos/:id
   - GET    /api/infra/onus   → clientes con lat/lng no nulos, con sus
     contratos resumidos (id, numero, estado, olt_device_id) para el popup

3. src/types/infra.ts, src/stores/infraElementos.ts (Pinia): lista[],
   onus[], cargado; fetchTodo() trae ambos en paralelo con Promise.all.

4. src/views/infraestructura/InfrastructuraView.vue:
   - Mapa Leaflet + tiles de OpenStreetMap (sin API key), centrado por
     defecto en las coordenadas del país del ISP
   - 3 capas con toggle: OLT (desde una store ya existente de OLT — verde/
     rojo según last_test_ok), Clientes/ONUs (desde infraElementos.onus),
     Elementos pasivos (desde infraElementos.lista — color/ícono por tipo,
     gris si activo=false)
   - Arrastrar un marcador de elemento pasivo dispara PATCH inmediato con
     las nuevas coordenadas (sin confirmar con un botón aparte)
   - Clic en el mapa vacío con el modo "agregar elemento" activo abre el
     formulario con esas coordenadas ya cargadas
   - Panel de estadísticas: total OLT, en línea, caídas, clientes ubicados,
     elementos pasivos
   - Leyenda de colores/tipos, colapsable

5. src/components/infra/InfraElementoFormModal.vue: edita nombre, tipo,
   potencia, spliteo, activo, foto (subida a Supabase Storage), notas —
   NUNCA un campo de lat/lng editable a mano, esas solo cambian arrastrando
   el marcador.

RESTRICCIONES IMPORTANTES:
- tenant_id y RLS en infra_elementos desde la primera migración, no
  "agregar después".
- Las coordenadas se editan SOLO arrastrando el marcador en el mapa, nunca
  con un input de texto de latitud/longitud.
- Leaflet + OpenStreetMap, sin ninguna API key ni cuenta externa.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] `infra_elementos` tiene `tenant_id not null` y RLS desde la primera migración
- [ ] Arrastrar un marcador actualiza sus coordenadas sin recargar la página ni pedir confirmación aparte
- [ ] Las 3 capas se pueden ocultar/mostrar de forma independiente
- [ ] Un elemento con `activo = false` se distingue visualmente (color gris) de uno operativo
- [ ] El panel de estadísticas coincide con lo que realmente hay en el mapa (no un conteo cacheado desactualizado)

## Notas Técnicas

- Leaflet + OpenStreetMap no tiene límite de peticiones ni requiere cuenta — es la única dependencia de mapas en todo el proyecto (se reutiliza igual si más adelante se agrega geolocalización a Inventario o a Clientes).
- El campo `imagen_url` guarda la foto del elemento (ej. una caja NAP recién instalada) — se sube a Supabase Storage y se persiste solo la URL pública, igual que el resto de imágenes del sistema (fotos de modelos de ONT, etc.).

---

## 10.6 Capa "ONTs activas": auto-ubicación y potencia óptica

**Motivación real (30/09/2026):** el ISP quería ver en el mapa, debajo de la capa de OLT, todas las ONTs que están **online ahora mismo** — de cualquier marca — sin tener que ubicarlas una por una a mano.

### Backend: `listarOntsActivas` (`server/src/routes/infra.ts`)

Unifica el inventario "en línea" de las tres marcas de OLT que soporta el sistema en una sola forma:

```typescript
async function listarOntsActivas(tenantId: string) {
  // Consulta en paralelo olt_ont_inventory (Huawei), vsol_ont_inventory,
  // zte_ont_inventory — filtrando run_state = 'online' en cada una — y las
  // normaliza a: { olt_id, serial, descripcion, posicion, rxPowerDbm,
  // txPowerDbm, oltRxPowerDbm }.
  //
  // oltRxPowerDbm es la lectura de potencia que hace la OLT del lado de la
  // ONT (no la que la ONT reporta de si misma): en VSOL es el mismo dato
  // (rx_power_dbm, origen unico) y en ZTE hoy no se reporta por separado
  // (queda null) — Huawei si distingue ambos valores.
}
```

`GET /api/infra/ont-ubicaciones` hace `join` de este listado con la tabla `ont_ubicaciones` (por `olt_id` + `serial`) y con `olt_devices` (para el nombre de la OLT). Una ONT online que todavía no tiene fila en `ont_ubicaciones` aparece en la respuesta sin `lat`/`lng` — el frontend la deja fuera del mapa hasta ubicarla.

### Auto-ubicación en un sector real: "Quito, Los Valles"

`POST /api/infra/ont-ubicaciones/auto-los-valles` — coloca automáticamente, con un punto aleatorio dentro de una caja delimitadora real (Cumbayá / Tumbaco / Puembo / Pifo), toda ONT activa que **todavía no tenga ubicación**:

```typescript
const CAJA_LOS_VALLES = { latMin: -0.245, latMax: -0.155, lngMin: -78.46, lngMax: -78.335 }
```

Es un punto de partida rápido para tener todas las ONTs visibles en el mapa desde el día 1 — después se corrigen arrastrando cada marcador a su ubicación real (mismo mecanismo de 10.3), o desde el link "Editar ubicación" del popup (ver abajo).

### Frontend: popup con potencia y edición de ubicación

Cada marcador de la capa "ONTs activas" (`InfrastructuraView.vue`) muestra en su popup:

- Descripción/posición de la ONT en la OLT.
- **Potencia de la ONT** (`rxPowerDbm` / `txPowerDbm` — lo que la propia ONT reporta).
- **Potencia Rx de la OLT** (`oltRxPowerDbm` — lo que la OLT mide del lado de la ONT; `—` si esa marca no lo reporta por separado, caso ZTE hoy).
- Link **"Editar ubicación →"** que abre un modal para escribir lat/lng exactos (además de poder arrastrar el marcador directamente, igual que los elementos pasivos).

```sql
-- PATCH /api/infra/ont-ubicaciones — upsert por (olt_id, serial)
insert into ont_ubicaciones (tenant_id, olt_id, serial, lat, lng)
values ($1, $2, $3, $4, $5)
on conflict (olt_id, serial) do update set lat = excluded.lat, lng = excluded.lng, updated_at = now();
```
