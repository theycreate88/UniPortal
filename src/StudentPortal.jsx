/* oxlint-disable react/jsx-key -- DataTable keys these row cells when rendering them. */
import { Bell, BookOpen, CalendarDays, Clock3, CreditCard, Download, FileCheck2, GraduationCap, ListChecks, Printer, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from './lib/supabaseClient.js'
import { currentChallan, ownRegistrations, regWindow, query, rpc, money, pkDate, getWindowStatus, PAGE_SIZE, GRADES, useAction, useResource } from './lib/portal.js'
import { DataTable, Empty, Feedback, Field, LoadState, Metrics, Notice, PageTitle, Pager, Panel, Status } from './components/Portal.jsx'

const statusText = { generated:'Unpaid', paid:'Paid', rejected:'Rejected', registered:'Registered', waitlisted:'Waitlisted' }
const portalStatus = value => statusText[value] ?? value
const credited = courses => courses.filter(item => item.status === 'registered').reduce((total,item) => total + (item.courses?.credit_hours ?? 0),0)

function useStudentOverview(profile) {
  return useResource(profile.id, async () => {
    const [challan, courses, window, exams, notifications] = await Promise.all([
      currentChallan(profile.id), ownRegistrations(profile.id), regWindow(profile.semester), rpc('student_exams'),
      query(supabase.from('notifications').select('id,message,is_read,created_at').eq('student_id',profile.id).order('created_at',{ascending:false}).limit(8)),
    ])
    return { challan, courses, window, exams, notifications }
  })
}

function SlotNote({ profile, window }) {
  const [now,setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()),1000)
    return () => clearInterval(timer)
  },[])
  if (getWindowStatus(window) === 'Closed') return <Notice tone="info">The registration window is closed for semester {profile.semester}.</Notice>
  if (!profile.slot_start) return <Notice tone="success">Registration is open for your semester.</Notice>
  const seconds = Math.ceil((Date.parse(profile.slot_start) - now) / 1000)
  if (seconds > 0) return <Notice tone="info">Your registration slot opens {pkDate(profile.slot_start,{timeStyle:'short'})}. Time remaining: {timeLeft(seconds)}.</Notice>
  if (now > Date.parse(profile.slot_end)) return <Notice tone="info">Your assigned registration slot ended at {pkDate(profile.slot_end,{timeStyle:'short'})}.</Notice>
  return <Notice tone="success">Your registration slot is open until {pkDate(profile.slot_end,{timeStyle:'short'})}.</Notice>
}

function ExamList({ overview, publishedOnly = false }) {
  const [now,setNow] = useState(Date.now)
  useEffect(() => {
    if (publishedOnly) return
    const timer = setInterval(() => setNow(Date.now()),1000)
    return () => clearInterval(timer)
  },[publishedOnly])
  const entries = overview.items.filter(exam => publishedOnly ? exam.is_datesheet_published : exam.online)
  return <>
    {!overview.fee_paid && <Notice>Exam entry blocked: fee unpaid.</Notice>}
    <DataTable headings={publishedOnly ? ['Course','Exam','Date & time','Room'] : ['Course','Online exam','Opens','Action']} rows={entries.map(exam => {
      const isOpen = now >= Date.parse(exam.opens_at) && now < Date.parse(exam.closes_at)
      const completed = ['submitted','auto-submitted'].includes(exam.attempt_status)
      const end = Number(exam.duration_minutes)
      return publishedOnly ? [exam.id,exam.code,<span className="cell-label">{exam.title} {exam.is_revised && <Status tone="warn">Revised</Status>}</span>,
        `${pkDate(exam.exam_date)} · ${exam.start_time.slice(0,5)} · ${end} min`,exam.room]
        : [exam.id,exam.code,exam.title,pkDate(exam.opens_at,{timeStyle:'short'}),
          completed ? <Status tone="good">{exam.attempt_status}</Status>
            : overview.fee_paid && isOpen ? <Link className="button button-primary button-small" to={`/student/exam/${exam.id}`}>{exam.attempt_status ? 'Resume exam' : 'Take exam'}</Link>
              : <Status>{isOpen ? 'Fee blocked' : 'Closed'}</Status>]
    })} empty={publishedOnly ? 'No published exams for your registered courses.' : 'No online exams for your registered courses.'} />
  </>
}

