create function private.exam_deadline(e public.exams, a public.exam_attempts) returns timestamptz
language sql immutable set search_path = '' as $$
  select least(e.closes_at, a.started_at + make_interval(mins => e.duration_minutes))
$$;

create function private.finish_attempt(a public.exam_attempts, e public.exams, p_auto boolean)
returns public.exam_attempts language plpgsql set search_path = '' as $$
begin
  update public.exam_attempts
  set status = case when p_auto then 'auto-submitted' else 'submitted' end,
      submitted_at = case when p_auto then private.exam_deadline(e,a) else clock_timestamp() end,
      score = coalesce((select sum((q->>'marks')::numeric) from jsonb_array_elements(e.questions) as items(q)
               where a.answers->>(q->>'id') = q->>'correct_index'),0)
  where id = a.id returning * into a;
  return a;
end;
$$;

create function public.finalize_due_attempts() returns integer language plpgsql security definer set search_path = '' as $$
declare a public.exam_attempts; e public.exams; finalized integer := 0;
begin
  for a in select attempts.* from public.exam_attempts attempts join public.exams exams on exams.id = attempts.exam_id
    where attempts.status = 'in progress' and private.exam_deadline(exams,attempts) <= clock_timestamp()
    for update of attempts skip locked limit 1000
  loop
    select * into e from public.exams where id = a.exam_id;
    perform private.finish_attempt(a,e,true);
    finalized := finalized + 1;
  end loop;
  return finalized;
end;
$$;

create function public.start_exam_attempt(p_exam_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; e public.exams; a public.exam_attempts; deadline timestamptz;
begin
  p := private.student();
  select * into e from public.exams where id = p_exam_id for share;
  if not found or jsonb_array_length(e.questions) < 10 or e.opens_at is null then raise exception 'Online exam not found'; end if;
  if not exists(select 1 from public.registrations where student_id = p.id and course_id = e.course_id and status = 'registered' for share)
  then raise exception 'Register for this course before taking its exam' using errcode = '42501'; end if;
  if not private.fee_ok(p.id) then raise exception 'Exam entry blocked: fee unpaid'; end if;

  select * into a from public.exam_attempts where exam_id = e.id and student_id = p.id for update;
  if not found then
    if clock_timestamp() < e.opens_at or clock_timestamp() >= e.closes_at then raise exception 'Exam window is closed'; end if;
    insert into public.exam_attempts(exam_id, student_id, started_at) values(e.id,p.id,clock_timestamp())
      on conflict (exam_id,student_id) do nothing;
    select * into a from public.exam_attempts where exam_id = e.id and student_id = p.id for update;
  end if;
  deadline := private.exam_deadline(e,a);
  if a.status = 'in progress' and clock_timestamp() >= deadline then a := private.finish_attempt(a,e,true); end if;
  return jsonb_build_object('attempt',to_jsonb(a) - 'score', 'title',e.title, 'deadline',deadline, 'server_now',clock_timestamp(),
    'questions', case when a.status = 'in progress' then (
      select jsonb_agg(jsonb_build_object('id',q->>'id','prompt',q->>'prompt','options',q->'options','marks',q->'marks') order by position)
      from jsonb_array_elements(e.questions) with ordinality as rows(q,position)
    ) else '[]'::jsonb end);
end;
$$;

create function public.save_exam_answer(p_exam_id uuid,p_question_id text,p_option integer) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; a public.exam_attempts; e public.exams;
begin
  p := private.student();
  select * into e from public.exams where id = p_exam_id for share;
  select * into a from public.exam_attempts where exam_id = p_exam_id and student_id = p.id for update;
  if not found or a.status <> 'in progress' then raise exception 'This attempt is closed'; end if;
  if clock_timestamp() >= private.exam_deadline(e,a) then raise exception 'Exam time ended'; end if;
  if p_option is null or not exists(select 1 from jsonb_array_elements(e.questions) q
      where q->>'id' = p_question_id and p_option >= 0 and p_option < jsonb_array_length(q->'options')) then
    raise exception 'Select a valid answer';
  end if;
  update public.exam_attempts set answers = jsonb_set(answers,array[p_question_id],to_jsonb(p_option),true) where id = a.id;
end;
$$;

create function public.submit_exam_attempt(p_exam_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; a public.exam_attempts; e public.exams;
begin
  p := private.student();
  select * into e from public.exams where id = p_exam_id for share;
  select * into a from public.exam_attempts where exam_id = p_exam_id and student_id = p.id for update;
  if not found then raise exception 'Start this exam first'; end if;
  if a.status = 'submitted' then return to_jsonb(a) - 'score'; end if;
  if a.status = 'auto-submitted' or clock_timestamp() >= private.exam_deadline(e,a) then
    raise exception 'Exam time ended. Saved answers are submitted automatically.';
  end if;
  return to_jsonb(private.finish_attempt(a,e,false)) - 'score';
end;
$$;

create function private.exam_slot(p_date date,p_time time,p_duration integer) returns tsrange
language sql immutable set search_path = '' as $$
  select tsrange(p_date + p_time, p_date + p_time + make_interval(mins => p_duration), '[)')
$$;

create function private.clash_report() returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('first',ca.code,'second',cb.code,'type',case
    when a.room = b.room and people.overlap then 'Room and student clash'
    when a.room = b.room then 'Room clash' else 'Student clash' end)
    order by a.exam_date,a.start_time,ca.code,cb.code),'[]'::jsonb)
  from public.exams a
  join public.exams b on a.id < b.id
    and private.exam_slot(a.exam_date,a.start_time,a.duration_minutes) && private.exam_slot(b.exam_date,b.start_time,b.duration_minutes)
  join public.courses ca on ca.id = a.course_id
  join public.courses cb on cb.id = b.course_id
  cross join lateral (select exists (
    select 1 from public.registrations x join public.registrations y using(student_id)
    where x.course_id = a.course_id and y.course_id = b.course_id and x.status = 'registered' and y.status = 'registered'
  ) as overlap) people
  where a.is_scheduled and b.is_scheduled and (a.room = b.room or people.overlap)
