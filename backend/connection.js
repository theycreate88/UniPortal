import { createClient } from '@supabase/supabase-js'

export const term = 'Spring 2027'
const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY

const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }

export function adminConnection() {
  if (!url || !serviceKey) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the root .env.local.')
  return createClient(url, serviceKey, { auth })
}

export function studentConnection() {
  if (!url || !publicKey) throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in the root .env.local.')
  return createClient(url, publicKey, { auth })
}

export async function checked(request) {
  const { data, error } = await request
  if (error) throw new Error(error.message)
  return data
}

export async function batches(items, size, handler) {
  for (let index = 0; index < items.length; index += size) {
    await Promise.all(items.slice(index, index + size).map(handler))
  }
}