export function StudentDashboard({ profile }) {
  const overview = useStudentOverview(profile)
  const notification = useAction(overview.reload)
  return <div className="page-stack"><PageTitle title="Student dashboard" description="An overview of your registration, fees, and exams." />
    <LoadState resource={overview}>{({ challan, courses, window, exams, notifications }) => <>
      <section className="welcome"><div><p>{profile.department} · Semester {profile.semester}</p><h2>Welcome, {profile.name.split(' ')[0]}.</h2><span>{profile.roll_number}</span></div><Link className="button welcome-button" to="/student/register"><BookOpen size={17} /> Browse courses</Link></section>
      <SlotNote profile={profile} window={window} />
      <Metrics items={[
        ['Fee status',portalStatus(challan?.status) || 'Pending',CreditCard,challan && money(challan.amount)],
        ['Registered',courses.filter(row => row.status === 'registered').length,BookOpen,'Courses'],
        ['Credits',credited(courses) + ' / 18',GraduationCap,'Semester limit'],
        ['Waitlisted',courses.filter(row => row.status === 'waitlisted').length,ListChecks,'Courses'],
      ]} />
      <div className="split-grid"><Panel title="My courses" description="This semester" action={<Link to="/student/courses">View all</Link>}>
        <DataTable headings={['Course','Status']} rows={courses.slice(0,5).map(row => [row.id,<strong>{row.courses?.code} · {row.courses?.title}</strong>,<Status>{portalStatus(row.status)}</Status>])} empty="You have no registrations yet." />
      </Panel><Panel title="Notifications" description="Registration and exam updates">
        <Feedback action={notification} />
        {!notifications.length ? <Empty>You’re all caught up.</Empty> : <ul className="notification-list">{notifications.map(item => <li key={item.id}><Bell size={16} /><span>{item.message}<small>{pkDate(item.created_at,{timeStyle:'short'})}</small></span>{!item.is_read && <button className="button button-small" disabled={notification.busy} onClick={() => notification.run(() => query(supabase.from('notifications').update({is_read:true}).eq('id',item.id)))}>Mark read</button>}</li>)}</ul>}
      </Panel></div>
      <Panel title="Online exams" description="Active exams for your registered courses"><ExamList overview={exams} /></Panel>
    </>}</LoadState>
  </div>
}

export function StudentChallan({ profile }) {
  const resource = useResource(profile.id,() => currentChallan(profile.id))
  const payment = useAction(resource.reload)
  return <div className="page-stack"><PageTitle title="Fee & challan" description="View your semester fee and confirm your simulated payment." />
    <Feedback action={payment} />
    <LoadState resource={resource}>{challan => challan ? <Panel title="Spring 2027 fee challan" action={<Status tone={challan.status === 'generated' ? 'warn' : undefined}>{portalStatus(challan.status)}</Status>}>
      <div className="challan-layout"><div className="challan-amount"><CreditCard size={26} /><p>Semester fee</p><strong>{money(challan.amount)}</strong></div>
      <dl className="details"><div><dt>Challan number</dt><dd>{challan.challan_number}</dd></div><div><dt>Due date</dt><dd>{pkDate(challan.due_date)}</dd></div>
        {challan.paid_at && <div><dt>Paid on</dt><dd>{pkDate(challan.paid_at,{timeStyle:'short'})}</dd></div>}
        {challan.verification_code && challan.status === 'paid' && <div><dt>Verification code</dt><dd className="break-word">{challan.verification_code}</dd></div>}
      </dl></div>
      {challan.status === 'generated' && <div className="form-actions"><button className="button button-primary" disabled={payment.busy} onClick={() => payment.run(() => rpc('pay_challan',{p_challan_id:challan.id}),'Payment recorded. Your verification code is ready.')}>Pay fee (simulation)</button></div>}
      {challan.status === 'rejected' && <Notice>Contact the administration about this rejected challan.</Notice>}
      {challan.status === 'paid' && <div className="form-actions"><Link className="button" to="/verify-challan"><ShieldCheck size={17} /> Verify a challan</Link></div>}
    </Panel> : <Panel><Empty>No fee challan exists for this semester.</Empty></Panel>}</LoadState>
  </div>
}

