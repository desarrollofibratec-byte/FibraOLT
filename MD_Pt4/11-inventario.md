# FASE 11 — Inventario con Escáner de Código de Barras

## ISP Manager Fosmikro — Curso de Desarrollo

> Este módulo documenta la implementación **real** que corre en Fosmikro/GOATISP — un inventario de equipos y material vinculable a cliente/contrato con lectura de pistola de código de barras, distinto del Kardex genérico de productos que aparece en el MEGA PROMPT del curso (`curso/00-indice-general.md`, Fase 11).
>
> **Actualización 14/10/2026**: se agregó un catálogo real de bodegas (`bodega_id`, con CRUD propio — antes "bodega" era solo la ausencia de cliente asignado) y técnico instalador (`instalado_por`) por ítem. Ver `16-compras-ventas-usuarios.md` §16.3.

---

## Tabla de Contenidos

- [11.0 Arquitectura](#110-arquitectura)
- [11.1 Modelo de datos](#111-modelo-de-datos)
- [11.2 Escáner de código de barras](#112-escáner-de-código-de-barras)
- [11.3 Búsqueda de marca/modelo por serial](#113-búsqueda-de-marcamodelo-por-serial)
- [11.4 Detección automática de contrato](#114-detección-automática-de-contrato)
- [11.5 Autocompletado de marca/modelo/unidad](#115-autocompletado-de-marcamodelounidad)
- [11.6 Asignar a cliente/bodega](#116-asignar-a-clientebodega)
- [11.7 Vínculo visible desde el cliente](#117-vínculo-visible-desde-el-cliente)
- [11.8 Prompt Claude — Crear el módulo completo](#118-prompt-claude--crear-el-módulo-completo)

---

## 11.0 Arquitectura

El inventario vive **dentro de la pestaña Infraestructura** (junto al mapa), no como sección aparte — un técnico que ya está viendo la red también gestiona bodega ahí mismo.

| Capa | Tecnología |
|------|------------|
| Frontend | Vue 3 + Pinia — `src/views/infraestructura/InventarioView.vue` |
| Escáner | Ningún hardware/librería especial — la pistola es un teclado USB/BT |
| Backend | Hono — rutas bajo `/api/inventario/*` |
| Base de datos | Supabase (`inventario_items`, `tenant_id` + RLS) |
| Detección de equipo | Cruce contra `olt_ont_inventory`, `vsol_ont_inventory`, `tr069_devices`, `ont_models` |
| Detección de contrato | Cruce contra `contratos` (posición OLT ya vinculada en Huawei) |

---

## 11.1 Modelo de datos

```sql
create table inventario_items (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id),
  nombre      text not null,
  categoria   text not null default 'otro'
    check (categoria in ('ont','router','antena','cable','conector','herramienta','otro')),
  marca       text,
  modelo      text,
  serial      text,
  cantidad    integer not null default 1 check (cantidad >= 0),
  unidad      text not null default 'unidad',
  estado      text not null default 'disponible'
    check (estado in ('disponible','asignado','instalado','dañado','baja')),
  cliente_id  uuid references clientes(id) on delete set null,
  contrato_id uuid references contratos(id) on delete set null,
  zona_id     uuid references zonas(id) on delete set null,
  notas       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
```

`cliente_id` y `contrato_id` nulos = el item está en **bodega**. La interfaz muestra explícitamente la etiqueta **BODEGA** en ese caso, nunca un campo vacío ambiguo.

RLS estándar: `tenant_id = (select tenant_id from perfiles where id = auth.uid())`.

---

## 11.2 Escáner de código de barras

**No hay integración de hardware.** Una pistola lectora de código de barras USB o Bluetooth se comporta ante el sistema operativo como un teclado: al leer un código, "escribe" los caracteres muy rápido y termina enviando `Enter`.

La pantalla de Inventario tiene un panel fijo a la derecha con un `<input>` que:

1. Se mantiene **siempre enfocado** (`ref` + `focus()` al montar, y de nuevo tras cada lectura).
2. Escucha `@keyup.enter` — cuando dispara, el contenido del input es el código leído.
3. Busca ese código como `serial` contra el inventario ya guardado:
   - Si existe → suma 1 a su cantidad automáticamente y lo marca en verde en el historial de la sesión.
   - Si no existe → lo marca en ámbar con un botón "Registrar como nuevo item".

```vue
<input
  ref="inputEscanerRef"
  v-model="codigoEscaneado"
  @keyup.enter="onEscanear"
  @click="enfocarEscaner"
/>
```

---

## 11.3 Búsqueda de marca/modelo por serial

`GET /api/inventario/lookup-serial/:serial` — antes de escribir marca y modelo a mano, el sistema busca ese serial en todo lo que el sistema ya conoce, en este orden:

1. `olt_ont_inventory` (OLT Huawei) → si es una ONT registrada, trae su modelo desde `ont_models`.
2. `vsol_ont_inventory` (OLT VSOL) → igual, vía `ont_models`.
3. `tr069_devices` → si el CPE ya reportó a GenieACS, trae fabricante/product class reales.
4. Como último recurso: **decodifica el fabricante desde el propio serial**, usando la convención de series GPON (4 bytes = ID de fabricante en ASCII, ej. `HWTC`=Huawei, `ZTEG`=ZTE, `VSOL`=V-SOL).

Si encuentra algo, autocompleta categoría, marca y modelo — el usuario solo confirma.

---

## 11.4 Detección automática de contrato

Este es el cruce más valioso del módulo: **si el equipo escaneado ya es una ONT vinculada a un contrato en la OLT Huawei, el sistema lo detecta solo** en vez de pedir elegir cliente y contrato a mano.

`GET /api/inventario/lookup-contrato-por-serial/:serial`:

1. Busca el serial en `olt_ont_inventory` (posición: `olt_id, frame, slot, port, ont_id`).
2. Con esa posición, busca en `contratos` si algún contrato ya la tiene guardada (`olt_device_id, olt_frame, olt_slot, olt_port, olt_ont_id` — el mismo vínculo que usa Administración ONT).
3. Si encuentra contrato, ofrece "Usar esta detección" con un clic.

**Coincidencia parcial por los últimos 8 caracteres.** El serial GPON son 16 caracteres hexadecimales: los primeros 8 identifican al fabricante (que a veces se reporta distinto según el origen — crudo en hex, o ya decodificado a ASCII) y los **últimos 8 son el número de equipo en sí, que no cambia nunca**. Si no hay coincidencia exacta, el sistema repite la búsqueda comparando solo esos últimos 8 caracteres — así detecta el mismo equipo aunque la etiqueta impresa venga en un formato distinto al que reporta la OLT.

```typescript
function sufijoSerial(serial: string): string | null {
  const limpio = serial.trim()
  return limpio.length >= 8 ? limpio.slice(-8) : null
}
// ... si el match exacto falla, se reintenta con ilike `%${sufijo}`
```

> Esta detección **solo funciona para Huawei** — la tabla de contratos todavía no guarda posición (puerto/ID de ONU) para VSOL. Para una ONT VSOL, cliente y contrato se eligen a mano.

---

## 11.5 Autocompletado de marca/modelo/unidad

`GET /api/inventario/sugerencias?categoria=` devuelve las marcas, modelos y unidades **ya usados antes en este tenant**, filtrado por categoría (el "modelo" de un cable no debe mezclarse con el de un router). El frontend los ofrece como `<datalist>` en los campos correspondientes — evita variantes como "TP-Link" / "tp link" / "Tplink" acumulándose con el tiempo.

---

## 11.6 Asignar a cliente/bodega

Dos caminos, ambos válidos:

1. **Desde el formulario de alta/edición**: si la categoría es ONT, aparecen selects de Cliente y Contrato directamente ahí (con la detección automática de 11.4 integrada).
2. **Botón "Asignar" en la lista**: abre un modal aparte con el mismo selector de cliente/contrato — útil para reasignar un item que ya existía.

`POST /api/inventario/items/:id/asignar` valida que el contrato elegido pertenezca realmente al cliente elegido antes de guardar. `POST /api/inventario/items/:id/desasignar` limpia ambos campos y regresa el item a `disponible` (bodega).

---

## 11.7 Vínculo visible desde el cliente

En el detalle de un cliente, cada contrato que tenga un item de inventario atado muestra una línea con enlace: **"📦 Inventario: <nombre del item>"**. Al hacer clic, navega a `/infraestructura/inventario?item=<id>` y la pantalla de inventario:

1. Lee el parámetro `item` de la URL al montar.
2. Hace `scrollIntoView` hasta la fila de ese item.
3. La resalta unos segundos con un fondo de color.
4. Limpia el parámetro de la URL (para que un refresh no vuelva a disparar el scroll).

---

## 11.8 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- Frontend: src/views/, src/stores/, src/components/
- BD: Supabase PostgreSQL con RLS por tenant_id
- Ya existen: clientes, contratos, zonas, ont_models, olt_ont_inventory
  (OLT Huawei), vsol_ont_inventory (OLT VSOL), tr069_devices

Implementa un módulo de Inventario dentro de la pestaña Infraestructura,
cuyos equipos/material se puedan vincular a un cliente y a un contrato,
con soporte de escaneo por pistola de código de barras:

1. Migración SQL: tabla inventario_items con tenant_id, nombre, categoria
   (enum: ont/router/antena/cable/conector/herramienta/otro), marca, modelo,
   serial, cantidad, unidad, estado (enum: disponible/asignado/instalado/
   dañado/baja), cliente_id (nullable, FK a clientes, on delete set null),
   contrato_id (nullable, FK a contratos, on delete set null), zona_id
   (nullable, FK a zonas), notas, timestamps. RLS estándar del proyecto.

2. server/src/routes/inventario.ts:
   - GET/POST/PATCH/DELETE /api/inventario/items (con filtros clienteId,
     categoria, q en el GET)
   - POST /api/inventario/items/:id/asignar { clienteId, contratoId? } —
     valida que el contrato pertenezca al cliente antes de guardar
   - POST /api/inventario/items/:id/desasignar — limpia cliente_id y
     contrato_id, vuelve a estado 'disponible'
   - GET /api/inventario/lookup-serial/:serial — busca el serial en
     olt_ont_inventory, vsol_ont_inventory (ambos con join a ont_models) y
     tr069_devices, en ese orden; si no hay coincidencia, decodifica el
     fabricante desde el prefijo del serial (convención GPON: 4 bytes ASCII
     de fabricante + 4 bytes de número de equipo, ej. HWTC=Huawei,
     VSOL=V-SOL, ZTEG=ZTE). Todas las búsquedas deben repetirse comparando
     solo los últimos 8 caracteres del serial si el match exacto falla
     (misma lógica de sufijo que usa candidatosSerialGpon para TR-069).
   - GET /api/inventario/lookup-contrato-por-serial/:serial — busca la
     posición de esa ONT en olt_ont_inventory (Huawei) y con esa posición
     (olt_device_id/frame/slot/port/ont_id) busca si algún contrato ya la
     tiene vinculada. Aplica el mismo fallback por sufijo de 8 caracteres.
     Responde { encontrado, coincidenciaExacta, contratoId, numero,
     clienteId, clienteNombre } o { encontrado:false, motivo }.
   - GET /api/inventario/sugerencias?categoria= — devuelve marcas, modelos
     y unidades ya usados en inventario_items, filtrado por categoría,
     sin duplicados, ordenado alfabéticamente.

3. src/stores/inventario.ts (Pinia): fetchTodo, crear, actualizar, eliminar,
   asignar, desasignar, buscarPorSerial, buscarContratoPorSerial,
   fetchSugerencias.

4. src/views/infraestructura/InventarioView.vue:
   - Pestañas "Mapa" / "Inventario" arriba (comparte cabecera con el mapa
     de Infraestructura ya existente)
   - Tabla: nombre, categoría, marca/modelo, serial, cantidad+unidad,
     estado (badge de color), cliente (o badge "BODEGA" si no tiene),
     zona, acciones (editar, asignar/quitar vínculo, eliminar)
   - Filtro por categoría y buscador (nombre/modelo/serial)
   - Panel fijo a la derecha: "Escáner de código de barras" con un input
     siempre enfocado (@keyup.enter dispara la búsqueda por serial exacto;
     si existe, suma 1 a la cantidad; si no, ofrece "Registrar como nuevo
     item"), historial de la sesión con botón para eliminar cada entrada
     y un botón "Limpiar" para vaciar todo el historial
   - Soporta ?item=<id> en la URL: hace scroll y resalta esa fila

5. src/components/inventario/InventarioItemFormModal.vue:
   - Campos con <datalist> para marca/modelo/unidad usando fetchSugerencias
   - Botón "Buscar" junto al serial que llama a buscarPorSerial y, si la
     categoría es 'ont', también a buscarContratoPorSerial
   - Si la categoría es 'ont': selects de Cliente y Contrato inline, con
     aviso "Detectado en la OLT: contrato X de Y" y botón "Usar esta
     detección" cuando lookup-contrato-por-serial encuentra algo

6. src/components/inventario/AsignarClienteModal.vue:
   - Mismo patrón de selects cliente→contrato, para reasignar un item ya
     existente sin pasar por el formulario completo

7. En GET /api/clientes/:id (ruta ya existente), añade a cada contrato
   devuelto un campo inventario_item (id, nombre, categoria) buscando en
   inventario_items por contrato_id — y en el frontend
   (ClienteDetalleView.vue), un enlace "📦 Inventario: <nombre>" que navegue
   a /infraestructura/inventario?item=<id>.

RESTRICCIONES IMPORTANTES:
- El escáner NO requiere ninguna librería ni permiso de cámara — es un
  input de texto que reacciona a Enter, la pistola actúa como teclado.
- La detección de contrato por serial es exclusiva de OLT Huawei (VSOL no
  guarda posición en contratos todavía) — dilo explícitamente en la UI
  cuando no aplique.
- Nunca uses coincidencia parcial como único criterio sin antes intentar
  coincidencia exacta.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] Tabla `inventario_items` creada con RLS y los 3 FKs opcionales (cliente/contrato/zona)
- [ ] El input del escáner permanece enfocado incluso después de abrir/cerrar modales
- [ ] Escanear un serial ya existente suma cantidad; uno nuevo ofrece registrarlo
- [ ] `lookup-serial` encuentra equipos tanto de Huawei como de VSOL
- [ ] `lookup-contrato-por-serial` detecta el match exacto y el match por sufijo de 8 caracteres
- [ ] Asignar valida que el contrato pertenezca al cliente elegido
- [ ] La columna Cliente muestra "BODEGA" cuando no hay vínculo, nunca vacío
- [ ] El enlace desde el detalle del cliente hace scroll y resalta el item correcto

## Notas Técnicas

- El serial GPON (16 hex) es el mismo identificador que ya usa el módulo TR-069 para cruzar OLT↔CPE (`candidatosSerialGpon`) — el inventario reutiliza esa misma convención, no inventa una nueva.
- Un item de inventario y una "ONT registrada en la OLT" son conceptos distintos: la ONT vive en `olt_ont_inventory`/`vsol_ont_inventory` y se gestiona desde el módulo OLT; el item de inventario es el registro de bodega/asignación de ese mismo equipo físico. El vínculo entre ambos es el `serial`, no una clave foránea directa.