$$;

create function public.exam_clashes() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return private.clash_report();
end;
$$;

create function public.admin_save_exam(p_exam jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.exams; previous public.exams; target uuid := nullif(p_exam->>'id','')::uuid; items jsonb;
begin
  perform private.require_admin();
  perform pg_advisory_xact_lock(42000,1);
  e := jsonb_populate_record(null::public.exams,p_exam);
  items := coalesce(e.questions,'[]'::jsonb);
  if jsonb_typeof(items) <> 'array' then raise exception 'Questions must be an array'; end if;
  if jsonb_array_length(items) > 0 then
    if jsonb_array_length(items) < 10 or e.opens_at is null or e.closes_at is null then
      raise exception 'An online exam needs at least 10 questions and opening and closing times';
    end if;
    if exists(select 1 from jsonb_array_elements(items) q where nullif(trim(q->>'id'),'') is null
      or nullif(trim(q->>'prompt'),'') is null
      or jsonb_typeof(q->'options') is distinct from 'array'
      or case when jsonb_typeof(q->'options') = 'array' then jsonb_array_length(q->'options') < 2
        or coalesce((q->>'correct_index')::integer,-1) not between 0 and jsonb_array_length(q->'options')-1 else true end
      or coalesce((q->>'marks')::integer,0) <= 0
      or exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(q->'options') = 'array' then q->'options' else '[]' end) opt where nullif(trim(opt),'') is null))
      or (select count(distinct q->>'id') from jsonb_array_elements(items) q) <> jsonb_array_length(items) then
      raise exception 'Every question needs a unique ID, a prompt, choices, a valid answer and positive marks';
    end if;
    select sum((q->>'marks')::integer) into e.total_marks from jsonb_array_elements(items) q;
  end if;
  e.is_scheduled := coalesce(e.is_scheduled,true);
  e.room := upper(trim(e.room));
  if e.is_scheduled then
    if nullif(e.room,'') is null then raise exception 'Enter a room for the date sheet'; end if;
    if exists(select 1 from public.exams b where b.is_scheduled and b.id is distinct from target
      and private.exam_slot(e.exam_date,e.start_time,e.duration_minutes) && private.exam_slot(b.exam_date,b.start_time,b.duration_minutes)
      and (e.room = b.room or exists (
        select 1 from public.registrations x join public.registrations y using(student_id)
        where x.course_id = e.course_id and y.course_id = b.course_id and x.status = 'registered' and y.status = 'registered'
      ))) then raise exception 'Schedule clash: this room or a registered student already has an overlapping exam'; end if;
  end if;
  if target is null then
    insert into public.exams(course_id,title,type,exam_date,start_time,duration_minutes,room,total_marks,questions,opens_at,closes_at,is_scheduled)
      values(e.course_id,e.title,e.type,e.exam_date,e.start_time,e.duration_minutes,e.room,e.total_marks,items,e.opens_at,e.closes_at,e.is_scheduled)
      returning id into target;
  else
    select * into previous from public.exams where id = target for update;
    if not found then raise exception 'Exam not found'; end if;
    if exists(select 1 from public.exam_attempts where exam_id = target) and
      (previous.questions is distinct from items or previous.total_marks is distinct from e.total_marks or
      previous.duration_minutes is distinct from e.duration_minutes or previous.opens_at is distinct from e.opens_at or
      previous.closes_at is distinct from e.closes_at or previous.course_id is distinct from e.course_id) then
      raise exception 'Exam content and timing are locked once attempts exist';
    end if;
    update public.exams set course_id=e.course_id,title=e.title,type=e.type,exam_date=e.exam_date,start_time=e.start_time,
      duration_minutes=e.duration_minutes,room=e.room,total_marks=e.total_marks,questions=items,opens_at=e.opens_at,
      closes_at=e.closes_at,is_scheduled=e.is_scheduled,is_revised=previous.is_revised or previous.is_datesheet_published where id=target;
    if previous.is_datesheet_published then
      insert into public.notifications(student_id,message)
        select distinct student_id,'Date sheet revised: ' || e.title from public.registrations
        where course_id in (previous.course_id,e.course_id) and status='registered';
    end if;
  end if;
  return target;
