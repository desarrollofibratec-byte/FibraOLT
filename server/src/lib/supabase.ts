import { createClient } from '@supabase/supabase-js'
import { env } from '../env.ts'

// Cliente con privilegios totales (bypassa RLS). Filtrar SIEMPRE por tenant_id.
export const supabaseAdmin = createClient(env.supabaseUrl, env.supabaseSecretKey, {
  auth: { persistSession: false, autoRefreshToken: false },
})
