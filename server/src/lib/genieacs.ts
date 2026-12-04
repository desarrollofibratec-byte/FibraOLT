// Cliente delgado de la NBI de GenieACS. El backend NUNCA habla CWMP con el CPE: todo pasa por aquí.
import { AsyncLocalStorage } from 'node:async_hooks'
import { env } from '../env.ts'
import { HttpError } from './errors.ts'

export interface NbiNode { _value?: unknown; _timestamp?: string; _writable?: boolean; _object?: boolean; [k: string]: unknown }
export interface NbiDevice {
  _id: string
  _lastInform?: string
  _registered?: string
  _deviceId?: { _Manufacturer?: string; _OUI?: string; _ProductClass?: string; _SerialNumber?: string }
  [k: string]: unknown
}
export interface ResultadoTarea { aplicada: boolean; pendiente: boolean; taskId: string | null }

/** Servidor GenieACS (NBI). Sin contexto se usa el de GENIEACS_NBI; con `conAcs` cada llamada va al servidor indicado. */
export interface Acs { url: string; usuario?: string | null; password?: string | null }
const contexto = new AsyncLocalStorage<Acs>()
export const conAcs = <T>(acs: Acs | null | undefined, fn: () => Promise<T>): Promise<T> => (acs ? contexto.run(acs, fn) : fn())
const actual = (): Acs => contexto.getStore() ?? { url: env.genieacsNbi }
const base = () => actual().url.replace(/\/+$/, '')
const TIMEOUT_MS = 8000

async function nbi(path: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Response> {
  try {
    const a = actual()
    const headers = new Headers(init.headers)
    if (a.usuario) headers.set('Authorization', `Basic ${Buffer.from(`${a.usuario}:${a.password ?? ''}`).toString('base64')}`)
    return await fetch(`${base()}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    const causa = (e as Error).name === 'TimeoutError' ? 'no respondió a tiempo' : 'no está disponible'
    throw new HttpError(502, `GenieACS (NBI) ${causa}`)
  }
}

async function json<T>(r: Response): Promise<T> {
  if (!r.ok) throw new HttpError(502, `GenieACS respondió ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`)
  return (await r.json()) as T
}

const q = (o: unknown) => encodeURIComponent(JSON.stringify(o))

export async function acsDisponible(): Promise<boolean> {
  try { return (await nbi('/devices?limit=1&projection=_id', {}, 3000)).ok } catch { return false }
}

/** Lista dispositivos (paginado). `projection` = rutas separadas por coma. */
export async function listDevices(opts: { projection?: string; query?: unknown; limit?: number; skip?: number } = {}): Promise<NbiDevice[]> {
  const p = new URLSearchParams()
  if (opts.projection) p.set('projection', opts.projection)
  if (opts.query) p.set('query', JSON.stringify(opts.query))
  p.set('limit', String(opts.limit ?? 1000)); p.set('skip', String(opts.skip ?? 0))
  return json<NbiDevice[]>(await nbi(`/devices?${p}`))
}

export async function listAllDevices(projection: string, query?: unknown): Promise<NbiDevice[]> {
  const out: NbiDevice[] = []
  for (let skip = 0; ; skip += 500) {
    const page = await listDevices({ projection, query, limit: 500, skip })
    out.push(...page)
    if (page.length < 500) return out
  }
}

export async function getDevice(id: string): Promise<NbiDevice | null> {
  const r = await listDevices({ query: { _id: id }, limit: 1 })
  return r[0] ?? null
}

/**
 * Crea una tarea. Si el CPE está conectado GenieACS la aplica enseguida (200/204);
 * si no, la deja en cola (202 + taskId) y el llamador hace polling con tareaPendiente().
 */
export async function createTask(id: string, task: Record<string, unknown>, opts: { conexion?: boolean; timeoutMs?: number } = {}): Promise<ResultadoTarea> {
  const ms = opts.timeoutMs ?? 3000
  const qs = opts.conexion === false ? '' : `?timeout=${ms}&connection_request`
  const r = await nbi(`/devices/${encodeURIComponent(id)}/tasks${qs}`, { method: 'POST', body: JSON.stringify(task), headers: { 'Content-Type': 'application/json' } }, ms + 5000)
  if (r.status === 202) {
    const t = (await r.json().catch(() => ({}))) as { _id?: string }
    return { aplicada: false, pendiente: true, taskId: t._id ?? null }
  }
  if (r.status === 404) throw new HttpError(404, 'El dispositivo no existe en GenieACS')
  if (!r.ok) throw new HttpError(502, `GenieACS rechazó la tarea (${r.status}): ${(await r.text().catch(() => '')).slice(0, 200)}`)
  return { aplicada: true, pendiente: false, taskId: null }
}

export async function isTaskPending(taskId: string): Promise<boolean> {
  return (await json<unknown[]>(await nbi(`/tasks?query=${q({ _id: taskId })}`))).length > 0
}
export async function listTasks(deviceId: string): Promise<{ _id: string; name: string; timestamp?: string }[]> {
  return json(await nbi(`/tasks?query=${q({ device: deviceId })}`))
}
export async function deleteTask(taskId: string): Promise<void> {
  await nbi(`/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' }).catch(() => undefined)
}

export const rebootDevice = (id: string) => createTask(id, { name: 'reboot' })
export const refreshDevice = (id: string) => createTask(id, { name: 'refreshObject', objectName: '' }, { timeoutMs: 6000 })
export const setParameterValues = (id: string, valores: [string, string | number | boolean, string][]) =>
  createTask(id, { name: 'setParameterValues', parameterValues: valores })
export const firmwareUpgrade = (id: string, archivo: string) =>
  createTask(id, { name: 'download', file: archivo, fileType: '1 Firmware Upgrade Image' })

export interface Fault { _id: string; device: string; channel?: string; code?: string; message?: string; detail?: unknown; timestamp?: string; retries?: number }
export async function listFaults(deviceId: string): Promise<Fault[]> {
  return json(await nbi(`/faults?query=${q({ device: deviceId })}`))
}
export interface ArchivoAcs { _id: string; metadata?: { fileType?: string; oui?: string; productClass?: string; version?: string }; length?: number; uploadDate?: string }
export async function listFiles(): Promise<ArchivoAcs[]> { return json(await nbi('/files')) }

export async function putProvision(nombre: string, script: string): Promise<void> {
  const r = await nbi(`/provisions/${encodeURIComponent(nombre)}`, { method: 'PUT', body: script })
  if (!r.ok) throw new HttpError(502, `No se pudo instalar la provision (${r.status})`)
}
export async function putPreset(nombre: string, preset: Record<string, unknown>): Promise<void> {
  const r = await nbi(`/presets/${encodeURIComponent(nombre)}`, { method: 'PUT', body: JSON.stringify(preset), headers: { 'Content-Type': 'application/json' } })
  if (!r.ok) throw new HttpError(502, `No se pudo instalar el preset (${r.status})`)
}
