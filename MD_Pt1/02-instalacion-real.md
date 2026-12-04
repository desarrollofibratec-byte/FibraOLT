# FASE 2 — Instalación completa (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Este documento reemplaza a `01-instalacion-software.md` para efectos de **levantar el proyecto real** (no solo el software base del curso). Documenta la arquitectura completa tal como corre hoy en Fosmikro/GOATISP: frontend, backend, base de datos, GenieACS/TR-069, y el bot de WhatsApp — con los nombres de archivo, variables de entorno y comandos reales, no los genéricos del MEGA PROMPT. Úsalo para levantar el proyecto desde cero en una máquina nueva.

---

## Tabla de Contenidos

- [2.0 Arquitectura de conjunto](#20-arquitectura-de-conjunto)
- [2.1 Requisitos previos](#21-requisitos-previos)
- [2.2 Clonar e instalar dependencias](#22-clonar-e-instalar-dependencias)
- [2.3 Supabase: proyecto y variables de entorno](#23-supabase-proyecto-y-variables-de-entorno)
- [2.4 Aplicar las migraciones](#24-aplicar-las-migraciones)
- [2.5 GenieACS + MongoDB (TR-069)](#25-genieacs--mongodb-tr-069)
- [2.6 Levantar el proyecto en desarrollo](#26-levantar-el-proyecto-en-desarrollo)
- [2.7 Vincular WhatsApp (Baileys)](#27-vincular-whatsapp-baileys)
- [2.8 Crear el primer usuario y tenant](#28-crear-el-primer-usuario-y-tenant)
- [2.9 Despliegue on-prem (producción)](#29-despliegue-on-prem-producción)
- [2.10 Regla operativa: un solo proceso backend](#210-regla-operativa-un-solo-proceso-backend)
- [2.11 Checklist de instalación](#211-checklist-de-instalación)
- [2.12 Migrar a otro computador](#212-migrar-a-otro-computador)

---

## 2.0 Arquitectura de conjunto

```
┌─────────────────────┐      ┌──────────────────────┐
│  Frontend (Vite)     │      │  Backend (Hono)       │
│  Vue 3 + TS + Pinia  │◄────►│  server/src/index.ts  │
│  puerto 5173         │ /api │  puerto 3000          │
└─────────────────────┘ proxy└──────────┬────────────┘
                                          │
              ┌───────────────────────────┼───────────────────────────┐
              │                           │                           │
      ┌───────▼────────┐        ┌─────────▼─────────┐        ┌───────▼────────┐
      │ Supabase        │        │ GenieACS (Docker)  │        │ WhatsApp        │
      │ Postgres + Auth │        │ NBI :7557          │        │ (Baileys, sesión│
      │ (nube)          │        │ CWMP :7547 ← ONTs  │        │ QR en disco)    │
      └─────────────────┘        │ Mongo :27017       │        └─────────────────┘
                                  └────────────────────┘
```

| Pieza | Dónde vive | Notas |
|---|---|---|
| Frontend | `src/` — Vite sirve en `:5173`, proxya `/api` al backend | Vue 3 + TypeScript + Tailwind CSS 4 + Pinia + Vue Router |
| Backend | `server/src/` — Hono en `:3000` | Un solo proceso Node; **nunca correr dos a la vez** (ver 2.10) |
| Base de datos | Supabase (nube) | Postgres + Auth + RLS multi-tenant — no corre local |
| TR-069 / GenieACS | Docker (`docker-compose.yml`) | Mongo propio (`:27017`, solo para GenieACS, no para fosmikro) + GenieACS (`drumsergio/genieacs`, NBI `:7557`, CWMP `:7547`, UI `:3001`) |
| WhatsApp | Proceso backend (Baileys) | Sesión persistida en `server/.whatsapp-session/` — se vincula una vez por QR |
| FreeRADIUS | Docker (opcional) | Solo si el ISP usa autenticación PPPoE/RADIUS — comentado por defecto |

---

## 2.1 Requisitos previos

| Software | Versión mínima | Verificar con |
|---|---|---|
| Node.js | 20+ (probado en 24) | `node -v` |
| npm | 10+ | `npm -v` |
| Git | cualquiera reciente | `git --version` |
| Docker Desktop | con soporte WSL2 (Windows) | `docker --version` |
| Cuenta Supabase | gratuita | https://app.supabase.com |

No hace falta instalar Postgres, MongoDB ni GenieACS "a mano" en el sistema — todo lo que no es Node corre en contenedores Docker o en la nube (Supabase).

---

## 2.2 Clonar e instalar dependencias

```bash
git clone <repo> fosmikro
cd fosmikro
npm install
```

Un solo `package.json` en la raíz cubre frontend y backend — no hay un segundo `npm install` dentro de `server/`.

**Scripts reales (`package.json`):**

| Script | Qué hace |
|---|---|
| `npm run dev` | Levanta frontend (Vite, `:5173`) y backend (`tsx watch`, `:3000`) juntos, vía `concurrently` |
| `npm run dev:client` | Solo el frontend (Vite) |
| `npm run dev:server` | Solo el backend (`tsx watch server/src/index.ts` — recarga sola al editar) |
| `npm run build` | Type-check (`vue-tsc -b`) + build de producción del frontend |
| `npm start` | Backend en modo producción (sin watch) |
| `npm run db:migrate` | Aplica las migraciones pendientes de `supabase/migrations/` (ver 2.4) |

---

## 2.3 Supabase: proyecto y variables de entorno

1. Crea un proyecto nuevo en https://app.supabase.com.
2. Copia el archivo de ejemplo: `cp .env.example .env`.
3. Completa **estas variables** en `.env` — el `.env.example` del repo no lista todas las que el código realmente exige o usa, así que van completas aquí:

```bash
# --- Supabase (Settings > API) ---
VITE_SUPABASE_URL=https://TU_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...           # pública, segura para el frontend
SUPABASE_SERVICE_ROLE_KEY=eyJ...        # PRIVADA — solo backend, nunca al frontend

# --- Conexión directa a Postgres (Settings > Database > Connection string) ---
# Requerida por scripts/migrate.ts — NO está en .env.example pero sin esto
# "npm run db:migrate" falla con "Falta DATABASE_URL en .env".
DATABASE_URL=postgresql://postgres:TU_PASSWORD@db.TU_PROJECT_REF.supabase.co:5432/postgres

# --- Backend (Hono) ---
PORT=3000
NODE_ENV=development

# --- Multi-tenant ---
# UUID del tenant por defecto — lo crea la primera migración
# (20260910120000_init_tenants_perfiles.sql). Con un solo ISP en el sistema,
# todo el backend usa este UUID fijo (env.defaultTenantId).
DEFAULT_TENANT_ID=00000000-0000-0000-0000-000000000001

# --- GenieACS NBI (TR-069) ---
# En desarrollo local con Docker (ver 2.5): http://localhost:7557
# En producción on-prem (ver 2.9): http://genieacs:7557 (nombre del servicio Docker)
GENIEACS_NBI=http://localhost:7557
```

> `DATABASE_URL` usa el **puerto 5432 directo** (no el *pooler* de PgBouncer en 6543) — `scripts/migrate.ts` corre cada migración dentro de una transacción (`begin`/`commit`/`rollback`), y el modo *transaction pooling* de PgBouncer no soporta bien sesiones largas con `begin` explícito.

---

## 2.4 Aplicar las migraciones

```bash
npm run db:migrate
```

Qué hace `scripts/migrate.ts` (no usa la CLI de Supabase, es un runner propio):

- Lee todos los archivos `.sql` de `supabase/migrations/`, ordenados por nombre (de ahí el prefijo `AAAAMMDDHHmmss_` en cada uno).
- Lleva registro de lo ya aplicado en `public._migrations_aplicadas` — correrlo de nuevo solo aplica lo nuevo, es seguro repetirlo.
- **Cada archivo corre envuelto en una transacción** (`begin` ... `commit`, con `rollback` si algo falla) — si una migración falla a la mitad, **no** deja tablas a medio crear; corrige el `.sql` y vuelve a correr `npm run db:migrate`.

Al momento de escribir esto hay **68 migraciones** (actualizado 14/10/2026) — desde `20260910120000_init_tenants_perfiles.sql` (tenants, perfiles, RLS base) hasta `20261023100000_compras_manual.sql` (carga manual de Compras, ver `16-compras-ventas-usuarios.md`). Todo lo agregado entre esas dos fechas (Facturación/Contabilidad NIIF, Compras, Ventas, Bodegas, Usuarios y Privilegios — ver `15-facturacion-contabilidad-niif.md` y `16-compras-ventas-usuarios.md`) es solo tablas/rutas nuevas sobre la misma arquitectura: **no agrega ningún servicio ni variable de entorno nueva** a lo que ya describe este documento. No hace falta aplicarlas a mano ni en orden manual — el runner ya lo hace.

---

## 2.5 GenieACS + MongoDB (TR-069)

Necesario solo si el ISP gestiona CPEs por TR-069 (ONTs con WiFi remoto, ver `08-tr069-genieacs.md`). El resto del sistema (clientes, OLT, MikroTik, Soporte) funciona sin esto.

```bash
docker compose up -d
```

Levanta (`docker-compose.yml`):

| Servicio | Puertos | Para qué |
|---|---|---|
| `mongodb` (Mongo 6) | `27017` | Base de datos propia de GenieACS — **no** es la BD de fosmikro (esa es Supabase) |
| `genieacs` (`drumsergio/genieacs:1.2.16.6`) | `7547` CWMP, `7557` NBI, `7567` FS, `3001` UI | Un solo contenedor corre los 4 roles de GenieACS. El backend de fosmikro solo habla con el NBI (`7557`, ver `GENIEACS_NBI`) |
| `freeradius` (opcional) | `1812/udp`, `1813/udp`, `3799/udp` | Comentar en el `.yml` si el ISP no usa PPPoE/RADIUS — requiere tu propio `./radius/raddb` |

> **Nota real:** la imagen oficial `genieacs/genieacs` no existe en Docker Hub — se usa la comunitaria `drumsergio/genieacs`, activamente mantenida, que corre `cwmp+nbi+fs+ui` en un solo contenedor en vez de 4 separados.

Confirmar que el NBI responde:

```bash
curl http://localhost:7557/devices
```

---

## 2.6 Levantar el proyecto en desarrollo

```bash
npm run dev
```

Esto levanta frontend y backend juntos (`concurrently`). Verificar:

```bash
curl http://localhost:3000/api/health   # → {"status":"ok","env":"development"}
```

Frontend en http://localhost:5173 — el proxy de Vite (`vite.config.ts`) reenvía todo `/api/*` al backend en `:3000`, así que el frontend nunca necesita saber el puerto del backend directamente.

> El frontend usa `server: { host: true }` en `vite.config.ts` — escucha en todas las interfaces de red, no solo `localhost`. Esto es necesario porque las *connection-request* de TR-069 hacia las ONTs salen desde la IP de LAN de la máquina, no desde `127.0.0.1`.

---

## 2.7 Vincular WhatsApp (Baileys)

El bot de WhatsApp (`13-whatsapp.md`) no usa la API oficial de Meta — usa Baileys (protocolo WhatsApp Web), vinculado por QR una sola vez:

1. Con el backend corriendo, abre el panel → **WhatsApp** en el sidebar.
2. Si no hay sesión, se genera un QR automáticamente (`whatsapp_conexion.qr_actual` en la base de datos).
3. Escanea desde el teléfono del número de servicio del ISP: **WhatsApp → Ajustes → Dispositivos vinculados → Vincular un dispositivo**.
4. Al conectar, la sesión se guarda en `server/.whatsapp-session/` (en disco, fuera de git) — no hace falta re-escanear en cada reinicio del backend mientras esa carpeta exista y sea válida.

**Importante:** esa carpeta le pertenece a **un solo proceso backend a la vez** — ver 2.10.

---

## 2.8 Crear el primer usuario y tenant

El login usa Supabase Auth directamente (no hay registro propio desde el frontend):

1. En el dashboard de Supabase → **Authentication → Users → Add user** — crea el usuario con email/password.
2. La migración inicial ya crea el tenant por defecto (`DEFAULT_TENANT_ID` de tu `.env`) y su fila en `perfiles` se vincula por `auth.uid()` al iniciar sesión (según cómo esté resuelto en `20260910120000_init_tenants_perfiles.sql` — revisa esa migración si necesitas más de un tenant real).
3. Inicia sesión en http://localhost:5173 con ese usuario.

---

## 2.9 Despliegue on-prem (producción)

`docker-compose.onprem.yml` — stack completo con dominio fijo y HTTPS automático (Caddy + Let's Encrypt):

```bash
docker compose -f docker-compose.onprem.yml up -d --build
```

| Servicio | Rol |
|---|---|
| `caddy` | Reverse proxy — HTTPS automático, puertos `80`/`443` |
| `frontend` | Build de producción del frontend, servido por Caddy |
| `backend` | Igual código que en desarrollo, `PORT=3002` interno, `GENIEACS_NBI=http://genieacs:7557` (nombre del servicio Docker, no `localhost`) |
| `mongodb` + `genieacs` | Igual que en desarrollo, dentro de la misma red Docker |

**Requisito de infraestructura:** port-forward `80` y `443` hacia este equipo, y un dominio o DDNS apuntando aquí (configurado en `deploy/Caddyfile`).

**Volumen crítico:** `whatsapp_session:/app/server/.whatsapp-session` — sin este volumen, **cada rebuild del contenedor pide re-escanear el QR desde cero**. Nunca lo elimines salvo que quieras forzar una revinculación real.

---

## 2.10 Regla operativa: un solo proceso backend

**Incidente real (30/09/2026, documentado en `13-whatsapp.md` §13.9):** se acumularon 16 procesos backend de sesiones de desarrollo anteriores, todos corriendo `server/src/index.ts` a la vez contra la misma `.whatsapp-session/`. WhatsApp detectó múltiples conexiones simultáneas actuando como el mismo dispositivo vinculado y expulsó la sesión por conflicto (`stream:error 401, device_removed`), invalidándola también del lado de sus servidores — hubo que borrar la sesión y volver a vincular por QR.

**Antes de correr `npm run dev` o `npm run dev:server`:**

```bash
# Windows (PowerShell) — verificar que no quede un proceso anterior:
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*server/src/index.ts*' } |
  Select-Object ProcessId, CommandLine

# o simplemente revisar el puerto:
netstat -ano | findstr :3000
```

Si aparece un `EADDRINUSE` al arrancar, **no** es seguro ignorarlo ni levantar otro en un puerto distinto — significa que ya hay un proceso backend vivo (posiblemente de días atrás). Hay que matarlo primero (`Stop-Process -Id <PID> -Force` en PowerShell) y luego levantar uno solo.

---

## 2.11 Checklist de instalación

- [ ] `npm install` corrido en la raíz (un solo `package.json`, no hay uno separado en `server/`)
- [ ] `.env` completo — incluyendo `DATABASE_URL` y `GENIEACS_NBI`, que **no** vienen en `.env.example`
- [ ] `npm run db:migrate` corrido sin errores — 46+ migraciones aplicadas, verificable en `select * from public._migrations_aplicadas`
- [ ] `docker compose up -d` levantó `mongodb` + `genieacs`, y `curl http://localhost:7557/devices` responde
- [ ] `npm run dev` levanta frontend (`:5173`) y backend (`:3000`) — `curl http://localhost:3000/api/health` responde `{"status":"ok"}`
- [ ] Usuario creado en Supabase Auth y login funcionando en http://localhost:5173
- [ ] WhatsApp vinculado por QR desde el panel — `whatsapp_conexion.estado = 'conectado'`
- [ ] Confirmado que **un solo proceso** backend corre a la vez antes de dar por buena la instalación

---

## 2.12 Migrar a otro computador

A diferencia de una instalación nueva (2.1-2.8), migrar **reutiliza** credenciales y sesiones existentes — el objetivo es que el sistema siga funcionando igual en la máquina nueva, sin perder el vínculo de WhatsApp ni tener que reconfigurar nada en Supabase.

> **Regla de oro, antes de tocar nada:** esta migración **no es segura hacerla con las dos máquinas corriendo el backend a la vez** — ver 2.10. Dos procesos activos contra la misma sesión de WhatsApp (uno en la máquina vieja, otro en la nueva) provocan exactamente el incidente real documentado en `13-whatsapp.md` §13.9 (WhatsApp expulsa la sesión por conflicto). Apaga la máquina vieja **por completo** antes de levantar la nueva.

### Paso 1 — En la máquina VIEJA: detener todo

```powershell
# Windows — mata cualquier proceso backend corriendo
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*server/src/index.ts*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
```

Si corre on-prem en Docker: `docker compose -f docker-compose.onprem.yml down` (sin `-v`, para no borrar volúmenes si todavía los necesitas para copiar).

### Paso 2 — Qué copiar a la máquina nueva

No hay repositorio git en este proyecto (`fosmikro/` no tiene `.git` todavía) — la copia es de archivos, no `git clone`. Copia la carpeta completa del proyecto **excepto**:

| Carpeta/archivo | Copiar? | Por qué |
|---|---|---|
| Todo el código (`src/`, `server/`, `supabase/`, etc.) | ✅ Sí | El código en sí |
| `.env` | ✅ Sí — **con cuidado** (tiene `SUPABASE_SERVICE_ROLE_KEY`, contraseñas de OLT indirectas vía DB) | Sin esto no arranca nada |
| `server/.whatsapp-session/` | ✅ **Sí, crítico** | Sin esto, pide escanear un QR nuevo — con esto, sigue el mismo número vinculado sin interrupción |
| `node_modules/` | ❌ No | Reinstalar con `npm install` en la máquina nueva — tiene binarios nativos (ssh2, etc.) compilados para el SO/arquitectura de origen, no son portables |
| `.whatsapp-baileys.log`, `whatsapp-debug.log`, `dev-server.log` | ❌ No | Logs locales, no hacen falta |
| Volumen Docker de Mongo (datos de GenieACS) | Opcional | Si no se copia, GenieACS arranca vacío — los dispositivos TR-069 se vuelven a popular solos en su próximo *inform* (no se pierde nada crítico, solo historial viejo de GenieACS) |

### Paso 3 — En la máquina NUEVA: requisitos e instalación

Sigue 2.1-2.2 (Node.js 20+, Docker Desktop, `npm install`) con los archivos ya copiados en vez de `git clone`.

```bash
npm install
docker compose up -d   # mongodb + genieacs (si se usa TR-069)
```

**No hace falta tocar Supabase ni correr `npm run db:migrate` de nuevo** — la base de datos sigue siendo la misma (vive en la nube, no en la máquina), así que el mismo `.env` ya apunta a ella con todo el esquema y los datos intactos.

### Paso 4 — Levantar y verificar

```bash
npm run dev
curl http://localhost:3000/api/health   # → {"status":"ok"}
```

Revisa el panel → **WhatsApp**: debe mostrar `conectado` con el mismo número de siempre, **sin pedir QR** (gracias a haber copiado `server/.whatsapp-session/`). Si pide QR de todos modos, la sesión no se copió bien o quedó corrupta — hay que vincular de cero (ver 2.7).

### Paso 5 — Cosas que dependen de la RED física, no del código

Estas tres cosas están atadas a la ubicación física de la máquina, no se resuelven copiando archivos:

1. **Alcance a las OLTs/equipos de red** (`10.100.0.2`, etc.) — la máquina nueva tiene que estar en la misma LAN (o VPN) que las OLTs para que el backend les llegue por SSH. Si la máquina nueva está en otra red, hace falta VPN o reconfigurar el acceso (ver `10-infraestructura.md`/notas de red del ISP).
2. **Port-forward / DDNS** (`fiberops.sytes.net`, ver `REPLICA-TR069-GENIEACS.md`) — si el acceso remoto al panel depende de un port-forward en el router apuntando a la IP LAN de la máquina vieja, hay que **actualizar esa regla** para apuntar a la IP de la máquina nueva (o configurar DHCP reservado/IP fija para que no cambie de nuevo).
3. **GenieACS CWMP** (puerto `7547`, donde las ONTs mandan su *Inform*) — si las ONTs están configuradas para apuntar a una IP fija de la máquina vieja como su ACS URL, hay que actualizarlo (vía TR-069 `ManagementServer.URL`) o mantener la misma IP en la máquina nueva.

### Checklist de migración

- [ ] Backend de la máquina vieja completamente detenido (`netstat` confirma el puerto libre) antes de levantar la nueva
- [ ] `.env` y `server/.whatsapp-session/` copiados a la máquina nueva
- [ ] `npm install` corrido en la máquina nueva (no se copió `node_modules/`)
- [ ] WhatsApp conectado sin pedir QR nuevo
- [ ] Una ONT real responde a una acción desde el panel (confirma alcance de red a las OLTs)
- [ ] Port-forward/DDNS actualizado si el acceso remoto depende de la IP de la máquina
