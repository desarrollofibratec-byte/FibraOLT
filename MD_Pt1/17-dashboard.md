# FASE 17 — Dashboard (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Documento generado 14/10/2026. El archivo `Dashboard.md` que existía antes en esta carpeta era solo una nota personal de la URL de LAN para levantar el proyecto — no documentaba el módulo. Este sí.

---

## Tabla de Contenidos

- [17.0 Qué es y qué no es](#170-qué-es-y-qué-no-es)
- [17.1 Backend — `GET /api/dashboard`](#171-backend--get-apidashboard)
- [17.2 Frontend — `DashboardView.vue`](#172-frontend--dashboardviewvue)
- [17.3 Deuda pendiente (hallazgo real)](#173-deuda-pendiente-hallazgo-real)
- [Checklist de implementación](#checklist-de-implementación)

---

## 17.0 Qué es y qué no es

Es la pantalla de inicio (`/`, `DashboardView.vue`) — un solo endpoint (`GET /api/dashboard`) que trae todos los KPIs en paralelo con `count: 'exact', head: true` (nunca trae filas completas solo para contar), se refresca solo cada 60 segundos, y un botón manual de "Refrescar".

No es un módulo de reportes/BI (eso no existe todavía como tal) ni guarda ningún historial — es una fotografía del estado actual, recalculada en cada request.

---

## 17.1 Backend — `GET /api/dashboard`

`server/src/routes/dashboard.ts` — un único `GET`, sin módulo de permisos propio (no está en el catálogo de `lib/permisos.ts`: es de solo lectura y no tiene nada que proteger de escritura). Doce consultas en `Promise.all`:

| Dato | Consulta | Notas |
|---|---|---|
| Clientes activos/suspendidos/cortados | `clientes` por `estado` | |
| Contratos activos | `contratos` `estado='activo'` | |
| Contratos por instalar | `contratos` activos con `olt_ont_id is null` | sin ONT asignada todavía |
| OLTs ok/caídas/sin probar | `olt_devices.last_test_ok` (true/false/null) | |
| OLTs con problemas (detalle) | `olt_devices` con `last_test_ok=false` | nombre + host, para listarlas |
| Clientes recientes | últimos 5 `clientes` por `created_at` | |
| ONTs online/offline | `olt_ont_inventory.run_state` | — **ojo**: solo cubre OLT Huawei; VSOL/ZTE tienen sus propias tablas de inventario (`vsol_ont_inventory`) que el dashboard **no** suma todavía |
| ONTs con señal baja | `rx_power_dbm` fuera de -27..-8 dBm | mismo rango que la página de Administración ONT |

Responde con `soporte.disponible: false`, `facturacion.disponible: false` y `mikrotiks: { disponible: false }` **codificados a mano** — resabio de cuando esos módulos todavía no existían (ver 17.3).

---

## 17.2 Frontend — `DashboardView.vue`

Cinco filas:
1. **KPIs de color sólido** (`KpiPanel.vue`): contratos por instalar, ONTs online/offline/señal baja — cada una linkea a la pantalla correspondiente (`/clientes`, `/olt`).
2. **Resumen de clientes** en 4 tarjetas (activos/suspendidos/cortados/contratos activos), cada una un `RouterLink` con el filtro de estado ya aplicado en la query string.
3. **Contenido 2/3 + 1/3**: columna ancha con tres paneles ("Soporte", "Facturación del mes", "Ingresos últimos 6 meses") — columna angosta con la OLT destacada (la primera con problema, si hay alguna, si no la primera de la lista) y "Clientes recientes".
4. **Accesos rápidos**: botones a "Nuevo cliente" y "Gestión OLT" funcionando; "Ver tickets", "Nueva factura" e "Instalaciones" **deshabilitados a propósito**, con el texto "aún no implementado".

Store: `src/stores/dashboard.ts` (`fetchDashboard`), refresco automático cada `REFRESH_MS = 60_000` vía `setInterval`, con un segundo timer de 1s solo para el contador visual "próximo refresco en Ns".

---

## 17.3 Deuda pendiente (hallazgo real)

Al revisar el código para este documento (14/10/2026) se confirmó que la pantalla **todavía no refleja módulos que ya están construidos y en uso**:

- El panel "Soporte" dice *"Módulo de tickets aún no implementado (Fase 12 del roadmap)"* — pero Soporte existe y funciona desde hace semanas (`12-soporte.md`).
- El panel "Facturación del mes" dice *"Módulo de facturación electrónica aún no implementado (Fase 8 del roadmap)"* — pero Facturación + Contabilidad NIIF están completas y en uso (`15-facturacion-contabilidad-niif.md`).
- El botón "Ver tickets" y "Nueva factura" siguen deshabilitados con el mismo motivo.
- `red.mikrotiks.disponible: false` en el backend — MikroTik también está implementado.

Nada de esto rompe nada (es solo texto y botones deshabilitados, no bloquea ningún flujo real) — pero es información desactualizada que un alumno del curso notaría de inmediato al comparar el Dashboard con el resto del sistema. No se corrigió como parte de este documento (es un cambio de código, no de documentación); queda anotado acá para quien tome la Fase de Dashboard en el curso.

---

## Checklist de implementación

- [ ] Las 12 consultas corren en paralelo (`Promise.all`), nunca en serie.
- [ ] Ninguna consulta de conteo trae filas (`head: true`) salvo las que necesitan el detalle (OLTs con problemas, clientes recientes).
- [ ] Si se agrega un módulo nuevo al dashboard, sumar también los inventarios de ONT de VSOL/ZTE (`vsol_ont_inventory`, y el que corresponda a ZTE) al conteo de online/offline — hoy solo cuenta Huawei.
- [ ] Actualizar los paneles "Soporte"/"Facturación" y los accesos rápidos deshabilitados cuando se dé esa fase del curso (ver 17.3).
