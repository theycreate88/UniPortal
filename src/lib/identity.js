import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient.js'
import { query } from './portal.js'

export function useIdentity() {
  const [session,setSession] = useState(undefined)
  const [current,setCurrent] = useState({ id:null })
  const id = session?.user.id
  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((event,next) => setSession(next))
    return () => data.subscription.unsubscribe()
  }, [])
  useEffect(() => {
    if (!id) return
    let active = true
    query(supabase.from('profiles').select('id,name,roll_number,role,semester,department,is_fee_defaulter,slot_start,slot_end')
      .eq('id',id).single()).then(
      profile => { if (active) setCurrent({id,profile}) },
      error => { if (active) setCurrent({id,error:error.message}) },
    )
    return () => { active = false }
  }, [id])
  return {
    loading: Boolean(supabase) && (session === undefined || (id && current.id !== id)),
    profile: id === current.id ? current.profile : null,
    error: id === current.id ? current.error : null,
    signOut: () => supabase?.auth.signOut(),
  }
}

export function homeFor(profile) {
  return profile?.role === 'admin' ? '/admin/dashboard' : '/student/dashboard'
}

