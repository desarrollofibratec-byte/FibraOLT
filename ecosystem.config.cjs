// PM2 — produccion. Un solo proceso backend (ver 02-instalacion-real.md §2.10)
module.exports = {
  apps: [
    {
      name: 'fibraolt',
      script: 'server/src/index.ts',
      interpreter: 'node',
      interpreter_args: '--import tsx',
      env: { NODE_ENV: 'production', PORT: 3000 },
      watch: false,
      max_memory_restart: '512M',
    },
  ],
}
