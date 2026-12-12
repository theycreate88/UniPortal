/* oxlint-disable react/jsx-key -- DataTable keys these row cells when rendering them. */
import { BookOpen, CalendarDays, CreditCard, Download, ListChecks, Plus, Search, ShieldCheck, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './lib/supabaseClient.js'
import { downloadCsv, getWindowStatus, money, PAGE_SIZE, pkDate, query, rpc, TERM, useAction, useResource, wallTimeInput, wallTimeIso } from './lib/portal.js'
import { DataTable, Empty, Feedback, Field, LoadState, Metrics, Notice, PageTitle, Pager, Panel, Status } from './components/Portal.jsx'

const COURSE_COLUMNS = 'id,code,title,credit_hours,semester,department,total_seats,enrolled_count'
const EXAM_COLUMNS = 'id,course_id,title,type,exam_date,start_time,duration_minutes,room,total_marks,questions,opens_at,closes_at,is_scheduled,is_datesheet_published,is_result_published'
const match = value => '%' + value.trim().replace(/[%_]/g,'') + '%'
const selectAll = async builder => {
  const result = []
  for (let index = 0; ; index += 500) {
    const page = await query(builder.range(index,index+499))
    result.push(...page)
    if (page.length < 500) return result
  }
}

export function AdminDashboard() {
  const stats = useResource('admin-dashboard',() => Promise.all([
    rpc('admin_stats'),
    query(supabase.from('courses').select(COURSE_COLUMNS).eq('offered',true).order('code')),
    query(supabase.from('registration_windows').select('id,semester,start_time,end_time,is_open').order('semester')),
  ]))
  const toggle = useAction(stats.reload)
  return <div className="page-stack"><PageTitle title="Administration dashboard" description="Manage enrollment capacity, registration windows, and the semester’s fee and exam records." />
    <LoadState resource={stats}>{([data,courses,windows]) => <>
      <Metrics items={[
        ['Total students',data.students,Users,'Across all programs'],['Fee challans',data.paid + ' / ' + data.unpaid,CreditCard,'Paid / outstanding'],
        ['Registrations today',data.registrationsToday,ListChecks,'Asia/Karachi'],['Courses nearly full',data.nearlyFull,BookOpen,'Two or fewer available seats'],
      ]} />
      <div className="split-grid"><Panel title="Registration windows" action={<Link to="/admin/window">Manage schedule</Link>}>
        <Feedback action={toggle} />
        <DataTable headings={['Semester','Window','Action']} rows={windows.map(row => [
          row.id,row.semester,<Status>{getWindowStatus(row)}</Status>,
          <button className="button button-small" disabled={toggle.busy}
            onClick={() => toggle.run(() => query(supabase.from('registration_windows').update({is_open:!row.is_open}).eq('id',row.id)),
              row.is_open ? 'Registration window disabled.' : 'Registration window enabled.')}>{row.is_open ? 'Disable' : 'Enable'}</button>,
        ])} />
      </Panel><Panel title="Seat capacity" action={<Link to="/admin/courses">Manage courses</Link>}>
        <DataTable headings={['Course','Filled','Capacity']} rows={courses.filter(row => row.total_seats > 0)
          .sort((a,b) => (a.total_seats-a.enrolled_count)-(b.total_seats-b.enrolled_count)).slice(0,5)
          .map(row => [row.id,<strong>{row.code} · {row.title}</strong>,row.enrolled_count,row.total_seats])} />
      </Panel></div>
    </>}</LoadState>
    <StudentSearch />
  </div>
}

function StudentSearch() {
  const [page,setPage] = useState(0)
  const [input,setInput] = useState('')
  const [mode,setMode] = useState('name')
  const resource = useResource(JSON.stringify([mode,input,page]),() => {
    let request = supabase.from('profiles').select('id,name,roll_number,semester,department,is_fee_defaulter')
      .eq('role','student').order('roll_number').range(page*PAGE_SIZE,(page+1)*PAGE_SIZE)
    if (input.trim()) request = request.ilike(mode,match(input))
    return query(request)
  })
  return <Panel title="Student directory" description="Look up students by name or roll number." action={<div className="inline search-controls">
    <Field label="Search by"><select value={mode} onChange={event => { setMode(event.target.value); setPage(0) }}><option value="name">Name</option><option value="roll_number">Roll number</option></select></Field>
    <Field label="Search students" type="search" value={input} onChange={event => { setInput(event.target.value); setPage(0) }} />
  </div>}>
    <LoadState resource={resource}>{rows => <>
      <DataTable headings={['Name','Roll number','Department','Semester','Fee flag']} rows={rows.slice(0,PAGE_SIZE).map(row=>[
        row.id,<strong>{row.name}</strong>,row.roll_number,row.department,row.semester,row.is_fee_defaulter ? <Status tone="danger">Defaulter</Status> : '—',
      ])} />
      <Pager page={page} setPage={setPage} hasNext={rows.length>PAGE_SIZE} />
    </>}</LoadState>
  </Panel>
}

export function AdminCourses() {
  const [page,setPage] = useState(0)
  const [filter,setFilter] = useState('')
  const [selected,setSelected] = useState(null)
  const resource = useResource(JSON.stringify([page,filter]),() => {
    let scoped = supabase.from('courses').select(COURSE_COLUMNS).eq('offered',true).order('code')
      .range(page*PAGE_SIZE,(page+1)*PAGE_SIZE)
    if (filter.trim()) scoped = scoped.ilike('code',match(filter))
    return query(scoped)
  })
  const action = useAction(resource.reload)
  const report = useAction()
  return <div className="page-stack"><PageTitle title="Manage courses" description="Edit offered courses, adjust capacity, and export registration rosters."
    action={<button className="button button-primary" onClick={() => setSelected({})}><Plus size={17} /> Add course</button>} />
    <Feedback action={action} /><Feedback action={report} />
    {selected && <Panel title={selected.id ? 'Edit ' + selected.code : 'Add a course'}><form key={selected.id || 'new'} className="form-grid" onSubmit={async event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const fields = {
        title:form.get('title').trim(),department:form.get('department').trim(),
        credit_hours:Number(form.get('credit_hours')),total_seats:Number(form.get('total_seats')),
      }
      const outcome = await action.run(() => selected.id
        ? query(supabase.from('courses').update(fields).eq('id',selected.id))
        : query(supabase.from('courses').insert({ ...fields, code:form.get('code').trim().toUpperCase(), semester:Number(form.get('semester')) })), 'Course saved.')
      if (outcome.ok) setSelected(null)
    }}>
      <Field label="Course code" name="code" defaultValue={selected.code} disabled={Boolean(selected.id)} required />
      <Field label="Course title" name="title" defaultValue={selected.title} required />
      <Field label="Department" name="department" defaultValue={selected.department} required />
      <Field label="Semester" name="semester" type="number" min="1" max="8" defaultValue={selected.semester || 6} disabled={Boolean(selected.id)} required />
      <Field label="Credit hours" name="credit_hours" type="number" min="1" max="18" defaultValue={selected.credit_hours || 3} required />
      <Field label="Seat capacity" name="total_seats" type="number" min={selected.enrolled_count ?? 0} defaultValue={selected.total_seats ?? 30} required />
      <div className="form-actions"><button type="button" className="button" onClick={() => setSelected(null)}>Cancel</button><button className="button button-primary" disabled={action.busy}>Save course</button></div>
    </form></Panel>}
    <Panel title="Offered courses" action={<Field label="Search course codes" type="search" value={filter} onChange={event=>{setFilter(event.target.value);setPage(0)}} />}>
      <LoadState resource={resource}>{rows=><>
        <DataTable headings={['Code','Course','Semester','Credits','Enrolled','Actions']} rows={rows.slice(0,PAGE_SIZE).map(row=>[
          row.id,<strong>{row.code}</strong>,row.title,row.semester,row.credit_hours,row.enrolled_count + ' / ' + row.total_seats,
          <div className="inline"><button className="button button-small" onClick={() => setSelected(row)}>Edit</button>
            <button className="button button-small" disabled={report.busy} onClick={() => report.run(async () => {
              const records = await selectAll(supabase.from('registrations').select('id,status,created_at,profiles(name,roll_number)')
                .eq('course_id',row.id).in('status',['registered','waitlisted']).order('id'))
              downloadCsv(row.code + '-registrations.csv',['Student','Roll number','Status','Created'],records.map(item => [item.profiles?.name,item.profiles?.roll_number,item.status,item.created_at]))
            },'Roster exported.')}><Download size={15} /> Roster</button></div>,
        ])} />
        <Pager page={page} setPage={setPage} hasNext={rows.length>PAGE_SIZE} />
      </>}</LoadState>
    </Panel>
  </div>
}

