# FASE 14 — Streaming IPTV (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Documento generado 14/10/2026. Este módulo no tenía ningún `.md` propio en el curso hasta ahora, pese a estar completo y en uso — es el principal hallazgo al auditar qué módulos reales le faltaban a esta carpeta.

---

## Tabla de Contenidos

- [14.0 Qué es](#140-qué-es)
- [14.1 Modelo de datos](#141-modelo-de-datos)
- [14.2 Catálogo: categorías, contenido (VOD) y canales en vivo](#142-catálogo-categorías-contenido-vod-y-canales-en-vivo)
- [14.3 Transcodificación y relay en vivo](#143-transcodificación-y-relay-en-vivo)
- [14.4 Planes y credenciales (API Xtream Codes)](#144-planes-y-credenciales-api-xtream-codes)
- [14.5 Conteo de conexiones concurrentes](#145-conteo-de-conexiones-concurrentes)
- [14.6 Rutas del backend](#146-rutas-del-backend)
- [Checklist de implementación](#checklist-de-implementación)
- [Notas técnicas — bugs reales ya resueltos](#notas-técnicas--bugs-reales-ya-resueltos)

---

## 14.0 Qué es

Un servicio de TV/VOD propio para los clientes del ISP: catálogo de canales en vivo, películas y series, servido con el protocolo **Xtream Codes** (el mismo que entienden apps IPTV ya existentes como IPTV Smarters Pro o TiviMate) — el cliente solo necesita cargar usuario/contraseña/URL en su app, sin instalar nada propio del ISP.

Migraciones: `20261005100000_streaming.sql`, `..._xtream_ids.sql`, `..._metadata.sql`, `..._planes.sql`.

---

## 14.1 Modelo de datos

| Tabla | Qué guarda |
|---|---|
| `streaming_categorias` | "Listas de reproducción" — tipo `vivo`/`pelicula`/`serie`, con orden. |
| `streaming_contenido` | Películas y series (campo `tipo`), con portada, sinopsis, año — buscable en TMDB. |
| `streaming_episodios` | Episodios de una serie (`streaming_contenido` tipo `serie`). |
| `streaming_canales` | Canales en vivo — `url_origen` (la fuente real que se reempaqueta), `carpeta_hls`, `estado` (detenido/iniciando/transmitiendo). |
| `streaming_credenciales` | Una credencial Xtream por contrato — `usuario`/`password` autogenerados, `max_conexiones` (1-5), `streaming_plan_id`. |
| `streaming_planes` + `streaming_planes_canales` + `streaming_planes_contenido` | Qué canales/contenido puede ver cada plan — una credencial sin plan asignado ve el catálogo completo sin restricción. |

---

## 14.2 Catálogo: categorías, contenido (VOD) y canales en vivo

- **Categorías**: CRUD simple, filtrable por `tipo`.
- **Contenido (películas/series)**: `GET /contenido/buscar-portada` autocompleta portada/sinopsis buscando por título en TMDB (API Read Access Token, no la API Key corta) — evita cargar esos datos a mano. Subida de archivo de video (`POST /contenido/:id/subir`) dispara la transcodificación VOD a HLS multi-bitrate vía FFmpeg (`lib/ffmpeg.ts`, `transcodificarHls`/`obtenerDuracionSegundos`). Las series tienen episodios aparte, cada uno con su propia subida.
- **Canales en vivo**: se cargan a mano (`POST /canales`) o **importando una lista M3U pegada** (`POST /canales/importar-m3u`, pedido explícito: aceptar el mismo formato `#EXTINF:...,Nombre` + URL que ya manejan las listas IPTV comunes). El parser (`lib/m3u.ts`) agrupa por el campo `group-title` del M3U, creando categorías nuevas de tipo `vivo` sobre la marcha si no existen; evita duplicados comparando `url_origen` contra lo ya cargado, y cuenta cuántas entradas omitió.

---

## 14.3 Transcodificación y relay en vivo

El VOD (película/serie) se transcodifica **una sola vez** al subir el archivo. Un canal en vivo es distinto: no hay archivo, hay que reempaquetar la fuente en HLS **de forma continua** mientras el canal esté activo.

`server/src/services/streamingCanalVivo.ts` mantiene esos procesos FFmpeg en un `Map` en memoria del backend (`canalId → proceso`), no en la base de datos — `iniciarCanal()`/`detenerCanal()`, con un `no-op` si ya hay un proceso corriendo para ese canal (lección aplicada del incidente de procesos zombis de WhatsApp, ver `13-whatsapp.md`). El encoder de video (`LIVE_VIDEO_CODEC`) usa `h264_qsv` (Quick Sync de Intel) por defecto para no saturar la CPU con varios canales a la vez; en una máquina sin Quick Sync hay que cambiarlo a `libx264`.

---

## 14.4 Planes y credenciales (API Xtream Codes)

Cada contrato con streaming tiene una **credencial** (`usuario` derivado del número de contrato, `password` aleatoria de 12 hex) y, opcionalmente, un **plan** que acota qué canales/contenido ve. La API Xtream Codes en sí (`player_api.php`, `/movie`, `/live`, `/series`) vive en `server/src/routes/xtream.ts`, montada **en la raíz** del servidor (no bajo `/api`) — cualquier app IPTV existente espera esas rutas exactas sin prefijo, y se monta **al final** de todos los `app.route()` en `index.ts` (su catch-all de 3-4 segmentos le robaba el 404 a rutas `/api/*` registradas después — mismo bug de forma que ya pasó una vez con `/api/facturas/:id/pdf`, ver `15-facturacion-contabilidad-niif.md`).

---

## 14.5 Conteo de conexiones concurrentes

Pedido explícito (05/10/2026): mostrar cuántos dispositivos están conectados con cada credencial y poder limitarlos (1 a 5) por contrato. Xtream Codes no tiene noción de sesión (cada pedido HTTP es independiente, sin cookies) — `server/src/services/streamingConexiones.ts` aproxima "un dispositivo conectado" contando IPs distintas que pidieron segmentos/playlist de esa credencial en una ventana de 20 segundos (las apps piden un segmento nuevo cada 4-8s mientras reproducen). No es perfecto — dos dispositivos detrás del mismo NAT cuentan como uno — pero es la señal más confiable sin cambiar el protocolo.

---

## 14.6 Rutas del backend

`server/src/routes/streaming.ts` (montado en `/api/streaming`, módulo de permisos `streaming`, `requireAuth` + `requirePermiso` globales desde el 14/10/2026):

`GET/POST/PATCH/DELETE /categorias` · `GET/POST/PATCH/DELETE /contenido` + `/contenido/buscar-portada` + `/contenido/:id/subir` · `GET/POST /contenido/:serieId/episodios` + `PATCH/DELETE /episodios/:id` + `/episodios/:id/subir` · `GET /canales` + `POST /canales/importar-m3u` + `POST/PATCH/DELETE /canales` + `/canales/:id/activar` + `/canales/:id/desactivar` · `GET/POST/PATCH/DELETE /planes` + `PUT /planes/:id/canales` + `PUT /planes/:id/contenido` · `GET/POST/PATCH/DELETE /credenciales`.

Más `server/src/routes/xtream.ts` (la API Xtream Codes en sí, montada en la raíz — ver 14.4).

---

## Checklist de implementación

- [ ] FFmpeg instalado y en el PATH (o `FFMPEG_PATH` apuntándole) antes de subir el primer video.
- [ ] `TMDB_API_KEY` cargado si se quiere autocompletar portadas (opcional — sin eso, se carga todo a mano).
- [ ] `reconciliarEstadoAlArrancar()` corre al levantar el servidor (se llama una vez en `index.ts`) — sin esto, un reinicio deja canales marcados "transmitiendo" para siempre aunque no haya proceso real.
- [ ] `xtream.ts` montado **al final** de todos los `app.route()` del servidor.
- [ ] Carpeta de almacenamiento HLS (`STREAMING_STORAGE_DIR`) con espacio suficiente — el VOD transcodeado y los segmentos en vivo viven ahí, servidos directo por el backend.

## Notas técnicas — bugs reales ya resueltos

- **Canales "pegados" en transmitiendo tras un reinicio** (05/10/2026): el `Map` en memoria de procesos siempre arranca vacío en un proceso nuevo, pero nada reconciliaba eso contra la base — confirmado en producción: 7 canales marcados activos, solo 3 procesos FFmpeg reales corriendo. Se resolvió con `reconciliarEstadoAlArrancar()`, que al iniciar el servidor pone en `'detenido'` cualquier canal que la base diga `iniciando`/`transmitiendo` (por definición, un fantasma de un proceso anterior).
- **Xtream montado antes de tiempo robaba rutas `/api/*`** — ver 14.4, mismo patrón de bug que afectó la descarga de PDF/XML de facturas.
