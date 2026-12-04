import 'dotenv/config'

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Falta la variable de entorno ${name} en .env`)
  return value
}

export const env = {
  port: Number(process.env.PORT ?? 3000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  supabaseUrl: required('VITE_SUPABASE_URL', process.env.VITE_SUPABASE_URL),
  // La clave privada solo vive en el backend. Acepta ambos nombres.
  supabaseSecretKey: required(
    'SUPABASE_SECRET_KEY (o SUPABASE_SERVICE_ROLE_KEY)',
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY,
  ),
  defaultTenantId: process.env.DEFAULT_TENANT_ID ?? '00000000-0000-0000-0000-000000000001',
  ffmpegPath: process.env.FFMPEG_PATH ?? 'ffmpeg',
  tmdbApiKey: process.env.TMDB_API_KEY ?? '',
  streamingStorageDir: process.env.STREAMING_STORAGE_DIR ?? './storage/streaming',
  liveVideoCodec: process.env.LIVE_VIDEO_CODEC ?? 'h264_qsv',
  genieacsNbi: process.env.GENIEACS_NBI ?? 'http://localhost:7557',
}