export function AdminChallans() {
  const [page,setPage] = useState(0)
  const [status,setStatus] = useState('')
  const [number,setNumber] = useState('')
  const [selected,setSelected] = useState('')
  const [flag,setFlag] = useState(false)
  const resource = useResource(JSON.stringify([page,number,status]),() => {
    let request = supabase.from('challans').select('id,challan_number,amount,due_date,status,profiles(name,roll_number)').eq('term',TERM)
      .order('challan_number').range(page*PAGE_SIZE,(page+1)*PAGE_SIZE)
    if (number.trim()) request = request.ilike('challan_number',match(number))
    if (status) request = request.eq('status',status)
    return query(request)
  })
  const action = useAction(resource.reload)
  return <div className="page-stack"><PageTitle title="Challan management" description="Review the semester’s fee records and reject invalid challans." action={<Link to="/verify-challan" className="button"><ShieldCheck size={16} /> Verify challan</Link>} />
    <Feedback action={action} />
    {selected && <Panel title="Reject challan" description="A rejected challan cannot be paid through the student portal.">
      <label className="checkline"><input type="checkbox" checked={flag} onChange={event=>setFlag(event.target.checked)} /> Mark the student as a fee defaulter</label>
      <div className="form-actions"><button className="button" onClick={()=>setSelected('')}>Cancel</button><button className="button button-danger" disabled={action.busy} onClick={async () => {
        const result=await action.run(() => rpc('reject_challan',{p_challan_id:selected,p_flag:flag}),'Challan rejected.')
        if(result.ok)setSelected('')
      }}>Reject challan</button></div>
    </Panel>}
    <Panel title="Fee records" action={<div className="inline search-controls"><Field label="Challan number" type="search" value={number} onChange={event=>{setNumber(event.target.value);setPage(0)}} />
      <Field label="Status"><select value={status} onChange={event=>{setStatus(event.target.value);setPage(0)}}><option value="">All statuses</option><option value="paid">Paid</option><option value="generated">Unpaid</option><option value="rejected">Rejected</option></select></Field></div>}>
      <LoadState resource={resource}>{rows=><>
        <DataTable headings={['Challan number','Student','Amount','Due date','Status','Action']} rows={rows.slice(0,PAGE_SIZE).map(row=>[
          row.id,<strong>{row.challan_number}</strong>,`${row.profiles?.name} · ${row.profiles?.roll_number}`,money(row.amount),pkDate(row.due_date),
          <Status tone={row.status==='generated'?'warn':undefined}>{row.status==='generated'?'Unpaid':row.status}</Status>,
          row.status==='rejected'?'—':<button className="button button-small" onClick={()=>{setFlag(false);setSelected(row.id)}}>Reject</button>,
        ])} />
        <Pager page={page} setPage={setPage} hasNext={rows.length>PAGE_SIZE} />
      </>}</LoadState>
    </Panel>
  </div>
}

