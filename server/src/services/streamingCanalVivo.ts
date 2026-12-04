// Procesos FFmpeg de canales en vivo. Viven en memoria (canalId → proceso), NO en la base:
// por eso al arrancar se reconcilia el estado (reconciliarEstadoAlArrancar).
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { env } from '../env.ts'
import { supabaseAdmin as db } from '../lib/supabase.ts'

const procesos = new Map<string, ChildProcess>()
export const carpetaCanal = (canalId: string) => resolve(env.streamingStorageDir, 'live', canalId)

export async function iniciarCanal(canalId: string, urlOrigen: string): Promise<'iniciado' | 'ya_activo'> {
  if (procesos.has(canalId)) return 'ya_activo' // no-op: nunca dos procesos para el mismo canal
  const dir = carpetaCanal(canalId)
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
  await db.from('streaming_canales').update({ estado: 'iniciando', carpeta_hls: dir }).eq('id', canalId)
  const args = ['-y', '-fflags', '+genpts', '-i', urlOrigen, '-c:v', env.liveVideoCodec, '-c:a', 'aac', '-b:a', '128k',
    '-f', 'hls', '-hls_time', '4', '-hls_list_size', '6', '-hls_flags', 'delete_segments+append_list', '-hls_segment_filename', join(dir, 'seg%05d.ts'), join(dir, 'index.m3u8')]
  const p = spawn(env.ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  procesos.set(canalId, p)
  let ultimo = ''
  p.stderr?.on('data', (d) => { ultimo = (ultimo + String(d)).slice(-500) })
  const marcar = setInterval(async () => {
    if (existsSync(join(dir, 'index.m3u8')) && procesos.get(canalId) === p) {
      clearInterval(marcar)
      await db.from('streaming_canales').update({ estado: 'transmitiendo' }).eq('id', canalId)
    }
  }, 1500)
  const terminar = async (motivo: string) => {
    clearInterval(marcar)
    if (procesos.get(canalId) === p) procesos.delete(canalId)
    await db.from('streaming_canales').update({ estado: 'detenido' }).eq('id', canalId)
    if (motivo) console.error(`[streaming] canal ${canalId}: ${motivo}`)
  }
  p.on('error', (e) => { void terminar(`no se pudo lanzar FFmpeg: ${e.message}`) })
  p.on('close', (code) => { void terminar(code === 0 || code === null ? '' : `FFmpeg salió con ${code}: ${ultimo.split('\n').slice(-2).join(' ')}`) })
  return 'iniciado'
}

export async function detenerCanal(canalId: string): Promise<void> {
  const p = procesos.get(canalId)
  if (p) { procesos.delete(canalId); p.kill('SIGKILL') }
  await db.from('streaming_canales').update({ estado: 'detenido' }).eq('id', canalId)
  rmSync(carpetaCanal(canalId), { recursive: true, force: true })
}

export const canalActivo = (canalId: string) => procesos.has(canalId)

/** Un reinicio deja el Map vacío: cualquier canal "iniciando/transmitiendo" en la base es un fantasma. */
export async function reconciliarEstadoAlArrancar(): Promise<void> {
  const { error } = await db.from('streaming_canales').update({ estado: 'detenido' }).in('estado', ['iniciando', 'transmitiendo'])
  if (error) console.error('[streaming] reconciliar:', error.message)
}
