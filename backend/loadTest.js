import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { adminConnection, batches, checked, studentConnection, term } from './connection.js'

const db = adminConnection()
const run = randomUUID().slice(0, 8).toUpperCase()
const users = []
const now = Date.now()
let course
let window

try {
  const occupied = await checked(db.from('registration_windows').select('semester'))
  const used = new Set(occupied.map(row => row.semester))
  const semester = [1,3,5,7].find(candidate => !used.has(candidate))
  if (!semester) throw new Error('The load test requires an unused odd semester to isolate its fixtures.')
  window = await checked(db.from('registration_windows').insert({
    semester, is_open: true, start_time: new Date(now-60_000).toISOString(), end_time: new Date(now+3_600_000).toISOString(),
  }).select('id').single())
  course = await checked(db.from('courses').insert({
    code: 'LOAD-' + run, title: 'Registration concurrency test', credit_hours: 1,
    semester, department: 'Testing', total_seats: 5,
  }).select('id').single())

  await batches(Array.from({ length: 50 }, (_,index) => index + 1), 5, async index => {
    const roll = `LOAD-${run}-${index}`
    const email = roll.toLowerCase() + '@student.cite.test'
    const password = 'Load!' + randomUUID()
    const { user } = await checked(db.auth.admin.createUser({ email, password, email_confirm: true,
      user_metadata: { name: 'Synthetic Load Student', roll_number: roll } }))
    const item = { id: user.id, roll, email, password }
    users.push(item)
    await checked(db.from('profiles').update({ semester, department: 'Testing' }).eq('id', user.id))
    await checked(db.from('challans').insert({
      challan_number: roll, student_id: user.id, term, amount: 100, due_date: new Date(now).toISOString().slice(0,10),
      status: 'paid', paid_at: new Date(now).toISOString(), verification_code: roll,
    }))
    item.client = studentConnection()
    await checked(item.client.auth.signInWithPassword({ email, password }))
  })

  const attempts = await Promise.all(users.map(({ client }) => client.rpc('register_for_course', { p_course_id: course.id })))
  const failed = attempts.filter(result => result.error)
  const successful = attempts.filter(result => result.data?.status === 'registered').length
  const waitlisted = attempts.filter(result => result.data?.status === 'waitlisted').length
  const totals = await checked(db.from('courses').select('enrolled_count,total_seats').eq('id', course.id).single())
  const registrations = await checked(db.from('registrations').select('status').eq('course_id', course.id))
  const overbooked = Math.max(0, totals.enrolled_count - totals.total_seats)
  console.log(`Requests: ${attempts.length}, succeeded: ${successful}, waitlisted: ${waitlisted}, failed: ${failed.length}, overbooked: ${overbooked}`)
  if (failed.length) throw new Error(failed[0].error.message)
  assert.equal(successful, 5)
  assert.equal(waitlisted, 45)
  assert.equal(registrations.filter(row => row.status === 'registered').length, 5)
  assert.equal(totals.enrolled_count, 5)
  assert.equal(overbooked, 0)
} finally {
  const cleanup = []
  if (course) cleanup.push(checked(db.from('courses').delete().eq('id', course.id)))
  if (window) cleanup.push(checked(db.from('registration_windows').delete().eq('id', window.id)))
  const results = await Promise.allSettled(cleanup)
  await batches(users, 5, async user => results.push(...await Promise.allSettled([checked(db.auth.admin.deleteUser(user.id))])))
  for (const result of results) if (result.status === 'rejected') console.error('Cleanup:', result.reason.message)
}