export function AdminWindow() {
  const [semester,setSemester] = useState(6)
  const resource = useResource('windows',() => query(supabase.from('registration_windows').select('id,semester,start_time,end_time,is_open').order('semester')))
  const action = useAction(resource.reload)
  return <div className="page-stack"><PageTitle title="Registration windows" description="Set when students may add and drop courses. Times are in Pakistan Standard Time." />
    <Feedback action={action} />
    <LoadState resource={resource}>{rows => {
      const current = rows.find(row=>row.semester===semester)
      return <><Panel title="Set registration window"><form className="form-grid" key={`${semester}-${current?.start_time}-${current?.end_time}-${current?.is_open}`} onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const fields = { start_time:wallTimeIso(form.get('start_time')),end_time:wallTimeIso(form.get('end_time')),is_open:form.has('is_open') }
        action.run(() => current ? query(supabase.from('registration_windows').update(fields).eq('id',current.id))
          : query(supabase.from('registration_windows').insert({...fields,semester})), 'Registration window saved.')
      }}>
        <Field label="Semester"><select value={semester} onChange={event=>setSemester(Number(event.target.value))}>{Array.from({length:8},(_,index)=><option key={index+1}>{index+1}</option>)}</select></Field>
        <Field label="Starts at" name="start_time" type="datetime-local" defaultValue={wallTimeInput(current?.start_time)} required />
        <Field label="Ends at" name="end_time" type="datetime-local" defaultValue={wallTimeInput(current?.end_time)} required />
        <label className="checkline"><input type="checkbox" name="is_open" defaultChecked={current?.is_open} /> Enable registration during this window</label>
        <div className="form-actions"><button className="button button-primary" disabled={action.busy}>Save window</button></div>
      </form></Panel><Panel title="Semester windows"><DataTable headings={['Semester','Start','End','Status']} rows={rows.map(row=>[
        row.id,row.semester,pkDate(row.start_time,{timeStyle:'short'}),pkDate(row.end_time,{timeStyle:'short'}),<Status>{getWindowStatus(row)}</Status>,
      ])} /></Panel></>
    }}</LoadState>
  </div>
}

