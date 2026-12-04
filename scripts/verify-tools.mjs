// Verifica las herramientas de 01-instalacion-software.md
import { execSync } from 'node:child_process'

const tools = [
  ['Node.js', 'node --version', true],
  ['npm', 'npm --version', true],
  ['Git', 'git --version', true],
  ['Docker', 'docker --version', false],
  ['PM2', 'pm2 --version', false],
  ['Claude Code', 'claude --version', false],
  ['Supabase CLI', 'supabase --version', false],
  ['Cloudflared', 'cloudflared --version', false],
  ['Java (solo fsMk)', 'java --version', false],
]
let fail = 0
for (const [name, cmd, required] of tools) {
  try {
    const out = execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n')[0].trim()
    console.log(`OK    ${name.padEnd(18)} ${out}`)
  } catch {
    console.log(`${required ? 'FALTA' : 'opc. '} ${name.padEnd(18)} no instalado`)
    if (required) fail++
  }
}
process.exit(fail ? 1 : 0)