export function StudentRegister({ profile }) {
  const [page,setPage] = useState(0)
  const [filter,setFilter] = useState('')
  const resource = useResource(JSON.stringify([profile.id,page,filter]),async () => {
    let list = supabase.from('courses').select('id,code,title,credit_hours,total_seats,enrolled_count')
      .eq('semester',profile.semester).eq('offered',true).order('code').range(page*PAGE_SIZE,(page+1)*PAGE_SIZE)
    if (filter.trim()) list = list.ilike('title','%' + filter.trim() + '%')
    const [courses, existing, window] = await Promise.all([query(list),ownRegistrations(profile.id),regWindow(profile.semester)])
    return { courses, existing, window }
  }, 8000)
  const registration = useAction(resource.reload)
  return <div className="page-stack"><PageTitle title="Course registration" description="Browse offered courses and claim a seat during your assigned registration slot." />
    <Feedback action={registration} />
    <Panel title={`Semester ${profile.semester} courses`} action={<Field label="Search course titles" type="search" value={filter} onChange={event => { setFilter(event.target.value); setPage(0) }} />}>
      <LoadState resource={resource}>{({ courses, existing, window }) => <>
        <SlotNote profile={profile} window={window} />
        <DataTable headings={['Code','Course title','Credits','Seats remaining','Action']} rows={courses.slice(0,PAGE_SIZE).map(row => {
          const current = existing.find(item => item.course_id === row.id)
          const seats = row.total_seats - row.enrolled_count
          return [row.id,<strong>{row.code}</strong>,row.title,row.credit_hours,<Status tone={seats <= 1 ? 'warn' : 'good'}>{seats} / {row.total_seats}</Status>,current ? <Status>{portalStatus(current.status)}</Status> :
            <button className={`button button-small ${seats > 0 ? 'button-primary' : ''}`} disabled={registration.busy}
              onClick={() => registration.run(() => rpc('register_for_course',{p_course_id:row.id}), result => result.status === 'waitlisted' ? 'Course is full. You joined the waitlist.' : 'You are registered.')}>{seats > 0 ? 'Register' : 'Join waitlist'}</button>]
        })} />
        {(page > 0 || courses.length > PAGE_SIZE) && <Pager page={page} setPage={setPage} hasNext={courses.length > PAGE_SIZE} />}
      </>}</LoadState>
    </Panel>
  </div>
}

export function StudentCourses({ profile }) {
  const resource = useResource(profile.id,() => Promise.all([ownRegistrations(profile.id),regWindow(profile.semester)]))
  const drop = useAction(resource.reload)
  return <div className="page-stack"><PageTitle title="My courses" description="Manage your registrations and waitlist positions." action={<Link className="button button-primary" to="/student/register">Find courses</Link>} />
    <Feedback action={drop} />
    <LoadState resource={resource}>{([courses,window]) => <Panel title={`Registered credits: ${credited(courses)} of 18`} action={<Status>{getWindowStatus(window)}</Status>}>
      <DataTable headings={['Code','Course title','Credits','Status','Action']} rows={courses.map(row => [
        row.id,row.courses?.code,row.courses?.title,row.courses?.credit_hours,<Status>{portalStatus(row.status)}</Status>,
        <button className="button button-small" disabled={drop.busy || getWindowStatus(window) === 'Closed'} onClick={() => drop.run(() => rpc('drop_course_registration',{p_registration_id:row.id}),'Course dropped.')}>Drop</button>,
      ])} empty="You have no registered or waitlisted courses." />
    </Panel>}</LoadState>
  </div>
}

export function StudentDateSheet() {
  const resource = useResource('date-sheet',() => rpc('student_exams'))
  return <div className="page-stack"><PageTitle title="My date sheet" description="Your published exams in chronological order. Times are in Pakistan Standard Time."
    action={<button className="button" onClick={() => window.print()}><Printer size={17} /> Print date sheet</button>} />
    <LoadState resource={resource}>{overview => <>
      <Panel title="Published schedule"><ExamList overview={overview} publishedOnly /></Panel>
      <Panel title="Online exams" className="no-print"><ExamList overview={overview} /></Panel>
    </>}</LoadState>
  </div>
}

function timeLeft(seconds) {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  return (hours > 0 ? hours + ':' : '') + String(minutes).padStart(2,'0') + ':' + String(seconds % 60).padStart(2,'0')
}

export function StudentExam() {
  const { id } = useParams()
  const attempt = useResource(id,() => rpc('start_exam_attempt',{p_exam_id:id}))
  return <div className="page-stack"><PageTitle title="Online examination" description="Your answers save as you go. The server controls the timer." />
    <LoadState resource={attempt}>{data => <ExamAttempt key={data.attempt.id + data.attempt.status} data={data} examId={id} reload={attempt.reload} />}</LoadState>
  </div>
}