function ExamEditor({ exam, courses, save, onClose }) {
  const [online,setOnline] = useState(Boolean(exam.questions?.length))
  const [scheduled,setScheduled] = useState(exam.is_scheduled ?? true)
  const [questions,setQuestions] = useState(exam.questions?.length ? exam.questions : Array.from({length:10},(_,index)=>({
    id:String(index+1),prompt:'',options:['','','',''],correct_index:0,marks:1,
  })))
  function update(index,fields) {
    setQuestions(current=>current.map((question,position)=>position===index?{...question,...fields}:question))
  }
  return <Panel title={exam.id ? 'Edit exam' : 'Create exam'}><form className="form-grid" onSubmit={async event=>{
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const result = await save.run(()=>rpc('admin_save_exam',{p_exam:{
      id:exam.id, course_id:form.get('course'), title:form.get('title'), type:form.get('type'),
      exam_date:form.get('exam_date'),start_time:form.get('start_time'), duration_minutes:Number(form.get('duration')),
      room:scheduled?form.get('room'):'ONLINE', total_marks:Number(form.get('total_marks')) || 10,
      opens_at:online?wallTimeIso(form.get('opens')):null,closes_at:online?wallTimeIso(form.get('closes')):null,
      is_scheduled:scheduled,questions:online?questions:[],
    }}),'Exam saved.')
    if(result.ok)onClose()
  }}>
    <Field label="Course"><select name="course" defaultValue={exam.course_id} required><option value="">Choose a course</option>{courses.map(row=><option key={row.id} value={row.id}>{row.code} · {row.title}</option>)}</select></Field>
    <Field label="Title" name="title" defaultValue={exam.title} required />
    <Field label="Exam type"><select name="type" defaultValue={exam.type || 'final'}><option value="midterm">Midterm</option><option value="final">Final</option></select></Field>
    <Field label="Exam date" name="exam_date" type="date" defaultValue={exam.exam_date} required />
    <Field label="Start time (PKT)" name="start_time" type="time" defaultValue={exam.start_time?.slice(0,5) || '09:00'} required />
    <Field label="Duration (minutes)" name="duration" type="number" min="1" max="1440" defaultValue={exam.duration_minutes || 60} required />
    <label className="checkline"><input type="checkbox" checked={scheduled} onChange={event=>setScheduled(event.target.checked)} /> Include in date sheet</label>
    {scheduled&&<Field label="Room" name="room" defaultValue={exam.room === 'ONLINE' ? '' : exam.room} required />}
    <label className="checkline"><input type="checkbox" checked={online} onChange={event=>setOnline(event.target.checked)} /> Enable online MCQ exam</label>
    {!online&&<Field label="Total marks" name="total_marks" type="number" min="1" defaultValue={exam.total_marks || 100} required />}
    {online&&<>
      <Field label="Opens (PKT)" type="datetime-local" name="opens" defaultValue={wallTimeInput(exam.opens_at)} required />
      <Field label="Closes (PKT)" type="datetime-local" name="closes" defaultValue={wallTimeInput(exam.closes_at)} required />
      <section className="form-wide"><h3>Multiple-choice questions</h3><div className="questions">{questions.map((question,index)=><fieldset className="question form-grid" key={question.id}>
        <legend>Question {index+1}</legend>
        <div className="form-wide"><Field label="Prompt" value={question.prompt} onChange={event=>update(index,{prompt:event.target.value})} required /></div>
        {question.options.map((choice,position)=><Field label={`Choice ${position+1}`} value={choice} key={position} required
          onChange={event=>update(index,{options:question.options.map((value,key)=>key===position?event.target.value:value)})} />)}
        <Field label="Correct choice"><select value={question.correct_index} onChange={event=>update(index,{correct_index:Number(event.target.value)})}>
          {question.options.map((_,position)=><option value={position} key={position}>{position+1}</option>)}</select></Field>
        <Field label="Marks" value={question.marks} type="number" min="1" onChange={event=>update(index,{marks:Number(event.target.value)})} required />
      </fieldset>)}</div></section>
    </>}
    <div className="form-actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button className="button button-primary" disabled={save.busy}>Save exam</button></div>
  </form></Panel>
}

