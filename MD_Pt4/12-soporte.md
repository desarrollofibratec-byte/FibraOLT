# FASE 12 — Soporte técnico (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Este módulo documenta la implementación **real** que corre hoy en Fosmikro/GOATISP (30/09/2026) — mucho más simple que el diseño aspiracional que tenía el curso originalmente (SLA, portal de cliente separado, notas internas, adjuntar fotos, app móvil, proveedores de WhatsApp genéricos). Nada de eso está implementado todavía. Lo real es: un catálogo de problemas comunes con solución autogestionable, tickets, y agenda de visitas técnicas por grupos de coordinación — todo integrado directo en el bot de WhatsApp existente (`13-whatsapp.md`), sin un portal de cliente separado.
>
> **Consolidado 14/10/2026**: `09-soporte.md` (la versión aspiracional citada arriba) ya no existe como archivo aparte — este documento es ahora la única referencia de Soporte.

---

## Tabla de Contenidos

- [12.0 Arquitectura y motivación](#120-arquitectura-y-motivación)
- [12.1 Modelo de datos](#121-modelo-de-datos)
- [12.2 Reglas de agenda (`soporteService.ts`)](#122-reglas-de-agenda-soporteservicets)
- [12.3 Flujo del bot de WhatsApp](#123-flujo-del-bot-de-whatsapp)
- [12.4 Rutas del backend](#124-rutas-del-backend)
- [12.5 Panel: `SoporteView.vue`](#125-panel-soportevieweuvue)
- [12.6 Prompt Claude — Crear el módulo completo](#126-prompt-claude--crear-el-módulo-completo)

---

## 12.0 Arquitectura y motivación

Pedido original: activar un módulo de Soporte atado al módulo de Clientes, donde el bot de WhatsApp ofrezca una lista de problemas comunes con su solución (ej. "se inhibió el router" → "apágalo y enciéndelo"), y si la solución no aplica (ej. "luz PON en rojo" → posible corte de fibra o baja potencia), coordine una visita técnica presentando fecha/horario disponibles. Horario de personal de campo: 8:00 a 20:00 en bloques de 1 hora, repartido entre 4 grupos de coordinación.

| Capa | Tecnología |
|------|------------|
| Backend | Hono — `/api/soporte/*` (`server/src/routes/soporte.ts`) |
| Lógica de agenda | `server/src/services/soporteService.ts` — compartida entre el bot y el panel, para que ambos caminos agenden con las mismas reglas y nunca se pisen dos citas en el mismo cupo |
| Bot de WhatsApp | Integrado en `server/src/services/whatsappBot.ts` (opción **2** del menú, "Reportar una falla") |
| Base de datos | Supabase: `soporte_grupos`, `soporte_problemas`, `soporte_tickets` |
| Panel | `src/views/soporte/SoporteView.vue` — 3 pestañas: Tickets, Problemas comunes, Grupos de coordinación |

No existe portal de cliente separado ni app móvil para técnicos — el ticket se gestiona desde el mismo panel del staff, y el cliente interactúa solo por WhatsApp.

---

## 12.1 Modelo de datos

**Migración:** `supabase/migrations/20260930120000_soporte.sql`

```sql
create table soporte_grupos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  nombre text not null,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, nombre)
);

create table soporte_problemas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  titulo text not null,                        -- lo que ve el cliente en el menú numerado
  descripcion_cliente text not null,           -- explicación que se envía al elegir el problema
  solucion_autogestionable text,               -- si es null, va DIRECTO a agendar visita
  requiere_visita boolean not null default true, -- si la autogestión existe pero falla ("NO")
  orden integer not null default 0,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, titulo)
);

create table soporte_tickets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  cliente_id uuid references clientes(id) on delete set null,
  contrato_id uuid references contratos(id) on delete set null,
  problema_id uuid references soporte_problemas(id) on delete set null,
  problema_titulo text,                        -- snapshot, por si se borra el problema del catálogo
  canal text not null default 'whatsapp' check (canal in ('whatsapp', 'panel')),
  telefono text,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'resuelto_autogestion', 'agendado', 'en_proceso', 'resuelto', 'cancelado')),
  grupo_id uuid references soporte_grupos(id) on delete set null,
  fecha_visita date,
  hora_visita integer check (hora_visita is null or hora_visita between 8 and 19),
  notas text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resuelto_at timestamptz
);

create index idx_soporte_tickets_agenda
  on soporte_tickets (tenant_id, fecha_visita, hora_visita)
  where estado = 'agendado';
```

RLS estándar en las tres tablas: `tenant_id = (select tenant_id from perfiles where id = auth.uid())`.

**Semillas de ejemplo** (una migración de datos, no de esquema): 4 grupos (`Grupo 1`..`Grupo 4`) y 5 problemas comunes por tenant existente — "Router sin luces / no enciende" y "Sin WiFi pero con luz de internet" (autogestionables, sin visita), "Luz PON/LOS en rojo", "Internet lento" y "Sin servicio total" (con visita si la autogestión no resuelve).

---

## 12.2 Reglas de agenda (`soporteService.ts`)

```typescript
export const HORA_INICIO = 8
export const HORA_FIN = 19 // último bloque que EMPIEZA (19:00-20:00)
```

- 12 bloques de 1 hora por día (8, 9, 10 ... 19), igual todos los días.
- La "capacidad" de un bloque = cuántos `soporte_grupos` están `activo = true`. Si hay 4 grupos activos, un bloque admite 4 citas antes de saturarse.
- `proximosSlotsDisponibles(tenantId, cantidad, maxDias)` recorre día por día (hasta `maxDias`, default 14) contando cuántos tickets `estado = 'agendado'` ya ocupan cada bloque ese día, y devuelve los primeros `cantidad` bloques con cupo libre. No ofrece bloques de **hoy** que ya pasaron.
- `agendarVisita(tenantId, ticketId, fecha, hora)` busca, entre los grupos activos, uno que **no** tenga ya un ticket agendado en esa fecha+hora exacta, y se lo asigna al ticket — el cliente nunca elige grupo, solo fecha/hora; el sistema reparte automáticamente.
- Si dos personas piden el mismo bloque casi al mismo tiempo, `agendarVisita` puede fallar (mensaje "Ese horario ya no tiene cupo disponible") — tanto el bot como el panel vuelven a ofrecer la lista de horarios actualizada en ese caso, sin dejar al cliente sin salida.

```typescript
export function etiquetaSlot(slot: SlotDisponible): string {
  // "mié 01/10 — 09:00 a 10:00"
}
```

---

## 12.3 Flujo del bot de WhatsApp

La opción **2** del menú principal ("Reportar una falla") dispara este flujo — la identificación del cliente sigue la regla de `13-whatsapp.md` §13.4: **solo por el número de WhatsApp**, nunca pidiendo nombre o número de contrato.

```
Cliente elige "2"
  │
  ├─ ¿buscarCliente(telefono) no encuentra nada?
  │     → "No encontramos ningún servicio activo registrado con este número
  │        de WhatsApp. Responde 3 para hablar con un asesor." (fin)
  │
  └─ Cliente encontrado → lista problemas activos (soporte_problemas, por `orden`)
        │
        Cliente responde un número → crea el ticket (estado 'pendiente')
        │
        ├─ ¿problema.solucion_autogestionable existe?
        │     → envía descripción + solución + "¿Se solucionó? SI/NO"
        │        ├─ "SI" → marcarResueltoAutogestion() → ticket queda
        │        │          'resuelto_autogestion', fin de la conversación
        │        └─ "NO" → pasa a ofrecer horarios de visita (abajo)
        │
        └─ ¿No tiene solución autogestionable (ej. luz PON en rojo)?
              → envía descripción + "Vamos a coordinar una visita técnica"
              → pasa a ofrecer horarios de visita

Ofrecer horarios de visita:
  → proximosSlotsDisponibles() → menú numerado (hasta 8 opciones)
  → Cliente responde un número → agendarVisita(ticketId, fecha, hora)
      ├─ éxito → ticket queda 'agendado', confirma fecha/hora + grupo asignado
      └─ (carrera: alguien tomó ese cupo primero) → re-ofrece horarios frescos
```

Estados de conversación usados (`whatsapp_conversaciones.esperando`): `problema_soporte`, `confirmacion_solucion_soporte`, `slot_visita_soporte`. El comando universal `0` (ver 12.6) funciona en cualquier punto de este flujo igual que en los demás.

**Archivo real:** `server/src/services/whatsappBot.ts` — funciones `ofrecerHorariosVisita`, `textoMenuProblemas`, `textoMenuSlots`, y los bloques `if (estado.esperando === ESPERANDO_PROBLEMA_SOPORTE)` / `ESPERANDO_CONFIRMACION_SOLUCION` / `ESPERANDO_SLOT_VISITA`.

---

## 12.4 Rutas del backend

`server/src/routes/soporte.ts`, montado en `/api/soporte`:

| Método | Ruta | Uso |
|---|---|---|
| GET/POST/PATCH/DELETE | `/problemas` | CRUD del catálogo de problemas comunes |
| GET/POST/PATCH/DELETE | `/grupos` | CRUD de los grupos de coordinación |
| GET | `/tickets?estado=&fecha=` | Lista para el panel — join con `clientes`, `contratos`, `soporte_grupos` |
| POST | `/tickets` | Alta manual desde el panel (`canal: 'panel'`) — mismo esquema que crea el bot |
| PATCH | `/tickets/:id` | Cambiar estado / grupo / notas — `estado: 'resuelto'` fija `resuelto_at` automáticamente |
| GET | `/disponibilidad?cantidad=` | Mismos cupos que ofrece el bot — usado por el panel para agendar manualmente con las mismas reglas |
| POST | `/tickets/:id/agendar` | Agenda una visita (`{ fecha, hora }`) — llama al mismo `agendarVisita` que usa el bot |

---

## 12.5 Panel: `SoporteView.vue`

Tres pestañas:

1. **Tickets** — tabla con cliente/contrato, problema, canal (WhatsApp o Panel), estado (select inline), fecha/hora de visita, grupo asignado (select inline), y una acción "Agendar" que despliega los mismos horarios disponibles que ofrece el bot.
2. **Problemas comunes** — CRUD del catálogo: título (lo que ve el cliente en el menú), descripción, solución autogestionable (vacío = siempre va a visita), orden, activo/inactivo.
3. **Grupos de coordinación** — CRUD de los grupos (los 4 iniciales), con toggle activo/inactivo — un grupo inactivo libera su capacidad en los cálculos de disponibilidad automáticamente.

Store: `src/stores/soporte.ts` (Pinia) — envuelve los 7 endpoints de 12.4. Tipos: `src/types/soporte.ts`.

Ruta: `/soporte` en `src/router/index.ts` — entrada activa en el sidebar (`src/components/layout/AppSidebar.vue`), movida del arreglo `upcoming` (deshabilitado) al arreglo `nav` (activo) el 30/09/2026.

---

## 12.6 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- Frontend: src/views/, src/stores/, src/components/
- BD: Supabase PostgreSQL con RLS por tenant_id
- Ya existe el bot de WhatsApp (server/src/services/whatsappBot.ts,
  server/src/services/whatsapp.ts) con un menú principal y un patrón de
  estado de conversación en whatsapp_conversaciones.esperando/datos
- Ya existe identificarCliente por número de WhatsApp (buscarCliente,
  comparando clientes.telefono) — NO pedir nombre ni número de contrato

Implementa el MÓDULO DE SOPORTE TÉCNICO con agenda de visitas:

1. Migración SQL (supabase/migrations/):
   - soporte_grupos: tenant_id, nombre, activo — unique(tenant_id, nombre)
   - soporte_problemas: tenant_id, titulo, descripcion_cliente,
     solucion_autogestionable (nullable — si es null siempre requiere
     visita), requiere_visita boolean, orden, activo
   - soporte_tickets: tenant_id, cliente_id, contrato_id, problema_id,
     problema_titulo (snapshot), canal ('whatsapp'|'panel'), telefono,
     estado ('pendiente'|'resuelto_autogestion'|'agendado'|'en_proceso'|
     'resuelto'|'cancelado'), grupo_id, fecha_visita, hora_visita
     (check between 8 and 19), notas, resuelto_at
   - RLS estándar en las tres tablas
   - Seed: 4 grupos + 5 problemas de ejemplo por tenant existente

2. server/src/services/soporteService.ts:
   - HORA_INICIO=8, HORA_FIN=19 (bloques de 1 hora, último empieza a las 19)
   - listarProblemasActivos(tenantId)
   - proximosSlotsDisponibles(tenantId, cantidad, maxDias) — capacidad de
     cada bloque = cantidad de grupos activos; no ofrece bloques de hoy ya
     pasados
   - crearTicket(input), marcarResueltoAutogestion(tenantId, ticketId)
   - agendarVisita(tenantId, ticketId, fecha, hora) — asigna el primer
     grupo activo libre en ese bloque exacto; lanza error si ya no hay cupo

3. server/src/routes/soporte.ts montado en /api/soporte:
   - CRUD /problemas, CRUD /grupos
   - GET /tickets?estado=&fecha= (con joins a clientes/contratos/grupos)
   - POST /tickets (canal panel), PATCH /tickets/:id
   - GET /disponibilidad?cantidad=
   - POST /tickets/:id/agendar { fecha, hora }

4. Integra en whatsappBot.ts la opción "Reportar una falla" del menú:
   - Identifica al cliente SOLO por su número de WhatsApp (ya existe
     buscarCliente) — si no hay coincidencia, responde que no tiene
     servicio activo y NO pide ningún dato adicional
   - Si lo encuentra: lista los problemas activos numerados
   - Al elegir uno: crea el ticket
     - si tiene solucion_autogestionable: la envía y pregunta "¿Se
       solucionó? SI/NO" — SI cierra el ticket, NO pasa a agendar
     - si no tiene: pasa directo a agendar
   - Ofrecer horarios: usa proximosSlotsDisponibles, menú numerado
   - Al elegir un horario: agendarVisita — si falla por cupo ocupado,
     re-ofrece horarios frescos en vez de dejar al cliente sin salida
   - Mismo comando universal "0" que el resto del bot, en cada paso

5. src/types/soporte.ts, src/stores/soporte.ts (Pinia envolviendo los
   7 endpoints), src/views/soporte/SoporteView.vue con 3 pestañas:
   Tickets (tabla + cambio de estado/grupo inline + botón Agendar que
   usa /disponibilidad y /agendar), Problemas comunes (CRUD), Grupos de
   coordinación (CRUD)

6. Router: agrega /soporte en src/router/index.ts. Sidebar: activa la
   entrada "Soporte" (si existe deshabilitada en un arreglo "upcoming",
   muévela al arreglo activo con su ruta).

RESTRICCIONES IMPORTANTES:
- La identificación del cliente en TODO el flujo es solo por número de
  WhatsApp — nunca pedir ni confiar en nombre o número de contrato
  tecleados por el usuario.
- El cliente nunca elige el grupo de coordinación — el sistema lo asigna
  automáticamente al agendar.
- Reutiliza la misma lógica de disponibilidad/agenda (soporteService.ts)
  tanto desde el bot como desde el panel — nunca la dupliques.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] Las 3 tablas existen con RLS y los 4 grupos + problemas de ejemplo quedaron sembrados
- [ ] El bot identifica al cliente solo por número de WhatsApp — probar con un número no registrado y confirmar el mensaje de "sin servicio activo"
- [ ] Un problema con solución autogestionable pregunta SI/NO antes de ofrecer visita
- [ ] Un problema sin solución autogestionable (ej. luz PON en rojo) pasa directo a ofrecer horarios
- [ ] Dos tickets no pueden terminar agendados en el mismo grupo, misma fecha y misma hora
- [ ] El panel (`/soporte`) permite gestionar tickets, problemas y grupos, y agendar con los mismos cupos que ve el bot
- [ ] La entrada "Soporte" del sidebar está activa (no en el bloque de módulos deshabilitados)

## Notas Técnicas

- **No hay portal de cliente separado ni app móvil de campo** para este módulo (a diferencia del diseño de `09-soporte.md`) — toda la gestión de tickets ocurre desde el panel del staff; el cliente solo interactúa por WhatsApp.
- `agendarVisita` no usa un lock explícito de base de datos — el riesgo de que dos citas choquen en el mismo (grupo, fecha, hora) exacto se considera remoto al volumen de un ISP pequeño; se prioriza simplicidad sobre una solución con locks/transacciones más compleja.
- La agenda del bot y la del panel comparten exactamente el mismo servicio (`soporteService.ts`) — evita que las reglas de horario/capacidad se dupliquen o diverjan entre los dos caminos.