function ExamAttempt({ data, examId, reload }) {
  const [answers,setAnswers] = useState(data.attempt.answers)
  const [timing] = useState(() => ({ server:Date.parse(data.server_now), local:performance.now() }))
  const [seconds,setSeconds] = useState(() => Math.max(0,Math.ceil((Date.parse(data.deadline)-timing.server)/1000)))
  const save = useAction()
  const inProgress = data.attempt.status === 'in progress'
  useEffect(() => {
    if (!inProgress) return
    const timer = setInterval(() => {
      const remaining = Math.max(0,Math.ceil((Date.parse(data.deadline) - timing.server - (performance.now()-timing.local))/1000))
      setSeconds(remaining)
      if (remaining === 0) {
        clearInterval(timer)
        reload()
      }
    },300)
    return () => clearInterval(timer)
  },[data.deadline,inProgress,reload,timing])
  if (!inProgress) return <Panel title={data.title}><Notice tone="success">{data.attempt.status === 'auto-submitted' ? 'Time expired. Your saved answers were submitted automatically.' : 'Your exam was submitted.'}</Notice><p className="result-notice">Official results appear after publication.</p><Link className="button" to="/student/datesheet">Back to date sheet</Link></Panel>
  return <Panel title={data.title} action={<span className="exam-time"><Clock3 size={18} /> {timeLeft(seconds)}</span>}>
    <Feedback action={save} />
    <div className="questions">{data.questions.map((question,index) => <fieldset className="question" key={question.id}>
      <legend>{index + 1}. {question.prompt} <small>{question.marks} mark(s)</small></legend>
      {question.options.map((option,choice) => <label className="option" key={choice}>
        <input type="radio" name={question.id} checked={answers[question.id] === choice} disabled={save.busy || seconds === 0}
          onChange={async () => {
            const previous = answers
            setAnswers(current => ({...current,[question.id]:choice}))
            const result = await save.run(() => rpc('save_exam_answer',{p_exam_id:examId,p_question_id:question.id,p_option:choice}))
            if (!result.ok) setAnswers(previous)
          }} /> {option}
      </label>)}
    </fieldset>)}</div>
    <div className="form-actions"><span>{Object.keys(answers).length} of {data.questions.length} answered</span>
      <button className="button button-primary" disabled={save.busy || seconds === 0} onClick={async () => {
        const result = await save.run(() => rpc('submit_exam_attempt',{p_exam_id:examId}))
        if (result.ok) reload()
      }}><FileCheck2 size={17} /> Submit exam</button></div>
  </Panel>
}

export function StudentResults() {
  const resource = useResource('results', () => rpc('student_results'))
  return <div className="page-stack"><PageTitle title="My results" description="Published marks, semester GPA, and your running CGPA." />
    <LoadState resource={resource}>{({ results,semesters }) => <>
      <Metrics items={[['Cumulative GPA',semesters.at(-1)?.cgpa.toFixed(2) ?? '—',GraduationCap,'Credit-weighted'],['Semesters',semesters.length,CalendarDays,'Published records'],['Published exams',results.length,Download,'Results available']]} />
      <Panel title="Grading scale"><div className="grade-scale">{GRADES.map(([grade,minimum,point]) => <span key={grade}><strong>{grade}</strong> {minimum}% · {point.toFixed(2)}</span>)}</div></Panel>
      {semesters.slice().reverse().map(row => <Panel key={row.semester} title={`Semester ${row.semester}`} action={<div className="inline"><Status tone="good">GPA {row.gpa.toFixed(2)}</Status><Status>CGPA {row.cgpa.toFixed(2)}</Status></div>}>
        <DataTable headings={['Course','Assessment','Marks','Percentage','Grade']} rows={results.filter(item => item.semester === row.semester).map(item => [
          item.code + ':' + item.exam_title,<strong>{item.code} · {item.title}</strong>,item.exam_title,`${item.marks} / ${item.total_marks}`,
          (item.marks * 100 / item.total_marks).toFixed(1) + '%',<Status>{item.grade}</Status>,
        ])} />
      </Panel>)}
      {!semesters.length && <Panel><Empty>No results have been published for your account.</Empty></Panel>}
    </>}</LoadState>
  </div>
}

