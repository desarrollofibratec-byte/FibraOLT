# FASE 16 — Compras, Ventas, Bodegas y Usuarios/Privilegios (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Documento generado 14/10/2026. Continúa directamente de `15-facturacion-contabilidad-niif.md` (comparte el mismo motor de asientos contables) y de `11-inventario.md` (Compras/Ventas/Bodegas operan sobre `inventario_items`).

---

## Tabla de Contenidos

- [16.0 Arquitectura y motivación](#160-arquitectura-y-motivación)
- [16.1 Compras](#161-compras)
- [16.2 Ventas](#162-ventas)
- [16.3 Bodegas y técnico instalador](#163-bodegas-y-técnico-instalador)
- [16.4 Usuarios y Privilegios](#164-usuarios-y-privilegios)
- [Checklist de implementación](#checklist-de-implementación)
- [Notas técnicas](#notas-técnicas)

---

## 16.0 Arquitectura y motivación

Tres módulos nuevos que cierran el círculo comercial (comprar → tener en stock → vender) y uno de control de acceso que pasa a gobernar a todos los demás:

- **Compras** registra lo que entra (XML de un proveedor, o carga manual) y, al elegir una cuenta destino, genera el asiento de la compra.
- **Ventas** es el primer módulo que de verdad descuenta stock al vender — antes, `inventario_items.cantidad` se fijaba al crear/editar el ítem pero nunca se decrementaba en ningún flujo de facturación.
- **Bodegas** reemplaza el "sin cliente asignado = en bodega" implícito por un catálogo real y editable.
- **Usuarios y Privilegios** reemplaza el "cualquier usuario logueado puede todo" por una matriz de permisos por módulo.

---

## 16.1 Compras

**Migración**: `supabase/migrations/20261017100000_compras.sql` — tabla `compras` (clave_acceso único por tenant, numero, proveedor_ruc, proveedor_razon_social, fecha_emision, subtotal_neto, iva_valor, valor_total, cuenta_destino_id nullable, estado: pendiente/registrada, xml_original **nullable desde el 14/10/2026**).

**Dos caminos de entrada, mismos datos**:
1. **Importación de XML** (`server/src/lib/sri/parseCompraXml.ts`) — parsea el comprobante que emitió el proveedor (mismo esquema v1.1.0 que este sistema genera para sí mismo). Deriva `subtotal_neto = valorTotal - ivaValor` en vez de confiar en `totalSinImpuestos` tal cual, para que los tres montos siempre cuadren exacto.
2. **Carga manual** (novedad 14/10/2026, `POST /api/compras/manual`) — para cuando el proveedor no manda el XML. Exige los mismos campos que el SRI pone en todo comprobante autorizado: clave de acceso (49 dígitos, validada por regex), número (`001-001-000000001`), RUC (13 dígitos), razón social, fecha, subtotal/IVA/total — y rechaza si subtotal + IVA no coincide con el total (tolerancia de 2 centavos de redondeo).

Ambos caminos convergen en `insertarCompra` (`server/src/services/compras.ts`), que rechaza una clave de acceso duplicada para el mismo tenant con el literal `'DUPLICADA'`.

**Registrar una compra** (`PATCH /api/compras/:id` con `cuenta_destino_id`) genera el asiento: Debe cuenta destino (elegida a mano — nunca se clasifica sola) + Debe crédito tributario IVA (1.1.05, si aplica) / Haber cuentas por pagar a proveedores (2.1.01). Inmutable: una compra ya `registrada` no se puede volver a registrar ni eliminar.

Módulo de permisos: `compras`.

---

## 16.2 Ventas

Carrito multi-producto — distinto del cargo adicional `venta_equipo` (ver `15-facturacion-contabilidad-niif.md` §15.2), que vende un solo ítem a la vez. Vende cualquier cosa de `inventario_items` (la categoría `'otro'` ya cubre productos sin categoría propia, como lámparas) en una sola factura.

`server/src/services/ventas.ts` → `generarVenta(tenantId, { contratoId, lineas: [{inventarioItemId, cantidad, precioUnitarioConIva}] })`:
1. Valida stock disponible de cada línea **antes** de armar nada (una venta no puede quedar a medias).
2. El precio es IVA-incluido por línea; el subtotal/IVA/total de la factura es la **suma** de los netos de línea (nunca se recalcula al revés desde un total aparte), así el header y el detalle del XML siempre cuadran exacto.
3. Reutiliza `construirFirmarYGuardarFactura` (ver `15-facturacion-contabilidad-niif.md` §15.1) — primera vez que ese helper se ejercita con más de un ítem en el XML.
4. Asiento consolidado: Debe cuentas por cobrar / Haber ingreso por venta de equipos (4.1.04) + IVA por pagar; si alguna línea tiene `costo_unitario` cargado, un par adicional agregado (no uno por línea) Debe costo de venta / Haber inventario — mismo criterio "no inflar el libro diario" que Depreciación y Arrendamientos.
5. Descuenta stock **al final**, ya con la factura y el asiento asegurados: `nuevaCantidad = max(0, cantidad - vendida)`; si llega a 0, el ítem pasa a `estado = 'vendido'`; si no, sigue `disponible` con la cantidad que quede (cubre tanto un ítem único con serial como un lote a granel).

Endpoint: `POST /api/ventas`. Módulo de permisos: `ventas`. Desde `VentasView.vue` también se puede dar de alta un cliente y un contrato nuevos sin salir de la pantalla (reutiliza `ClienteFormModal`/`ContratoFormModal` de Clientes), y crear un producto nuevo de inventario inline (reutiliza el formulario real de Inventario, con categoría/costo/bodega — no un mini-formulario paralelo).

---

## 16.3 Bodegas y técnico instalador

**Migración**: `supabase/migrations/20261020100000_bodegas_instalacion.sql` — tabla `bodegas` (nombre, dirección) con CRUD real (a diferencia de `zonas`, que no tiene ningún CRUD en todo el sistema — se gestiona a mano en la base). `inventario_items` gana `bodega_id` (qué bodega lo guarda cuando no está asignado a un cliente — se limpia automáticamente al asignarlo) e `instalado_por` (FK a `perfiles`, solo visible/editable cuando el ítem está `estado = 'instalado'`).

Endpoint de técnicos: `GET /api/me/usuarios-basico` (requireAuth, sin requireRole) — a diferencia de `/api/me/usuarios` (admin-only, expone el rol), este solo da `id` + `nombre` para llenar el selector de "técnico que instaló" sin exigir ser admin.

Módulo de permisos: `infraestructura` (mismo módulo que Inventario y el mapa).

---

## 16.4 Usuarios y Privilegios

**Migración**: `supabase/migrations/20261021100000_permisos_usuario.sql` — tabla `permisos_usuario` (tenant_id, usuario_id, modulo, nivel: `ninguno`/`lectura`/`escritura`, único por tenant+usuario+módulo).

**Catálogo de módulos** (`server/src/lib/permisos.ts`) — fijo en código, no en base de datos: `clientes, infraestructura, facturacion, contabilidad, compras, ventas, soporte, streaming, whatsapp, olt, tr069, mikrotik`. Los últimos tres (OLT/TR-069/MikroTik) se activaron el mismo 14/10/2026, a pedido explícito, después de una primera pasada que los había dejado "próxima fase" por tocar control real de equipos.

**Middleware `requirePermiso(modulo)`** (`server/src/middleware/auth.ts`) — decide el nivel mínimo exigido por el método HTTP (`GET`/`HEAD` → lectura, el resto → escritura) y se aplica **una vez por archivo de rutas** (`XRoute.use('*', requirePermiso('modulo'))`), no ruta por ruta — cubre automáticamente cualquier endpoint nuevo del archivo sin tener que acordarse de gatearlo. El rol `admin` bypassea siempre, sin necesitar filas en la tabla.

Aplicado a **~35 archivos de rutas** del backend — prácticamente todo el sistema, salvo identidad (`me.ts`) y el propio módulo de usuarios (que se gatea con `requireRole('admin')`, no con el módulo de permisos).

**Rutas** (`server/src/routes/usuarios.ts`, `server/src/routes/permisos.ts`):
- `GET /api/usuarios` — lista perfiles + sus permisos (admin only).
- `POST /api/usuarios` — crea un usuario de verdad (`supabaseAdmin.auth.admin.createUser` con contraseña temporal puesta por el admin, sin depender de que el envío de email esté configurado) + matriz de permisos inicial.
- `PATCH /api/usuarios/:id/permisos` — upsert de la matriz.
- `GET /api/permisos/modulos` / `GET /api/permisos/mios` — catálogo y permisos propios, para que el frontend decida qué mostrar/ocultar.

**Frontend**: `UsuariosView.vue` (solo visible/accesible para `admin`), selector Sin acceso/Ver/Ver y editar por módulo y por usuario. El router (`beforeEach`) y el sidebar filtran por `permisosStore.puedeVer(modulo)`; cada vista de negocio envuelve sus botones de escritura en `v-if="permisosStore.puedeEscribir('<modulo>')"`. Al crear un usuario con rol `operador`, los módulos OLT/TR-069/Infraestructura/MikroTik/Streaming/Soporte quedan preseleccionados en "Ver y editar" por defecto (ajustable a mano).

---

## Checklist de implementación

- [ ] Migraciones `20261017100000` a `20261022110000` aplicadas en orden.
- [ ] Al activar el módulo de permisos en un sistema ya en producción: correr primero el backfill que da `escritura` a todos los usuarios existentes en todos los módulos — si se omite, todos quedan bloqueados de golpe.
- [ ] Verificar que exista al menos un `perfiles.rol = 'admin'` por tenant antes de activar el gateo — si no hay ninguno, el módulo de Usuarios queda inalcanzable para cualquiera (pasó en esta implementación: se agregó una migración que promueve automáticamente al primer usuario del tenant si ninguno es admin).
- [ ] Plan de cuentas con `4.1.04` (ingresos por venta de equipos), `5.1.03` (costo de equipos vendidos), `1.1.06` (inventario de equipos), `1.1.05` (crédito tributario IVA) y `2.1.01` (cuentas por pagar) ya creadas antes de registrar la primera compra o venta.

## Notas técnicas

- `inventario_items.estado` ganó el valor `'vendido'` en esta fase (antes: disponible/asignado/instalado/dañado/baja) — cualquier código que itere sobre ese enum a mano debe contemplarlo.
- El middleware de permisos se verificó en vivo creando usuarios de prueba reales con cada nivel y confirmando los 403/200 esperados contra el servidor corriendo — no solo por inspección de código.
