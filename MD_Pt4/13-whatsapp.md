# FASE 13 — Bot de WhatsApp (Baileys)

## ISP Manager Fosmikro — Curso de Desarrollo

> Este módulo documenta la implementación **real** que corre hoy en Fosmikro/GOATISP — un bot conectado con el número de WhatsApp propio del ISP (protocolo WhatsApp Web vía Baileys), no la API oficial de WhatsApp Business que aparece mencionada en el MEGA PROMPT del curso (`curso/00-indice-general.md`, Fase 14). Úsalo cuando quieras recrear exactamente lo que ya funciona en producción.

---

## Tabla de Contenidos

- [13.0 Arquitectura](#130-arquitectura)
- [13.1 Conexión y sesión (QR)](#131-conexión-y-sesión-qr)
- [13.2 Modelo de datos](#132-modelo-de-datos)
- [13.3 Deduplicación de mensajes](#133-deduplicación-de-mensajes)
- [13.4 Identificación del cliente: solo por número de WhatsApp](#134-identificación-del-cliente-solo-por-número-de-whatsapp)
- [13.5 Flujo del bot: cambio de WiFi](#135-flujo-del-bot-cambio-de-wifi)
- [11.5b Flujo del bot: soporte técnico (ver `12-soporte.md`)](#115b-flujo-del-bot-soporte-técnico-ver-19-soportemd)
- [13.6 Comando universal "0"](#136-comando-universal-0)
- [13.7 Pantalla de administración](#137-pantalla-de-administración)
- [13.8 Prompt Claude — Crear el módulo completo](#138-prompt-claude--crear-el-módulo-completo)
- [13.9 Incidente real: procesos zombis y sesión invalidada](#139-incidente-real-procesos-zombis-y-sesión-invalidada)

---

## 13.0 Arquitectura

El bot **no usa la API oficial de WhatsApp Business** (que requiere aprobación de Meta y cuesta por conversación). Usa **Baileys**, una librería que implementa el protocolo de WhatsApp Web: el número del ISP se vincula igual que si abrieras WhatsApp Web desde el navegador, escaneando un QR una sola vez.

| Capa | Tecnología |
|------|------------|
| Conexión WhatsApp | `baileys` (protocolo WhatsApp Web, Node.js) |
| Persistencia de sesión | `makeCacheableSignalKeyStore` + carpeta de auth en disco |
| Backend | Hono — rutas bajo `/api/whatsapp/*` |
| Base de datos | Supabase (conversaciones y mensajes, con `tenant_id`) |
| Vínculo con negocio | Consulta directa a la tabla `clientes` por nombre del titular |
| Vínculo con hardware | GenieACS (TR-069) para cambios de WiFi |

Un solo número de WhatsApp sirve a **todo el tenant** — no es un número por cliente ni por técnico.

---

## 13.1 Conexión y sesión (QR)

```typescript
// server/src/lib/whatsapp.ts (esquema real)
import makeWASocket, { useMultiFileAuthState, makeCacheableSignalKeyStore } from 'baileys'

const { state, saveCreds } = await useMultiFileAuthState('./whatsapp-auth')

const sock = makeWASocket({
  auth: {
    creds: state.creds,
    // OBLIGATORIO: sin este wrapper aparecen errores "Bad MAC" al descifrar
    // mensajes entrantes — Baileys necesita cachear las claves de sesión.
    keys: makeCacheableSignalKeyStore(state.keys, logger),
  },
  // OBLIGATORIO: sin este callback, los mensajes salientes quedan colgados
  // en "esperando este mensaje" cuando WhatsApp pide un recibo de reintento.
  getMessage: async (key) => mensajesEnviados.get(key.id),
})

sock.ev.on('creds.update', saveCreds)
sock.ev.on('connection.update', (update) => {
  if (update.qr) /* mostrar QR en la pantalla de administración */
  if (update.connection === 'close') /* reintentar conexión */
})
```

**Dos bugs reales que hay que resolver, no opcionales:**

1. **"Bad MAC" al descifrar** → falta envolver `state.keys` con `makeCacheableSignalKeyStore`.
2. **Mensajes salientes atascados** → falta el callback `getMessage`, que debe devolver el mensaje ya enviado (cachéalo en un `Map` por `key.id` al enviarlo) para que Baileys pueda responder a los recibos de reintento de WhatsApp.

---

## 13.2 Modelo de datos

```sql
create table whatsapp_conversaciones (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id),
  telefono      text not null,          -- numero del cliente, formato E.164
  estado        text not null default 'menu',  -- 'menu' | 'esperando_nombre' | 'esperando_dato_wifi' | ...
  cliente_id    uuid references clientes(id),
  datos         jsonb,                  -- lo que se va acumulando durante la conversación
  actualizado_at timestamptz not null default now()
);

create table whatsapp_mensajes (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references tenants(id),
  telefono      text not null,
  direccion     text not null,          -- 'entrante' | 'saliente'
  texto         text,
  wa_message_id text,                   -- id real de WhatsApp, para deduplicar
  created_at    timestamptz not null default now()
);

create unique index whatsapp_mensajes_dedup
  on whatsapp_mensajes (tenant_id, wa_message_id)
  where wa_message_id is not null;
```

RLS igual que el resto del sistema: `tenant_id = (select tenant_id from perfiles where id = auth.uid())`.

---

## 13.3 Deduplicación de mensajes

Baileys puede entregar el mismo mensaje más de una vez (reconexiones, reintentos de WhatsApp). Sin deduplicar, el bot repite su respuesta o corrompe el estado de la conversación.

**Solución real:** insertar cada mensaje con su `wa_message_id`, protegido por el índice único de arriba. Si la inserción falla con el código de Postgres `23505` (violación de unicidad), significa que ya se procesó — se descarta en silencio, sin responder de nuevo.

```typescript
const { error } = await supabase.from('whatsapp_mensajes').insert({ ...msg, wa_message_id: id })
if (error?.code === '23505') return // ya procesado, no seguir
```

---

## 13.4 Identificación del cliente: solo por número de WhatsApp

**Cambio de diseño real (30/09/2026):** la versión original de este bot pedía al cliente que escribiera el *nombre del titular* o el *número de contrato* antes de entregar cualquier dato. Se eliminó por completo — cualquiera puede teclear el nombre o el número de contrato de otra persona y el bot se lo entregaría igual, sin verificar identidad real.

**Regla actual:** toda opción que entrega datos del servicio (consultar plan, reportar una falla/soporte, cambiar WiFi) se resuelve **únicamente** por el número de WhatsApp desde el que escribe el cliente, comparado contra `clientes.telefono`:

```typescript
// server/src/services/whatsappBot.ts
function mismoTelefono(a: string, b: string): boolean {
  // Compara solo los ultimos 9 digitos — no depende de que el prefijo de
  // pais este guardado igual en ambos lados (a veces con "0" inicial,
  // a veces con "593").
  const da = a.replace(/\D/g, '')
  const db = b.replace(/\D/g, '')
  return da.length >= 7 && db.length >= 7 && da.slice(-9) === db.slice(-9)
}

async function buscarCliente(telefono: string) {
  const { data } = await supabaseAdmin
    .from('clientes')
    .select('id, nombre_completo, telefono')
    .eq('tenant_id', env.defaultTenantId)
    .not('telefono', 'is', null)
  return (data ?? []).find((c) => c.telefono && mismoTelefono(c.telefono, telefono)) ?? null
}
```

`buscarCliente(telefono)` se ejecuta **una sola vez, al inicio de `manejarMensajeEntrante`**, antes de mirar el menú o el estado de la conversación. El resultado (`cliente` o `null`) se reutiliza en las tres opciones que necesitan datos del servicio:

1. El cliente escribe cualquier cosa → el bot responde con el menú principal.
2. El cliente elige una opción que requiere datos del servicio (**1** consultar plan, **2** reportar falla/soporte, **4** cambiar WiFi):
   - Si `buscarCliente` **no** encontró coincidencia → responde *"No encontramos ningún servicio activo registrado con este número de WhatsApp. En un momento un asesor comercial te contactará para ayudarte a contratar un plan."* y marca el mensaje `requiere_atencion` para la bandeja del panel. No se le pide nombre ni número de contrato — no hay forma de "intentarlo de nuevo" con otro dato.
   - Si lo encontró → sigue directo con el flujo de esa opción, usando `cliente.id` / `cliente.nombre_completo`.
3. Vuelve al menú principal.

**Un número no registrado es un contacto comercial, no un ticket de soporte (30/09/2026):** a propósito, el mensaje de "sin servicio" deriva a un **asesor comercial**, distinto del "Hablar con un asesor" genérico de la opción **3** del menú (pensado para clientes ya existentes). La lógica: si el número no está en `clientes`, lo más probable es que sea alguien interesado en contratar, no un cliente con una falla — se marca `requiere_atencion` igual, así que aparece en la misma bandeja del panel, pero el texto que recibe el contacto ya lo encamina como una venta potencial, no como un reclamo.

**Consecuencia práctica:** el teléfono registrado en la ficha del cliente (`clientes.telefono`) tiene que ser el número real desde el que ese cliente va a escribir por WhatsApp. Si un cliente escribe desde un número distinto al registrado (celular prestado, número nuevo), el bot lo trata como "sin servicio" (y por tanto como posible venta) — hay que actualizar `clientes.telefono` desde el panel antes de que pueda usar el bot normalmente.

---

## 13.5 Flujo del bot: cambio de WiFi

Este es el flujo que sí toca hardware real, vía TR-069/GenieACS (no vía la OLT):

1. El cliente elige la opción de cambiar WiFi — se identifica solo por su número de WhatsApp (ver 13.4), no se le pide nombre ni contrato.
2. El bot resuelve el CPE del cliente: contrato más reciente de ese cliente → `tr069_devices.contrato_id` (el mismo que usa el panel en Administración ONT).
3. Pide el nuevo SSID y/o clave.
4. El backend llama a GenieACS (`SetParameterValues` sobre el `WLANConfiguration` correspondiente).
5. GenieACS aplica el cambio la próxima vez que el CPE hace *inform* o vía *connection-request* si el CPE es alcanzable.
6. El bot confirma el cambio por el mismo chat.

> Importante: este flujo es **independiente de la marca de OLT** del cliente (Huawei o VSOL) — TR-069 se resuelve por el serial del CPE, no por la posición en la OLT.

---

## 11.5b Flujo del bot: soporte técnico (ver `12-soporte.md`)

La opción **2** del menú ("Reportar una falla") activa el módulo de Soporte completo: catálogo de problemas comunes con solución autogestionable, creación de ticket, y agenda de visita técnica en bloques de 1 hora (8:00-20:00) repartidos entre los grupos de coordinación activos. Documentado en detalle en `12-soporte.md` — la identificación del cliente sigue exactamente la regla de 13.4 (solo por número de WhatsApp).

---

## 13.6 Comando universal "0"

En cualquier punto de la conversación, si el cliente escribe `0`, el bot **abandona el flujo actual** y vuelve al menú principal, sin importar en qué `estado` esté la conversación. Esto evita que un cliente quede "atrapado" en un flujo a medias (por ejemplo, escribiendo un nombre que nunca coincide).

```typescript
if (textoRecibido.trim() === '0') {
  await actualizarEstado(telefono, 'menu')
  return enviarMenuPrincipal(telefono)
}
```

---

## 13.7 Pantalla de administración

- `src/views/whatsapp/WhatsappView.vue`
- Muestra el estado de conexión (conectado / esperando QR / desconectado) con el QR renderizado (`qrcode` npm package) cuando aplica.
- Bandeja de conversaciones recientes con su último mensaje y estado.
- Botón para reiniciar la sesión si queda en un estado inconsistente.

---

## 13.8 Prompt Claude — Crear el módulo completo

```
Eres un desarrollador senior Vue 3 + TypeScript + Hono + Supabase.

Proyecto: Fosmikro ISP Manager (GOATISP)
- Backend: server/src/index.ts (Hono), rutas en server/src/routes/
- Frontend: src/views/, src/stores/, src/components/
- BD: Supabase PostgreSQL con RLS por tenant_id
- Multi-tenant: cada query incluye .eq('tenant_id', tenantId)
- Ya existe el módulo de clientes (tabla `clientes`, columna `nombre_completo`)
  y el módulo TR-069 (tabla `tr069_devices`, indexada por `cpe_serial`)

Implementa un bot de atención automática por WhatsApp usando Baileys
(protocolo WhatsApp Web, NO la API oficial de WhatsApp Business):

1. server/src/lib/whatsapp.ts
   - makeWASocket con auth persistida en disco (useMultiFileAuthState)
   - Envuelve las keys con makeCacheableSignalKeyStore (evita errores "Bad MAC")
   - Implementa getMessage cacheando mensajes salientes en un Map por key.id
     (evita que los mensajes queden "esperando este mensaje")
   - Emite el QR de vinculación cuando no hay sesión activa
   - Reconexión automática si se cae la sesión

2. Migración SQL (supabase/migrations/):
   - whatsapp_conversaciones: tenant_id, telefono, estado, cliente_id, datos jsonb
   - whatsapp_mensajes: tenant_id, telefono, direccion, texto, wa_message_id
   - Índice único (tenant_id, wa_message_id) para deduplicar mensajes entrantes
   - RLS estándar del proyecto en ambas tablas

3. server/src/routes/whatsapp.ts
   - GET  /api/whatsapp/status → estado de conexión + QR si aplica
   - POST /api/whatsapp/restart → reinicia la sesión
   - GET  /api/whatsapp/conversaciones → bandeja con último mensaje de cada una

4. Lógica del bot (máquina de estados por conversación, guardada en
   whatsapp_conversaciones.estado):
   - Estado "menu": responde con las opciones (consultar plan, cambiar WiFi, hablar con soporte)
   - Estado "esperando_nombre": busca en clientes.nombre_completo (ilike),
     maneja 0 coincidencias / 1 coincidencia / varias coincidencias
   - Al encontrar el cliente: responde plan + velocidad + precio + estado del contrato
   - Flujo de cambio de WiFi: identifica cliente → busca su tr069_devices por serial →
     pide SSID/clave nuevos → llama a GenieACS (SetParameterValues) → confirma
   - Comando universal: si el texto recibido es exactamente "0", en cualquier
     estado, vuelve a "menu" inmediatamente
   - Deduplicación: antes de procesar, inserta el mensaje con su wa_message_id;
     si la inserción falla por unicidad (código Postgres 23505), ignora el mensaje

5. src/stores/whatsapp.ts (Pinia) y src/views/whatsapp/WhatsappView.vue
   - Muestra estado de conexión y QR (usa la librería qrcode para renderizarlo)
   - Bandeja de conversaciones recientes
   - Botón "Reiniciar sesión"

RESTRICCIONES IMPORTANTES:
- No uses la API oficial de WhatsApp Business ni Twilio — es Baileys puro,
  vinculado al número real del ISP por QR.
- El bot corre dentro del mismo proceso backend (Node), no es un servicio aparte.
- Todos los textos del bot en español, tono cercano pero profesional.
- Nunca expongas la sesión de WhatsApp (carpeta de auth) al frontend.

Genera todos los archivos completos, listos para copiar, sin omitir ninguna sección.
```

---

## Checklist de Implementación

- [ ] Conexión Baileys estable (QR se muestra, sesión persiste tras reiniciar el backend)
- [ ] `makeCacheableSignalKeyStore` envolviendo las keys (sin errores "Bad MAC")
- [ ] `getMessage` implementado (sin mensajes atascados "esperando este mensaje")
- [ ] Deduplicación por `wa_message_id` funcionando (probar reenviar el mismo mensaje)
- [ ] Flujo "consultar plan" responde correctamente con 0 / 1 / varias coincidencias
- [ ] Flujo "cambiar WiFi" aplica el cambio real en GenieACS
- [ ] El comando `0` regresa al menú desde cualquier estado
- [ ] Pantalla de administración muestra el QR y el estado de conexión en vivo

## Notas Técnicas

- Baileys no requiere ningún costo por conversación ni aprobación de Meta — es el trade-off frente a la API oficial: no hay soporte oficial y una vinculación mal manejada puede baclear el número.
- El estado de la conversación (`whatsapp_conversaciones.estado`) es la única fuente de verdad de "en qué paso está" cada cliente — nunca se infiere del historial de mensajes.
- El vínculo con TR-069 es por **serial del CPE**, no por OLT — funciona igual para clientes en OLT Huawei o VSOL sin código adicional.

---

## 13.9 Incidente real: procesos zombis y sesión invalidada

**Qué pasó (30/09/2026):** un cliente reportó que los mensajes del bot le llegaban como "Esperando este mensaje" en el teléfono, aunque en WhatsApp Web sí se veían. El diagnóstico inicial (revisar logs de Baileys con nivel `debug`) mostró errores reales de descifrado (`SessionError: No matching sessions found for message`) contra ese contacto puntual, identificado por WhatsApp con un ID anónimo `@lid` además de su número normal.

Se intentó primero borrar los archivos de sesión Signal de ese contacto (`session-<id>.0.json`, `session-<id>.76.json`) dentro de `.whatsapp-session/` — no resolvió nada; los mismos errores volvieron a los pocos minutos.

**Causa raíz real:** al revisar los procesos de Node corriendo en la máquina (`Get-CimInstance Win32_Process | Where CommandLine -like '*server/src/index.ts*'`), aparecieron **16 procesos backend acumulados desde días atrás** (algunos desde el 16 de septiembre) — cada reinicio de `npm run dev:server` en sesiones de trabajo anteriores había dejado el proceso anterior corriendo en vez de reemplazarlo, y cada uno abría su **propia conexión Baileys con la misma sesión guardada en disco**.

Con 16 conexiones simultáneas actuando como el mismo dispositivo vinculado, WhatsApp terminó por expulsar la sesión con un conflicto real:

```
stream:error code 401 — { tag: "conflict", attrs: { type: "device_removed" } }
```

A partir de ahí, **cualquier intento de reconectar con esas credenciales fallaba** ("Connection Failure" durante el handshake), porque el dispositivo ya estaba invalidado del lado de los servidores de WhatsApp, no solo localmente.

**Solución real:**
1. Matar **todos** los procesos backend zombis (`Stop-Process -Force` por cada `ProcessId` encontrado) y dejar exactamente uno corriendo.
2. Borrar `.whatsapp-session/` por completo (las credenciales ya estaban muertas del lado de WhatsApp, conservarlas no servía de nada).
3. Reiniciar el backend → genera un QR nuevo → volver a vincular escaneando desde el teléfono del número de servicio.

**Regla operativa para evitar que se repita:**
- Antes de levantar `npm run dev:server`, verificar que no quede un proceso anterior escuchando en el puerto (`netstat -ano | grep :3000`, o en PowerShell `Get-CimInstance Win32_Process -Filter "Name='node.exe'"` filtrando por `server/src/index.ts`).
- **Nunca debe haber más de un proceso backend corriendo contra la misma carpeta `.whatsapp-session/`** — es la causa directa de conflictos de sesión y expulsión del dispositivo por parte de WhatsApp.
- Un `EADDRINUSE` al arrancar el backend es la señal de alerta: significa que ya hay otro proceso vivo, no hay que ignorarlo ni levantar uno nuevo en otro puerto — hay que matar el proceso viejo primero.
