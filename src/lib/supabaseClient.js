import { createClient } from '@supabase/supabase-js'

const { VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_SUPABASE_PUBLISHABLE_KEY } = import.meta.env
const publishableKey = VITE_SUPABASE_PUBLISHABLE_KEY || VITE_SUPABASE_ANON_KEY

export const supabase = VITE_SUPABASE_URL && publishableKey
  ? createClient(VITE_SUPABASE_URL, publishableKey)
  : null
