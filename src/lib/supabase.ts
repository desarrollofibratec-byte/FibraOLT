import { createClient } from '@supabase/supabase-js'

// Solo clave publica (anon/publishable). La clave secreta vive unicamente en el backend.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
)