end;
$$;

create function public.publish_datesheet() returns integer
language plpgsql security definer set search_path = '' as $$
declare updated integer;
begin
  perform private.require_admin();
  perform pg_advisory_xact_lock(42000,1);
  -- Prevent enrollment changes while comparing students across exam courses.
  perform pg_advisory_xact_lock(41000,s) from generate_series(1,8) s;
  if jsonb_array_length(private.clash_report()) > 0 then raise exception 'Resolve schedule clashes before publishing'; end if;
  update public.exams set is_datesheet_published = true where is_scheduled and not is_datesheet_published;
  get diagnostics updated = row_count;
  return updated;
end;
$$;

create function public.student_exams() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.profiles;
begin
  p := private.student();
  return jsonb_build_object('fee_paid',private.fee_ok(p.id),'items',(
    select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'code',c.code,'type',e.type,
      'exam_date',e.exam_date,'start_time',e.start_time,'duration_minutes',e.duration_minutes,'room',e.room,
      'is_datesheet_published',e.is_scheduled and e.is_datesheet_published,'is_revised',e.is_revised,
      'opens_at',e.opens_at,'closes_at',e.closes_at,'online',jsonb_array_length(e.questions) >= 10,
      'attempt_status',a.status) order by e.exam_date,e.start_time,e.title),'[]'::jsonb)
    from public.registrations r join public.courses c on c.id = r.course_id join public.exams e on e.course_id = c.id
    left join public.exam_attempts a on a.exam_id=e.id and a.student_id=p.id
    where r.student_id=p.id and r.status='registered' and (e.is_datesheet_published or e.opens_at is not null)
  ));
end;
$$;

create function private.grade(p_percent numeric) returns table(grade text, points numeric)
language sql immutable set search_path = '' as $$
  select scale.label,scale.points from (values (85,'A',4.00),(80,'A-',3.67),(75,'B+',3.33),(70,'B',3.00),
    (65,'B-',2.67),(60,'C+',2.33),(55,'C',2.00),(50,'D',1.00),(0,'F',0.00)) scale(minimum,label,points)
  where p_percent >= scale.minimum order by scale.minimum desc limit 1