export function AdminExams() {
  const [editor,setEditor] = useState(null)
  const resource = useResource('admin-exams',()=>Promise.all([
    query(supabase.from('exams').select(EXAM_COLUMNS+',courses(code)').or('is_scheduled.eq.true,opens_at.not.is.null').order('exam_date').order('start_time')),
    query(supabase.from('courses').select('id,code,title').eq('offered',true).order('code')), rpc('exam_clashes'),
  ]))
  const action = useAction(resource.reload)
  return <div className="page-stack"><PageTitle title="Exams & date sheet" description="Schedule exams, resolve clashes, and publish the date sheet."
    action={<button className="button button-primary" onClick={()=>setEditor({})}><Plus size={17} /> Create exam</button>} />
    <Feedback action={action} />
    <LoadState resource={resource}>{([exams,courses,clashes])=><>
      <Panel title="Date sheet readiness" action={<button className="button button-primary" disabled={action.busy} onClick={()=>action.run(()=>rpc('publish_datesheet'),'Date sheet published.')}>Publish date sheet</button>}>
        {clashes.length ? <><Notice>Resolve {clashes.length} scheduling clash(es) before publishing.</Notice><ul className="clash-list">{clashes.map((item,index)=><li key={index}><strong>{item.type}</strong> · {item.first} and {item.second}</li>)}</ul></>
          : <Notice tone="success">No overlapping rooms or student schedules found.</Notice>}
      </Panel>
      {editor&&<ExamEditor key={editor.id || 'new'} exam={editor} courses={courses} save={action} onClose={()=>setEditor(null)} />}
      <Panel title="Exam schedule"><DataTable headings={['Course','Exam','Date / start','Room','Visibility','Action']} rows={exams.map(row=>[
        row.id,row.courses?.code,<strong>{row.title}</strong>,`${pkDate(row.exam_date)} · ${row.start_time.slice(0,5)}`,row.room,
        <Status>{row.is_datesheet_published?'Published':row.opens_at?'Online':'Draft'}</Status>,
        <button className="button button-small" onClick={()=>setEditor(row)}>Edit</button>,
      ])} /></Panel>
    </>}</LoadState>
  </div>
}

