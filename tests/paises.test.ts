// Validaciones del registro de clientes (México). Puras: no necesitan servidor ni base de datos.
import { PAISES, componerDireccion, normalizarTelefono, paisDe, validarCodigoPostal, validarDocumento, validarRegion } from '../server/src/lib/paises.ts'

let fallos = 0
const t = (n: string, ok: boolean) => { console.log(ok ? 'OK  ' : 'FAIL', n); if (!ok) fallos++ }
const lanza = (f: () => unknown) => { try { f(); return false } catch { return true } }
const mx = paisDe('MX')

t('RFC persona moral (12)', validarDocumento(mx, 'RFC', 'abc 010101 ab1').valor === 'ABC010101AB1')
t('RFC persona física (13)', validarDocumento(mx, 'RFC', 'XAXX010101000').tipo === 'RFC')
t('RFC inválido', lanza(() => validarDocumento(mx, 'RFC', 'ABC123')))
t('CURP válida', validarDocumento(mx, 'CURP', 'GOMC800101HJCNRR09').valor === 'GOMC800101HJCNRR09')
t('CURP inválida', lanza(() => validarDocumento(mx, 'CURP', 'GOMC800101')))
t('Tipo de documento desconocido', lanza(() => validarDocumento(mx, 'RUC', '1790012345001')))
t('Teléfono 10 dígitos', normalizarTelefono(mx, '33 1234-5678') === '3312345678')
t('Teléfono +52', normalizarTelefono(mx, '+52 33 1234 5678') === '3312345678')
t('Teléfono +521 (móvil antiguo)', normalizarTelefono(mx, '+52 1 33 1234 5678') === '3312345678')
t('Teléfono corto', lanza(() => normalizarTelefono(mx, '123456')))
t('Código postal', validarCodigoPostal(mx, '44100') === '44100' && lanza(() => validarCodigoPostal(mx, '4410')))
t('Estado sin importar mayúsculas', validarRegion(mx, 'jalisco') === 'Jalisco' && lanza(() => validarRegion(mx, 'Guayas')))
t('32 entidades', PAISES.MX!.regiones.length === 32)
t('País no soportado', lanza(() => paisDe('EC')))
t('Dirección compuesta', componerDireccion({ calle: 'Av. Juárez', num_ext: '12', num_int: '3', colonia: 'Centro', codigo_postal: '44100', municipio: 'Guadalajara', estado_region: 'Jalisco' }) === 'Av. Juárez #12 Int 3, Col. Centro, 44100, Guadalajara, Jalisco')
t('Dirección vacía', componerDireccion({}) === null)

process.exit(fallos ? 1 : 0)
