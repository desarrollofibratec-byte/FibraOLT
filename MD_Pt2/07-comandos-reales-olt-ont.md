# Comandos reales verificados — OLT Huawei MA5800-X7 y ONTs

Este documento reúne únicamente sintaxis de CLI **probada contra el equipo real**
durante el desarrollo de GOATISP (no diseño ni suposición). Complementa a
`04-olt-huawei.md` (consolidado 14/10/2026, antes `04-administracion-olt.md`
y `05-gestion-ont.md`, ambos genéricos/de diseño) con el comportamiento real
observado en una MA5800-X7 V100R018.

## 1. Perfiles de línea GPON (`ont-lineprofile gpon`)

### 1.1 Estructura de referencia (perfiles 1/2 de fábrica)

```
ont-lineprofile gpon profile-id 1 profile-name "SMARTOLT_FLEXIBLE_GPON"
  fec enable
  omcc encrypt on
  tr069 enable
  mapping-mode priority
  tcont 0 dba-profile-id 2
  tcont 1 dba-profile-id 10
  tcont 2 dba-profile-id 10
  tcont 3 dba-profile-id 10
  gem add 1 eth tcont 1 encrypt on
  gem add 2 eth tcont 2 encrypt on
  gem add 3 eth tcont 3 encrypt on
  gem mapping 1 1 priority 0
  gem mapping 2 1 priority 2
  gem mapping 3 1 priority 5
  commit
```

- TCONT 0 = gestión (siempre dba-profile 2 en esta OLT).
- TCONT 1/2/3 = datos, cada uno con su propio GEM y prioridad (0/2/5).
- Los planes de velocidad de GOATISP (`olt_speed_profiles`) usan el **mismo
  ID** para su `dba-profile`, `ont-lineprofile` y (opcionalmente)
  `ont-srvprofile` — así los tres objetos se referencian con un solo número.

### 1.2 ⚠️ Trampa de sintaxis: la etiqueta `switch` NO se escribe

El menú de ayuda de la MA5800 muestra:

```
{ switch<E><enable,disable> }:
```

`switch` aquí es solo la **etiqueta** del parámetro (tipo `<E>` = enum) — no
una palabra a escribir. Si se escribe literalmente `fec switch enable`, la
OLT devuelve:

```
fec-upstream switchenable
                                                    ^
  % Parameter error, the error locates at '^'
```

(se come el espacio antes del valor y falla). **Correcto:**

```
fec enable                  ← NO "fec switch enable"
omcc encrypt on             ← NO "omcc encrypt switch on"
tr069 enable                ← NO "tr069 switch enable"
```

Regla general de esta CLI: en los menús de ayuda, un token `<K>` (keyword) se
escribe literal; un token `<E>` (enum), `<U>` (unsigned) o `<S>` (string) es
solo la etiqueta del valor — el valor va directo después del comando/keyword
anterior, sin repetir la etiqueta.

### 1.3 Crear un perfil nuevo

```
ont-lineprofile gpon profile-id 205 profile-name "PLAN 50M"
  fec enable
  omcc encrypt on
  tr069 enable
  mapping-mode priority
  tcont 0 dba-profile-id 2
  tcont 1 dba-profile-id 205
  tcont 2 dba-profile-id 205
  tcont 3 dba-profile-id 205
  gem add 2 eth tcont 2 encrypt on
  gem add 3 eth tcont 3 encrypt on
  gem mapping 1 1 priority 0
  gem mapping 2 1 priority 2
  gem mapping 3 1 priority 5
  commit
```

`profile-id <id> profile-name "<nombre>"` en una sola línea crea el perfil
(si no existía) o falla si ya existe con Failure explícito. `gem add 1` no
hace falta repetirlo — el GEM 1 ya se crea implícito al primer `tcont 1
dba-profile-id`.

### 1.4 Renombrar un perfil existente

`profile-name` **no** es un sub-comando suelto dentro del perfil ya abierto
(`% Unknown command`). Hay que re-entrar combinándolo con el `profile-id`:

