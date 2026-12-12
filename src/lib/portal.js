import { useEffect, useEffectEvent, useState } from 'react'
import { supabase } from './supabaseClient.js'

export const TERM = 'Spring 2027'
export const PAGE_SIZE = 12
export const GRADES = [['A',85,4],['A−',80,3.67],['B+',75,3.33],['B',70,3],['B−',65,2.67],['C+',60,2.33],['C',55,2],['D',50,1],['F',0,0]]

export function authEmail(value) {
  const identifier = value.trim().toLowerCase()
  if (identifier.includes('@')) return identifier
  if (identifier === 'admin-001') return 'admin@cite.test'
  if (identifier === 'tch-001') return 'teacher@cite.test'
  return identifier + '@student.cite.test'
}

export async function query(request) {
  const { data, error } = await request
  if (error) throw new Error(error.message)
  return data
}

export function rpc(name, args) {
  return query(supabase.rpc(name, args))
}

export function useResource(key, request, intervalMs = 0) {
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState({ key: null, revision: -1 })
  const fetchData = useEffectEvent(request)
  useEffect(() => {
    let active = true
    let sequence = 0
    async function load() {
      const current = ++sequence
      try {
        const data = await fetchData()
        if (active && current === sequence) setResult({ key, revision, data })
      } catch (error) {
        if (active && current === sequence) setResult({ key, revision, error: error.message })
      }
    }
    load()
    const timer = intervalMs ? setInterval(load, intervalMs) : null
    return () => { active = false; clearInterval(timer) }
  }, [intervalMs, key, revision])
  const current = result.key === key && result.revision === revision
  return { data: current ? result.data : undefined, error: current ? result.error : undefined, loading: !current,
    reload: () => setRevision(value => value + 1) }
}

export function useAction(reload) {
  const [state, setState] = useState({})
  async function run(action, message) {
    setState({ busy: true })
    try {
      const value = await action()
      setState({ success: typeof message === 'function' ? message(value) : message })
      reload?.()
      return { ok: true, value }
    } catch (error) {
      setState({ error: error.message })
      return { ok: false }
    }
  }
  return { ...state, run }
}

export function pkDate(value, options = {}) {
  if (!value) return '—'
  const instant = new Date(value.length === 10 ? value + 'T00:00:00+05:00' : value)
  return new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', dateStyle: 'medium', ...options }).format(instant)
}

export function wallTimeInput(value) {
  if (!value) return ''
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Karachi', dateStyle: 'short', timeStyle: 'short',
  }).format(new Date(value)).replace(' ', 'T')
}

export function wallTimeIso(value) {
  return value ? new Date(value + '+05:00').toISOString() : null
}

export function money(value) {
  return 'PKR ' + Number(value ?? 0).toLocaleString('en-PK')
}

export function getWindowStatus(window) {
  const now = Date.now()
  if (!window?.is_open || now < Date.parse(window.start_time) || now > Date.parse(window.end_time)) return 'Closed'
  return 'Open'
}

export function downloadCsv(file, headers, rows) {
  function quote(value) {
    const cell = String(value ?? '')
    const safe = /^[=+\-@\t\r]/.test(cell) ? "'" + cell : cell
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const content = [headers, ...rows].map(row => row.map(quote).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: file })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const currentChallan = studentId => query(supabase.from('challans')
  .select('id,challan_number,amount,due_date,status,paid_at,verification_code')
  .eq('student_id',studentId).eq('term',TERM).maybeSingle())

export const ownRegistrations = studentId => query(supabase.from('registrations')
  .select('id,status,created_at,course_id,courses(code,title,credit_hours,total_seats,enrolled_count)')
  .eq('student_id',studentId).in('status',['registered','waitlisted']).order('created_at'))

export const regWindow = semester => query(supabase.from('registration_windows')
  .select('semester,start_time,end_time,is_open').eq('semester',semester).maybeSingle())