function ExamResults({ exam }) {
  const [published,setPublished] = useState(exam.is_result_published)
  const resource = useResource(exam.id,() => selectAll(supabase.from('exam_attempts').select('id,score,status,profiles(name,roll_number)')
    .eq('exam_id',exam.id).in('status',['submitted','auto-submitted']).order('id')))
  const action = useAction(resource.reload)
  return <Panel title={exam.title} description={exam.courses?.code + ' · Maximum ' + exam.total_marks} action={<Status>{published ? 'Published' : 'Draft results'}</Status>}>
    <Feedback action={action} />
    <LoadState resource={resource}>{rows=>{
      const scores=rows.map(row=>Number(row.score))
      return <>
        <Metrics items={[
          ['Average',scores.length?(scores.reduce((n,i)=>n+i,0)/scores.length).toFixed(1):'—',ListChecks],
          ['Highest',scores.length?Math.max(...scores):'—',BookOpen],['Lowest',scores.length?Math.min(...scores):'—',CalendarDays],
        ]} />
        <div className="form-actions"><button className="button" disabled={!rows.length} onClick={()=>downloadCsv(exam.courses?.code+'-exam-results.csv',['Name','Roll number','Marks','Total','Status'],
          rows.map(row=>[row.profiles?.name,row.profiles?.roll_number,row.score,exam.total_marks,row.status]))}><Download size={17} /> Export CSV</button>
          <button className="button button-primary" disabled={action.busy||!rows.length} onClick={async ()=>{
            const outcome=await action.run(()=>rpc('publish_exam_results',{p_exam_id:exam.id}),'Results published.')
            if(outcome.ok)setPublished(true)
          }}>Publish results</button></div>
        <DataTable headings={['Student','Roll number','Status','Marks']} rows={rows.map(row=>[
          row.id,row.profiles?.name,row.profiles?.roll_number,<Status tone="good">{row.status}</Status>,
          <form className="inline score-form" onSubmit={event=>{
            event.preventDefault()
            action.run(()=>rpc('admin_set_marks',{p_attempt_id:row.id,p_marks:Number(new FormData(event.currentTarget).get('marks'))}),'Marks updated.')
          }}><input aria-label={`Marks for ${row.profiles?.roll_number}`} name="marks" type="number" min="0" max={exam.total_marks} step=".01" defaultValue={row.score} required />
            <button className="button button-small" disabled={action.busy}>Save</button></form>,
        ])} empty="No graded attempts are available yet." />
      </>
    }}</LoadState>
  </Panel>
}

export function AdminResults() {
  const [selected,setSelected] = useState('')
  const resource = useResource('result-exams',()=>query(supabase.from('exams').select('id,title,total_marks,is_result_published,courses(code)')
    .not('opens_at','is',null).order('title')))
  return <div className="page-stack"><PageTitle title="Manage exam results" description="Review graded attempts, correct marks, and publish results to students." />
    <LoadState resource={resource}>{exams=>{
      const exam=exams.find(row=>row.id===selected)
      return <><Panel title="Choose an exam"><Field label="Online exam"><select value={selected} onChange={event=>setSelected(event.target.value)}><option value="">Choose an exam</option>
        {exams.map(row=><option key={row.id} value={row.id}>{row.courses?.code} · {row.title}</option>)}</select></Field></Panel>
        {exam?<ExamResults key={exam.id} exam={exam} />:<Panel><Empty><Search size={18} /> Select an exam to view its attempts.</Empty></Panel>}</>
    }}</LoadState>
  </div>
}