```
ont-lineprofile gpon profile-id 204 profile-name "PLAN-200M"
commit
```

### 1.5 Eliminar un perfil

```
undo ont-lineprofile gpon profile-id <id>
```

(`ont-lineprofile gpon delete profile-id <id>` **no funciona** — sufre la
misma trampa de espacio-comido del punto 1.2 con la palabra `delete`, sin
importar el orden de las palabras siguientes.)

### 1.6 Listar y ver detalle

```
display ont-lineprofile gpon all | no-more
display ont-lineprofile gpon profile-id <id> | no-more
```

### 1.7 Reasignar el DBA de datos de un perfil YA estructurado

Para un perfil que **ya tiene** TCONT 0-3 + GEM 1-3 (ej. los planes de
GOATISP), basta con:

```
ont-lineprofile gpon profile-id <id>
tcont 1 dba-profile-id <nuevo-dba>
tcont 2 dba-profile-id <nuevo-dba>
tcont 3 dba-profile-id <nuevo-dba>
commit
```

**No repetir** `fec`/`omcc`/`tr069`/`mapping-mode`/`gem add`/`gem mapping` en
un perfil ya configurado — en una prueba real, repetir esas líneas dejó la
sesión SSH sin responder hasta el timeout (30s). No se determinó la causa
exacta; se evita por completo en vez de arriesgar un cuelgue en producción.

## 2. Perfiles DBA (`dba-profile`)

### 2.1 Crear — `type4` (Max, sin garantía), el que usan los planes desde ahora

```
dba-profile add profile-id <id> profile-name "<nombre>" type4 max <kbps>
```

- No requiere `commit` — queda aplicado de inmediato.
- La OLT puede "ajustar" el kbps al múltiplo de 64 más cercano (ej. 5000 →
  4992) — normal, se ve como `Attention:` en el output, no es un fallo.
- Falla con `Failure: ...` si el `profile-id` ya existe.

**`type3` (assured bandwidth, con `assure <kbps> max <kbps>`) reserva ancho
de banda GARANTIZADO del presupuesto total del puerto PON.** Los primeros 5
planes (200-204) se crearon así, pero con GOAT real se confirmó que un plan
de 1Gbps assured no cabía en el puerto (`Failure: The bandwidth is not
enough`) — el rechazo es por presupuesto físico del puerto, **no** se
soluciona quitando las VLANs de la ONT primero (se probó explícitamente). Se
migraron los 5 planes a `type4` y el sistema ya crea los nuevos así — solo
pone un techo máximo de tráfico best-effort, sin competir por presupuesto
garantizado.

### 2.2 Eliminar

```
dba-profile delete profile-id <id>
```

Falla si `bind-times > 0` (sigue en uso por algún ont-lineprofile). Para
liberar un dba-profile referenciado por los TCONT 1/2/3 de un
`ont-lineprofile` (incluso sin ninguna ONT bound), hay que repuntar esos
TCONT a otro dba-profile existente primero (ej. el `0` como comodín
temporal) + `commit`, recién ahí el original queda en `bind-times: 0` y se
puede borrar.

### 2.3 Listar

```
display dba-profile all | no-more
display dba-profile profile-id <id> | no-more
```

## 3. ONTs — alta y modificación

### 3.1 Registrar (`ont add`)

```
interface gpon <frame>/<slot>
ont add <port> <ont-id> sn-auth "<serial>" omci ont-lineprofile-id <lp> ont-srvprofile-id <sp> desc "<desc>"
```

### 3.2 Modificar Plan/Tipo de una ONT ya registrada (`ont modify`)

```
interface gpon <frame>/<slot>
ont modify <port> <ont-id> ont-lineprofile-id <lp>
ont modify <port> <ont-id> ont-srvprofile-id <sp>
```

(o ambos en la misma línea). **Verificado end-to-end contra un ONT real en
producción (GOAT)** — funciona, y la OLT devuelve rechazos de negocio
explícitos y parseables:

