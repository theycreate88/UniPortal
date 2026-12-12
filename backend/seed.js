import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { adminConnection, batches, checked } from './connection.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const candidates = [
  process.env.DATASET_DIR && resolve(root, process.env.DATASET_DIR),
  resolve(root, 'UniversityChaos_Dataset/UniversityChaos_Dataset/data'),
  resolve(dirname(fileURLToPath(import.meta.url)), 'fixture-data'),
].filter(Boolean)
const fixturePath = candidates.find(path => existsSync(resolve(path, 'users.json')))
if (!fixturePath) throw new Error('Dataset not found. Point DATASET_DIR to the supplied data/ folder.')

const read = async name => JSON.parse(await readFile(resolve(fixturePath, name + '.json'), 'utf8'))
const db = adminConnection()
const anchor = Date.now()
const minute = 60_000
const demoReference = Date.parse('2027-01-06T09:15:00+05:00')
const shift = raw => new Date(Date.parse(raw) - demoReference + anchor - 2 * minute).toISOString()
const relative = offset => new Date(anchor + offset * minute).toISOString()
const demoRolls = new Set(['FA24-BCS-001','FA24-BCS-002','FA24-BCS-003','FA24-BSE-001','FA24-BAI-001','FA24-BAI-002'])

async function upsert(table, rows, onConflict, ignoreDuplicates = false) {
  for (let index = 0; index < rows.length; index += 250) {
    await checked(db.from(table).upsert(rows.slice(index, index + 250), { onConflict, ignoreDuplicates }))
  }
}

const [users, catalog, offered, slots, windows, challans, registrations, dates, quizzes, history] = await Promise.all(
  ['users','course_catalog','courses','registration_slots','registration_windows','challans','registrations','date_sheet_exams','online_exams','results_history'].map(read),
)

const authUsers = new Map()
for (let page = 1; ; page++) {
  const listing = await checked(db.auth.admin.listUsers({ page, perPage: 1000 }))
  for (const user of listing.users) authUsers.set(user.email, user.id)
  if (listing.users.length < 1000) break
}

await batches(users, 8, async user => {
  if (authUsers.has(user.email)) return
  const { user: account } = await checked(db.auth.admin.createUser({
    email: user.email, password: user.password, email_confirm: true,
    user_metadata: { name: user.name, roll_number: user.rollNumber },
  }))
  authUsers.set(user.email, account.id)
})

const userIds = new Map(users.map(user => [user.rollNumber, authUsers.get(user.email)]))
const schedule = new Map(slots.map(slot => [slot.rollNumber, slot]))
await upsert('profiles', users.map(user => {
  const slot = schedule.get(user.rollNumber)
  const demo = demoRolls.has(user.rollNumber)
  return {
    id: userIds.get(user.rollNumber), name: user.name, roll_number: user.rollNumber, email: user.email,
    role: user.role, semester: user.semester || null, department: user.department, is_fee_defaulter: user.feeDefaulter,
    slot_start: demo ? relative(-30) : slot ? shift(slot.slotStart) : null,
    slot_end: demo ? relative(240) : slot ? shift(slot.slotEnd) : null,
  }
}), 'id')

const offeredByCode = new Map(offered.map(course => [course.code, course]))
await upsert('courses', catalog.map(course => {
  const current = offeredByCode.get(course.courseCode)
  return { code: course.courseCode, title: course.title, credit_hours: course.creditHours,
    semester: course.semester, department: current?.department ?? 'Historical catalog',
    total_seats: current?.totalSeats ?? 0, offered: Boolean(current) }
}), 'code', true)

const courseIds = new Map((await checked(db.from('courses').select('id,code'))).map(course => [course.code, course.id]))
await upsert('registration_windows', windows.map(window => ({
  semester: window.semester, start_time: shift(window.opensAt), end_time: shift(window.closesAt), is_open: window.isOpen,
})), 'semester')

await upsert('challans', challans.map(fee => ({
  challan_number: fee.challanNumber, student_id: userIds.get(fee.rollNumber), term: fee.term, amount: fee.amount,
  due_date: fee.dueDate, status: fee.status, paid_at: fee.paidAt || null, verification_code: fee.verificationCode || null,
})), 'challan_number', true)

await upsert('registrations', registrations.map(row => ({
  student_id: userIds.get(row.rollNumber), course_id: courseIds.get(row.courseCode),
  status: row.status, created_at: shift(row.createdAt),
})), 'student_id,course_id', true)
await checked(db.rpc('seed_recount_registrations'))

const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(anchor)
const historicalExams = new Map()
for (const row of history) historicalExams.set('history:' + row.semester + ':' + row.courseCode, row)
const exams = [
  ...dates.map(row => ({
    seed_key: 'datesheet:' + row.courseCode, course_id: courseIds.get(row.courseCode), title: row.title, type: row.type,
    exam_date: row.date, start_time: row.startTime, duration_minutes: row.durationMinutes, room: row.room, total_marks: row.totalMarks,
  })),
  ...quizzes.map(row => ({
    seed_key: 'online:' + row.courseCode, course_id: courseIds.get(row.courseCode), title: row.title,
    type: row.type === 'final' ? 'final' : 'midterm',
    exam_date: localDate, start_time: '09:00', duration_minutes: row.durationMinutes, room: 'ONLINE', is_scheduled: false,
    total_marks: row.totalMarks, opens_at: relative(row.opensInMinutes), closes_at: relative(row.closesInMinutes),
    questions: row.questions.map((question, index) => ({
      id: String(index + 1), prompt: question.text, options: question.options,
      correct_index: question.correctIndex, marks: question.marks,
    })),
  })),
  ...Array.from(historicalExams, ([seed_key,row]) => ({
    seed_key, course_id: courseIds.get(row.courseCode), title: row.courseCode + ' historical result', type: 'final',
    exam_date: '2025-12-01', start_time: '09:00', duration_minutes: 60, room: 'ARCHIVE',
    total_marks: row.totalMarks, is_scheduled: false, is_result_published: true,
  })),
]
await upsert('exams', exams, 'seed_key', true)
const examIds = new Map((await checked(db.from('exams').select('id,seed_key'))).map(exam => [exam.seed_key, exam.id]))
for (const exam of exams.filter(row => row.seed_key.startsWith('online:'))) {
  const examId = examIds.get(exam.seed_key)
  const attempts = await checked(db.from('exam_attempts').select('id').eq('exam_id', examId).limit(1))
  if (!attempts.length) await checked(db.from('exams').update({ opens_at: exam.opens_at, closes_at: exam.closes_at }).eq('id',examId))
}
await upsert('results', history.map(row => ({
  exam_id: examIds.get('history:' + row.semester + ':' + row.courseCode),
  student_id: userIds.get(row.rollNumber), marks: row.marks, total_marks: row.totalMarks, grade: row.grade,
  grade_point: row.gradePoints, semester: row.semester, published_at: '2025-12-15T09:00:00+05:00',
})), 'exam_id,student_id', true)
console.log(`Seeded ${users.length} accounts, ${offered.length} offered courses, ${exams.length} exams/archive entries, and ${history.length} historical results.`)
