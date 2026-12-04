// Runner propio de migraciones (02-instalacion-real.md §2.4)
import 'dotenv/config'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'

const url = process.env.DATABASE_URL
if (!url || url.includes('TU_PASSWORD')) {
  console.error('Falta DATABASE_URL en .env (con la contraseña real de la base de datos)')
  process.exit(1)
}

const dir = join(process.cwd(), 'supabase', 'migrations')
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })

await client.connect()
await client.query(
  'create table if not exists public._migrations_aplicadas (nombre text primary key, aplicada_at timestamptz not null default now())',
)
const { rows } = await client.query<{ nombre: string }>('select nombre from public._migrations_aplicadas')
const hechas = new Set(rows.map((r) => r.nombre))

let n = 0
for (const f of files) {
  if (hechas.has(f)) continue
  console.log('Aplicando', f)
  try {
    await client.query('begin')
    await client.query(readFileSync(join(dir, f), 'utf8'))
    await client.query('insert into public._migrations_aplicadas (nombre) values ($1)', [f])
    await client.query('commit')
    n++
  } catch (e) {
    await client.query('rollback')
    console.error(`Fallo ${f}:`, (e as Error).message)
    await client.end()
    process.exit(1)
  }
}
console.log(n ? `${n} migracion(es) aplicadas` : 'Nada pendiente')
await client.end()
