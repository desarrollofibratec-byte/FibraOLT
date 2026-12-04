// La API binaria de RouterOS NO puede ejecutar `/export`; el respaldo de configuración se pide por SSH.
// Es solo lectura: `/export hide-sensitive` no cambia nada en el router y omite contraseñas/claves.
import { runShell } from '../ssh/shell.ts'
import { HttpError } from '../lib/errors.ts'
import type { MkRow } from '../lib/mikrotik.ts'

const PROMPT = /\[[^\]\n]+\]\s*>\s*$/

export async function exportarConfig(mk: Pick<MkRow, 'host' | 'ssh_port' | 'username' | 'password'>): Promise<string> {
  const T = 120_000
  const r = await runShell(
    {
      host: mk.host, port: mk.ssh_port, protocol: 'ssh', password: mk.password,
      // Sufijos de login de RouterOS: c = sin colores, t = sin autodetección de terminal, 512w = ancho 512 (sin cortes de línea)
      username: `${mk.username}+ct512w`,
    },
    { promptRe: PROMPT, stepTimeoutMs: T },
    [{ send: '/export hide-sensitive', timeoutMs: T }],
  )
  const salida = (r[0]?.salida ?? '').split('\n').filter((l) => !PROMPT.test(l)).join('\n').trim()
  if (/expected end of command|bad command name|syntax error|no such command/i.test(salida.slice(0, 300))) {
    throw new HttpError(502, `El router rechazó «/export hide-sensitive» (¿RouterOS muy antiguo?): ${salida.slice(0, 120)}`)
  }
  return salida
}
