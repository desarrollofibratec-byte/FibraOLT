// Cambio de SSID / clave WiFi por TR-069. Lo usan el panel (Administración ONT) y el bot de WhatsApp: una sola validación.
import { HttpError } from './errors.ts'
import { getDevice, setParameterValues, type ResultadoTarea } from './genieacs.ts'
import { resumir } from './tr069-params.ts'

const limpio = (v: string) => !/[\u0000-\u001f\u007f]/.test(v)

export function validarWifi(ssid: string | null, password: string | null) {
  if (ssid === null && password === null) throw new HttpError(400, 'Indica un SSID, una contraseña o ambos')
  if (ssid !== null && (ssid.length < 1 || ssid.length > 32 || !limpio(ssid))) throw new HttpError(400, 'El SSID debe tener entre 1 y 32 caracteres')
  if (password !== null && (password.length < 8 || password.length > 63 || !limpio(password))) throw new HttpError(400, 'La contraseña WiFi debe tener entre 8 y 63 caracteres')
}

export async function cambiarWifi(genieacsId: string, ssid: string | null, password: string | null, radio?: number): Promise<ResultadoTarea & { radios: number[] }> {
  validarWifi(ssid, password)
  const d = await getDevice(genieacsId)
  if (!d) throw new HttpError(404, 'El dispositivo ya no existe en GenieACS (¿se eliminó del ACS?)')
  const radios = resumir(d).radios
  if (!radios.length) throw new HttpError(409, 'El equipo no reporta radios WiFi (ejecuta "Actualizar parámetros" primero)')
  const elegidos = radio === undefined ? radios : radios.filter((r) => r.id === radio)
  if (!elegidos.length) throw new HttpError(400, 'Radio WiFi inválido')
  const valores: [string, string, string][] = elegidos.flatMap((r) => [
    ...(ssid !== null ? [[r.ssidPath, ssid, 'xsd:string'] as [string, string, string]] : []),
    ...(password !== null ? [[r.passPath, password, 'xsd:string'] as [string, string, string]] : []),
  ])
  const r = await setParameterValues(genieacsId, valores)
  return { ...r, radios: elegidos.map((x) => x.id) }
}
