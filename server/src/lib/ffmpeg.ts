// Envoltorio de FFmpeg: transcodificación VOD a HLS multi-bitrate y lectura de duración.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { env } from '../env.ts'

function correr(bin: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true })
    let stderr = ''
    p.stderr.on('data', (d) => { stderr = (stderr + String(d)).slice(-4000) })
    p.on('error', (e) => reject(new Error(`No se pudo ejecutar ${bin}: ${e.message}. Instala FFmpeg o define FFMPEG_PATH.`)))
    p.on('close', (code) => resolve({ code: code ?? -1, stderr }))
  })
}

export async function obtenerDuracionSegundos(archivo: string): Promise<number | null> {
  const { stderr } = await correr(env.ffmpegPath, ['-i', archivo]).catch(() => ({ stderr: '' }))
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  return m ? Math.round(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) : null
}

const VARIANTES = [
  { nombre: '720p', alto: 720, vb: '2800k', ab: '128k', ancho_banda: 2_928_000 },
  { nombre: '480p', alto: 480, vb: '1200k', ab: '96k', ancho_banda: 1_296_000 },
]

/** Transcodifica una vez a HLS con varias calidades. Deja master.m3u8 en `salida`. */
export async function transcodificarHls(entrada: string, salida: string): Promise<void> {
  mkdirSync(salida, { recursive: true })
  for (const v of VARIANTES) {
    const dir = join(salida, v.nombre); mkdirSync(dir, { recursive: true })
    const r = await correr(env.ffmpegPath, ['-y', '-i', entrada, '-vf', `scale=-2:${v.alto}`, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', v.vb, '-c:a', 'aac', '-b:a', v.ab,
      '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_filename', join(dir, 'seg%04d.ts'), join(dir, 'index.m3u8')])
    if (r.code !== 0) throw new Error(`FFmpeg falló (${v.nombre}): ${r.stderr.split('\n').slice(-4).join(' ').trim()}`)
  }
  const master = ['#EXTM3U', ...VARIANTES.flatMap((v) => [`#EXT-X-STREAM-INF:BANDWIDTH=${v.ancho_banda},RESOLUTION=${Math.round((v.alto * 16) / 9)}x${v.alto}`, `${v.nombre}/index.m3u8`])].join('\n') + '\n'
  writeFileSync(join(salida, 'master.m3u8'), master)
}