$$;
create function public.publish_exam_results(p_exam_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare e public.exams; updated integer;
begin
  perform private.require_admin();
  select * into e from public.exams where id = p_exam_id for update;
  if not found then raise exception 'Exam not found'; end if;
  if e.closes_at is not null and clock_timestamp() < e.closes_at then raise exception 'Wait until the exam window closes before publishing'; end if;
  perform public.finalize_due_attempts();
  insert into public.results(exam_id,student_id,marks,total_marks,grade,grade_point,semester)
  select e.id,a.student_id,a.score,e.total_marks,g.grade,g.points,c.semester
    from public.exam_attempts a cross join public.courses c cross join lateral private.grade(a.score * 100 / e.total_marks) g
    where a.exam_id=e.id and c.id=e.course_id and a.status in ('submitted','auto-submitted')
    on conflict(exam_id,student_id) do update set marks=excluded.marks,total_marks=excluded.total_marks,
      grade=excluded.grade,grade_point=excluded.grade_point,published_at=clock_timestamp();
  get diagnostics updated = row_count;
  if updated = 0 then raise exception 'There are no graded attempts to publish'; end if;
  update public.exams set is_result_published=true where id=e.id;
  return updated;
end;
$$;

create function public.admin_set_marks(p_attempt_id uuid,p_marks numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.exam_attempts; e public.exams;
begin
  perform private.require_admin();
  select exams.* into e from public.exams exams join public.exam_attempts a on a.exam_id=exams.id
    where a.id=p_attempt_id for update of exams;
  select * into a from public.exam_attempts where id=p_attempt_id for update;
  if not found or a.status='in progress' then raise exception 'Graded attempt not found'; end if;
  if p_marks is null or p_marks not between 0 and e.total_marks then raise exception 'Marks must be within the exam maximum'; end if;
  update public.exam_attempts set score=p_marks where id=a.id;
  update public.results r set marks=p_marks,grade=g.grade,grade_point=g.points
    from private.grade(p_marks * 100 / e.total_marks) g where r.exam_id=a.exam_id and r.student_id=a.student_id;
end;
$$;

create function public.student_results() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.profiles;
begin
  p := private.student();
  return (with own as (
    select r.semester,r.marks,r.total_marks,r.grade,r.grade_point,r.published_at,c.title,c.code,c.credit_hours,e.title as exam_title
    from public.results r join public.exams e on e.id=r.exam_id join public.courses c on c.id=e.course_id
    where r.student_id=p.id and e.is_result_published
  ), semesters as (
    select semester, sum(grade_point * credit_hours) as points, sum(credit_hours) as credits from own group by semester
  ), grades as (
    select semester,credits,round(points/credits,2) as gpa,
      round(sum(points) over(order by semester)/sum(credits) over(order by semester),2) as cgpa from semesters
  ) select jsonb_build_object('results',(select coalesce(jsonb_agg(to_jsonb(own) order by semester,code,exam_title),'[]') from own),
       'semesters',(select coalesce(jsonb_agg(to_jsonb(grades) order by semester),'[]') from grades)));
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.start_exam_attempt(uuid), public.save_exam_answer(uuid,text,integer), public.submit_exam_attempt(uuid),
  public.finalize_due_attempts(), public.exam_clashes(), public.admin_save_exam(jsonb), public.publish_datesheet(),
  public.student_exams(), public.publish_exam_results(uuid), public.admin_set_marks(uuid,numeric), public.student_results()
  from public, anon, authenticated;
grant execute on function public.start_exam_attempt(uuid), public.save_exam_answer(uuid,text,integer), public.submit_exam_attempt(uuid),
  public.exam_clashes(), public.admin_save_exam(jsonb), public.publish_datesheet(), public.student_exams(),
  public.publish_exam_results(uuid), public.admin_set_marks(uuid,numeric), public.student_results() to authenticated;
grant execute on function public.finalize_due_attempts() to service_role;

do $migration$
begin
  if exists(select 1 from pg_available_extensions where name='pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('university-chaos-finalize-exams','* * * * *','select public.finalize_due_attempts()');
  end if;
end
$migration$;