- `Failure: Make configuration repeatedly` — se está pidiendo el mismo valor
  que la ONT ya tiene. No es un error del sistema, es un no-op rechazado.
- `Failure: The bandwidth is not enough` — el nuevo `ont-lineprofile`
  requiere más ancho de banda **asegurado** (`assure`) del que el puerto PON
  tiene disponible en su presupuesto total — **es un límite físico/de
  sobre-suscripción del puerto, no algo que se resuelva quitando las VLANs
  de la ONT primero** (se probó explícitamente: quitar los service-ports y
  reintentar el cambio de plan dio exactamente el mismo rechazo). La única
  solución real es liberar ancho de banda asegurado en ese puerto PON (mover
  otras ONTs a perfiles con menos `assure`, o elegir un plan con un
  `dba-profile` de menor `assure` para esta ONT).
- ⚠️ Si la OLT rechaza el cambio de plan **después** de haber quitado los
  service-ports de la ONT (paso intermedio de GOATISP para permitir el
  cambio en otros casos), hay que **recrearlos de inmediato** con los mismos
  `vlanId`/`gemport` — si no, la ONT se queda sin servicio aunque el plan
  nunca haya cambiado.

### 3.3 Otros campos de una ONT ya registrada

```
ont tr069-server-config <port> <ont-id> profile-id <id>
ont policy-route-config <port> <ont-id> profile-id <id>
ont internet-config <port> <ont-id> ip-index <0|1>
ont wan-config <port> <ont-id> ip-index <0|1> profile-id 0
ont fec <port> <ont-id> <enable|disable>
```

### 3.4 Eliminar una ONT

```
display service-port port <f>/<s>/<p> ont <ont-id> | no-more   ← ver los service-port a quitar primero
undo service-port <index>                                       ← uno por cada VLAN asociada
interface gpon <f>/<s>
ont delete <port> <ont-id>
```

Si el equipo está apagado/desconectado hace tiempo, `ont delete` puede
devolver `Failure: The ONT does not exist` — en ese caso ya no hay nada que
borrar en la OLT; solo limpiar el registro en el sistema.

## 4. VLANs de servicio (`service-port`)

### 4.1 Asociar una VLAN a una ONT

```
service-port vlan <vlanId> gpon <f>/<s>/<p> ont <ont-id> gemport <n> multi-service user-vlan <vlanId> tag-transform translate inbound traffic-table index <inbound> outbound traffic-table index <outbound>
```

- `outbound` (bajada): índice genérico de esta OLT = **9**
  (`SMARTOLT-1G-DOWN`, compartido por todas las ONTs).
- `inbound` (subida): índice propio del **plan** de la ONT
  (`olt_speed_profiles.traffic_table_index`) si lo tiene, si no el genérico
  **8**.

### 4.2 Quitar una o varias VLANs (sin borrar la ONT)

```
interface gpon <f>/<s>
undo service-port <index>
```

## 5. Confirmaciones y comportamiento del CLI (para quien automatice por SSH)

- Un comando incompleto (falta un parámetro obligatorio) muestra
  `{ ...opciones... }:` **sin** `<cr>` en la lista — la sesión NO se cuelga:
  se corta de inmediato con un error legible en vez de esperar el timeout.
- Un comando ya completo que además admite confirmar con Enter muestra
  `{ <cr>|otra-opcion<K> }:` — se acepta el default enviando un `\r` extra.
- Algunos comandos (ej. `quit` con cambios sin `commit`, o `ont delete`)
  piden confirmación explícita `(y/n)[n]:` — se responde `y` automáticamente
  (la acción ya se decidió al enviar el comando).
- **Nunca** enviar un `?` a una línea que ya es un comando válido y
  completable — en esta CLI eso puede **ejecutar** el comando en vez de solo
  mostrar ayuda.
- Los nombres de perfiles (TR-069, srv-profile, line-profile) pueden traer
  espacios (ej. `"SERVIDOR TR-69"`) — cualquier parser de tablas debe usar
  captura no-codiciosa (`(.+?)`) para el nombre, no `\S+`.
