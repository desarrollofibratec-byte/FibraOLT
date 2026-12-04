# FASE 15 — Facturación electrónica SRI y Contabilidad NIIF (esquema real)

## ISP Manager Fosmikro — Curso de Desarrollo

> Documento generado 14/10/2026, reflejando la implementación real verificada contra el ambiente de pruebas del SRI y contra la base de datos — no es un diseño aspiracional. Complementa (no reemplaza) la documentación de Clientes/Contratos (`03-clientes-contratos.md`) e Inventario (`11-inventario.md`), de los que depende.

---

## Tabla de Contenidos

- [15.0 Arquitectura y motivación](#150-arquitectura-y-motivación)
- [15.1 Facturación electrónica SRI](#151-facturación-electrónica-sri)
- [15.2 Cargos adicionales](#152-cargos-adicionales)
- [15.3 Contabilidad NIIF — Fase 1: devengo y plan de cuentas](#153-contabilidad-niif--fase-1-devengo-y-plan-de-cuentas)
- [15.4 Depreciación de activos fijos (NIC 16)](#154-depreciación-de-activos-fijos-nic-16)
- [15.5 Deterioro de cartera (NIIF 9 simplificada)](#155-deterioro-de-cartera-niif-9-simplificada)
- [15.6 Arrendamientos (NIIF 16 vía PYMES)](#156-arrendamientos-niif-16-vía-pymes)
- [15.7 Cierre de período y panel de Contabilidad](#157-cierre-de-período-y-panel-de-contabilidad)
- [Checklist de implementación](#checklist-de-implementación)
- [Notas técnicas](#notas-técnicas)

---

## 15.0 Arquitectura y motivación

El modelo original del sistema reconocía el ingreso completo al momento de cobrar ("cobro = ingreso inmediato"). Esto no cumple NIIF 15 para un servicio que se presta día a día (el plan de internet): el ingreso debe devengarse a medida que el servicio se presta, no de golpe al facturar o al cobrar.

Este módulo reconstruye la capa contable completa sobre esa base:

1. **Facturación** sigue emitiendo el comprobante fiscal (obligación con el SRI) exactamente igual que antes.
2. **Contabilidad** pasa a ser una capa separada que decide, según el tipo de obligación, si el ingreso se reconoce de inmediato (instalación, venta de equipo, mora — "en un punto en el tiempo") o se devenga a lo largo del mes (la mensualidad del plan — "a lo largo del tiempo").
3. Todo asiento se genera con doble partida verificada **a nivel de base de datos** — un trigger (`verificar_balance_asiento`, `AFTER INSERT ... FOR EACH STATEMENT` sobre `asiento_detalles`) rechaza cualquier inserción donde la suma de `debe` no sea igual a la suma de `haber` para ese asiento. Esto hace imposible generar un asiento descuadrado, incluso por un bug en el código del servicio.
4. Principio transversal, repetido en cada fase: **nunca se inventa un dato que no existe**. Si falta un costo, una fecha de inicio de depreciación, o una cuenta destino, la operación correspondiente simplemente no ocurre (o se rechaza explícitamente) — nunca se asume un valor por defecto que no fue puesto por una persona.

Roles (`perfiles.rol`): `operador` | `contador` | `admin`. Las acciones contables más sensibles (reabrir un período cerrado, cambiar políticas contables, castigar una factura incobrable) están gateadas a `contador`/`admin` vía el middleware `requireRole`. Desde el 14/10/2026 existe además una capa de permisos por módulo (`permisos_usuario`, ver `16-compras-ventas-usuarios.md`) que decide, módulo por módulo, quién puede ver/editar cada pantalla — independiente del rol contable.

---

## 15.1 Facturación electrónica SRI

Genera el comprobante fiscal ecuatoriano completo: XML v1.1.0, firma XAdES-BES, autorización contra el SOAP del SRI (ambiente pruebas/producción), PDF del RIDE.

**Piezas clave** (`server/src/lib/sri/`):
- `claveAcceso.ts` — algoritmo de clave de acceso de 49 dígitos (dígito verificador módulo 11).
- `xml.ts` — arma el XML completo; acepta `items: FacturaItemParaXml[]` (array) — usado con un solo ítem en la mensualidad/cargos adicionales, y con varios ítems en Ventas.
- `firma.ts` — firma XAdES-BES con el certificado `.p12` del tenant y hace el round-trip SOAP de recepción + autorización.
- `soap.ts` — **gotcha real**: el `XMLParser` de `fast-xml-parser` tiene `parseTagValue`/`parseAttributeValue` en `true` por defecto, lo que corrompe la clave de acceso y el número de autorización (cadenas largas de dígitos) por pérdida de precisión IEEE-754 al convertirlas a número. Siempre se usa `{ removeNSPrefix: true, ignoreAttributes: false, parseTagValue: false, parseAttributeValue: false }`.
- `construirFactura.ts` — helper compartido (`construirFirmarYGuardarFactura`) que arma+firma+guarda una factura; extraído para que Cargos Adicionales y Ventas no dupliquen ese bloque. **`services/facturacion.ts` (`generarFactura`, la mensualidad del plan) nunca llama a este helper ni es llamada por nadie** — es la ruta ya verificada contra el SRI real, deliberadamente aislada para no arriesgarla con cambios de otros módulos.

**Tablas**: `facturas` (clave_acceso, numero_autorizacion, estado: pendiente_sri/autorizada/rechazada/error, xml_firmado, pdf), `factura_items` (cantidad, precio_unitario, `inventario_item_id` nullable — poblado solo cuando la línea viene de un ítem de inventario, como en Ventas).

**Rutas** (`server/src/routes/facturas.ts`, módulo de permisos `facturacion`):
- `GET /api/facturas` — listado (nunca trae el PDF, por peso).
- `POST /api/facturas/generar` — generación manual de la mensualidad de un contrato.
- `GET /api/facturas/:id/pdf` y `GET /api/facturas/:id/xml` — descarga autenticada. El XML solo está disponible si la factura ya tiene `xml_firmado` (pasó por el SRI).
- `POST /api/facturas/:id/enviar-whatsapp` — envío manual del RIDE (nunca automático mientras la factura siga `pendiente_sri`).
- `POST /api/facturas/:id/castigar` — baja definitiva por incobrable, gateado `contador`/`admin` (ver 15.5).
- `DELETE /api/facturas/:id`.

**Bug real corregido en esta fase**: `window.open(url)` llamado después de un `await fetch(...)` pierde el "gesto de usuario" (el click) al cruzar el salto asíncrono, y la mayoría de navegadores bloquea esa apertura como si fuera un popup — sin ningún error visible. Se reemplazó por un `<a download>` creado y clickeado por código, que no pasa por el bloqueador de popups.

---

## 15.2 Cargos adicionales

Factura obligaciones que **no** son la mensualidad del plan — instalación, venta de un equipo suelto, servicio adicional, mora/reconexión. A diferencia del plan (que devenga por días vía un pasivo del contrato), estos son obligaciones "en un punto en el tiempo": el ingreso se reconoce completo al facturar.

`server/src/services/cargosAdicionales.ts` — `generarCargoAdicional(tenantId, { contratoId, tipo, montoTotal, inventarioItemId? })`. `tipo` ∈ `instalacion | venta_equipo | servicio_adicional | mora`, cada uno con su cuenta de ingreso propia (4.1.02 a 4.1.05). Si `tipo = venta_equipo` y se indica un `inventarioItemId` con `costo_unitario` cargado, agrega además el par Debe costo de venta / Haber inventario, y marca el ítem `estado = 'vendido'`.

Endpoint: `POST /api/facturas/cargo-adicional`.

---

## 15.3 Contabilidad NIIF — Fase 1: devengo y plan de cuentas

**Migración base**: `supabase/migrations/20261013100000_contabilidad_niif_fase1.sql` — ~32 cuentas contables (`cuentas_contables`: código, nombre, tipo, naturaleza), `periodos_contables` (año, mes, estado abierto/cerrado), `asientos_contables` + `asiento_detalles` (debe/haber), el trigger de balance descrito en 15.0, y la columna `rol` en `perfiles`.

**Devengo**: al emitir la factura mensual del plan, el asiento acredita **solo** `2.1.03` (Pasivo del contrato) — nunca toca `4.1.01` (Ingreso) en ese momento. El reconocimiento real del ingreso ocurre exclusivamente en el cierre de período (`reconocerIngresoDevengado`), prorrateado por los días que el contrato estuvo activo ese mes (`diasActivos / diasDelMes`). Corre siempre al cerrar, no solo si hay descuadre.

**Servicios clave** (`server/src/services/contabilidad.ts`):
- `resolverCuentas(tenantId, codigos[])` — resuelve códigos de cuenta a sus IDs reales; lanza si falta alguno (nunca asume un ID).
- `obtenerOCrearPeriodo` / `verificarPeriodoAbierto` — los períodos nacen perezosamente, la primera vez que algo los necesita.
- `balanceDeComprobacion` — suma debe/haber por cuenta.
- `saldoCuenta(tenantId, codigo)` — saldo histórico completo de una cuenta (reutilizado por Deterioro de cartera, ver 15.5).

**Rutas** (`server/src/routes/contabilidad.ts`, módulo `contabilidad`): `/plan-cuentas`, `/periodos`, `/periodos/:anio/:mes/{validar,reconocer-devengo,depreciar,provision-cartera,arrendamientos,balance-comprobacion,cerrar,reabrir}`, `/balance-comprobacion`, `/estado-resultados`, `/politicas*`. `reabrir` y los `PATCH` de políticas están gateados `requireRole('admin','contador')`, encima del gateo general de módulo.

---

## 15.4 Depreciación de activos fijos (NIC 16)

Línea recta, sin valor residual. Corre por período sobre los ítems de `inventario_items` que tengan **ambos** `costo_unitario` y `fecha_inicio_depreciacion` cargados — si falta cualquiera de los dos, el ítem simplemente no se deprecia (nunca se inventa un costo ni una fecha).

Tabla de control `inventario_item_depreciaciones` (uno por ítem por período) — necesaria porque no existe un "saldo corriente por ítem" del que restar, a diferencia de Deterioro de Cartera (15.5). `server/src/services/depreciacion.ts` → `generarDepreciacionMensual`. Un solo asiento consolidado por período (Debe gasto de depreciación / Haber depreciación acumulada), no uno por ítem — mismo criterio que Arrendamientos, para no inflar el libro diario.

---

## 15.5 Deterioro de cartera (NIIF 9 simplificada)

Matriz de antigüedad de cartera vencida (`politicas_deterioro_cartera`: rango de días → % de provisión). `server/src/services/deterioroCartera.ts`:
- `generarProvisionDeterioro` — calcula la provisión requerida al corte del período y el **delta** contra el saldo actual de la cuenta de provisión (vía `saldoCuenta`), posteando solo el ajuste (positivo o negativo). Al no necesitar una tabla de control propia —la cuenta de provisión ya tiene un saldo corriente real— una segunda corrida en el mismo período da `delta = 0`, es naturalmente idempotente.
- `castigarFactura` — baja definitiva de una factura incobrable (Debe provisión / Haber cuenta por cobrar). Expuesto en `POST /api/facturas/:id/castigar`, gateado `contador`/`admin`.

---

## 15.6 Arrendamientos (NIIF 16 vía PYMES)

Alcance acotado a propósito: tratamiento simplificado para PYMES (gasto mensual directo), **no** la norma NIIF 16 completa (que exigiría modelar un activo por derecho de uso y un pasivo financiero) — decisión explícita del usuario al priorizar entre las opciones de Fase 2.

`arrendamientos` (concepto, proveedor, monto_cuota, fecha_inicio/fin). Tabla de control `arrendamiento_gastos` (mismo motivo que Depreciación: no hay saldo corriente del que derivar el delta). `server/src/services/arrendamientos.ts` → `generarGastoArrendamientoMensual`, un asiento consolidado por período.

---

## 15.7 Cierre de período y panel de Contabilidad

`ContabilidadView.vue` — 7 pestañas (Diario, Plan de Cuentas, Períodos, Arrendamientos, Balance, Resultados, Políticas) y un asistente guiado de cierre de 7 pasos: Validar → Depreciación → Devengo → Provisión de cartera → Arrendamientos → Balance de comprobación → Bloquear período. Cada paso es un botón que llama al endpoint correspondiente de 15.3–15.6; el período solo se puede cerrar si el balance cuadra.

La pestaña Políticas incluye, para `admin`, el cambio de rol de cada usuario (`GET/PATCH /api/me/usuarios`) — superseded en parte por el módulo de Usuarios y Privilegios (`16-compras-ventas-usuarios.md`), que sigue usando estos mismos endpoints para el rol.

---

## Checklist de implementación

- [ ] Migraciones de Fase 1 a Fase 2c aplicadas en orden (`20261013100000` a `20261016100000`).
- [ ] Certificado `.p12` cargado en Configuración de Facturación (sin esto, las facturas quedan `pendiente_sri` indefinidamente — no es un error, es el comportamiento esperado).
- [ ] Al menos un usuario con `rol = 'admin'` o `'contador'` para poder cerrar el primer período.
- [ ] Políticas de depreciación por categoría y de deterioro de cartera cargadas antes del primer cierre (si quedan vacías, esos pasos simplemente no generan movimiento, no fallan).
- [ ] Verificar que el trigger `verificar_balance_asiento` existe y está activo (`\d asiento_detalles` en psql) — es la única barrera real contra un asiento descuadrado.

## Notas técnicas

- El trigger de balance es `CREATE TRIGGER` normal, **no** `CREATE CONSTRAINT TRIGGER` — Postgres exige que los constraint triggers sean `FOR EACH ROW`, incompatible con `REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT` (necesario para sumar todas las filas del mismo `INSERT` batch antes de decidir).
- Cada fase de este módulo se verificó con un script desechable (`scripts/_test_*.ts`, borrado después de cada verificación) que mintea una sesión real contra Supabase y pega contra el servidor local — nunca se consideró "hecho" sin esa corrida en vivo, incluyendo autorización real contra el ambiente de pruebas del SRI.
