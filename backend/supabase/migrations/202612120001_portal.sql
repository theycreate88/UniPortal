create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  roll_number text not null unique,
  email text not null unique,
  role text not null default 'student' check (role in ('student','admin','teacher')),
  semester integer check (semester between 1 and 8),
  department text,
  is_fee_defaulter boolean not null default false,
  slot_start timestamptz,
  slot_end timestamptz,
  check ((slot_start is null and slot_end is null) or (slot_start is not null and slot_end is not null and slot_end > slot_start))
);
create function private.create_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name, roll_number, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', 'Student'),
          upper(coalesce(new.raw_user_meta_data->>'roll_number', new.id::text)), lower(new.email));
  return new;
end;
$$;
create trigger create_portal_profile after insert on auth.users
for each row execute function private.create_profile();

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  title text not null,
  credit_hours integer not null check (credit_hours between 1 and 18),
  semester integer not null check (semester between 1 and 8),
  department text not null,
  total_seats integer not null check (total_seats >= 0),
  enrolled_count integer not null default 0 check (enrolled_count between 0 and total_seats),
  offered boolean not null default true
);
create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  course_id uuid not null references public.courses(id) on delete cascade,
  status text not null check (status in ('registered','waitlisted','dropped')),
  created_at timestamptz not null default now(),
  unique (student_id, course_id)
);
create index registration_queue on public.registrations(course_id, status, created_at, id);
create index student_registration_status on public.registrations(student_id, status);
create table public.challans (
  id uuid primary key default gen_random_uuid(),
  challan_number text not null unique,
  student_id uuid not null references public.profiles(id) on delete cascade,
  term text not null default 'Spring 2027',
  amount numeric(10,2) not null check (amount > 0),
  due_date date not null,
  status text not null check (status in ('generated','paid','rejected')),
  paid_at timestamptz,
  verification_code text unique,
  unique(student_id, term),
  check (status <> 'paid' or (paid_at is not null and verification_code is not null))
);
create index challan_status on public.challans(status);
create table public.registration_windows (
  id uuid primary key default gen_random_uuid(),
  semester integer unique not null check (semester between 1 and 8),
  start_time timestamptz not null,
  end_time timestamptz not null,
  is_open boolean not null default false,
  check (end_time > start_time)
);
create table public.exams (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null,
  type text not null check (type in ('midterm','final')),
  exam_date date not null,
  start_time time not null,
  duration_minutes integer not null check (duration_minutes between 1 and 1440),
  room text not null,
  total_marks integer not null default 10 check (total_marks > 0),
  questions jsonb not null default '[]' check (jsonb_typeof(questions) = 'array'),
  opens_at timestamptz,
  closes_at timestamptz,
  is_scheduled boolean not null default true,
  is_datesheet_published boolean not null default false,
  is_revised boolean not null default false,
  is_result_published boolean not null default false,
  seed_key text unique,
  check ((opens_at is null and closes_at is null) or
    (opens_at is not null and closes_at is not null and closes_at > opens_at))
);
create index exam_schedule on public.exams(exam_date, room) where is_scheduled;
create table public.exam_attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  answers jsonb not null default '{}' check (jsonb_typeof(answers) = 'object'),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score numeric(6,2) check (score >= 0),
  status text not null default 'in progress' check (status in ('in progress','submitted','auto-submitted')),
  unique(exam_id, student_id)
);
create index active_exam_deadlines on public.exam_attempts(exam_id) where status = 'in progress';
create table public.results (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  marks numeric(6,2) not null,
  total_marks numeric(6,2) not null check (total_marks > 0),
  grade text not null,
  grade_point numeric(3,2) not null check (grade_point between 0 and 4),
  semester integer not null check (semester between 1 and 8),
  published_at timestamptz not null default now(),
  check (marks between 0 and total_marks),
  unique(exam_id, student_id)
);
create index students_results on public.results(student_id, semester);
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  message text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index student_notifications on public.notifications(student_id, created_at desc);

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;
create function private.require_admin() returns void language plpgsql set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
end;
$$;
create function private.student() returns public.profiles
language plpgsql stable set search_path = '' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid() and role = 'student';
  if not found then raise exception 'Student access required' using errcode = '42501'; end if;
  return p;
end;
$$;
create function private.fee_ok(p_student uuid) returns boolean language sql volatile set search_path = '' as $$
  select exists(select 1 from public.profiles p join public.challans f on f.student_id = p.id
    where p.id = p_student and not p.is_fee_defaulter and f.term = 'Spring 2027' and f.status = 'paid'
    for share of p, f)
$$;
create function private.open_window(p_semester integer) returns void language plpgsql set search_path = '' as $$
begin
  perform 1 from public.registration_windows where semester = p_semester and is_open
    and clock_timestamp() between start_time and end_time for share;
  if not found then raise exception 'Registration window closed'; end if;
end;
$$;
create function private.credits(p_student uuid) returns integer language sql stable set search_path = '' as $$
  select coalesce(sum(c.credit_hours),0)::integer from public.registrations r
    join public.courses c on c.id = r.course_id where r.student_id = p_student and r.status = 'registered'
$$;

create function public.pay_challan(p_challan_id uuid) returns public.challans
language plpgsql security definer set search_path = '' as $$
declare f public.challans;
begin
  perform private.student();
  select * into f from public.challans where id = p_challan_id and student_id = auth.uid() for update;
  if not found then raise exception 'Challan not found' using errcode = '42501'; end if;
  if f.status = 'paid' then raise exception 'This challan is already paid'; end if;
  if f.status = 'rejected' then raise exception 'This challan was rejected'; end if;
  update public.challans set status = 'paid', paid_at = clock_timestamp(),
    verification_code = upper(replace(gen_random_uuid()::text, '-', ''))
  where id = f.id returning * into f;
  return f;
end;
$$;
create function public.verify_challan(p_number text, p_code text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select case
    when status = 'generated' then 'UNPAID'
    when status = 'rejected' then 'REJECTED'
    when verification_code = upper(trim(p_code)) then 'GENUINE_PAID'
    else 'INVALID_CODE' end
  from public.challans where challan_number = upper(trim(p_number))), 'NOT_FOUND')
$$;
create function public.reject_challan(p_challan_id uuid, p_flag boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  perform private.require_admin();
  select student_id into target from public.challans where id = p_challan_id;
  if not found then raise exception 'Challan not found'; end if;
  if p_flag then update public.profiles set is_fee_defaulter = true where id = target; end if;
  update public.challans set status = 'rejected' where id = p_challan_id;
end;
$$;

create function public.register_for_course(p_course_id uuid) returns public.registrations
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; c public.courses; r public.registrations; next_status text;
begin
  p := private.student();
  -- The semester lock serializes concurrent credit checks across different courses.
  perform pg_advisory_xact_lock(41000, p.semester);
  perform private.open_window(p.semester);
  if p.slot_start is not null and clock_timestamp() not between p.slot_start and p.slot_end then
    raise exception 'Outside assigned registration slot';
  end if;
  if not private.fee_ok(p.id) then raise exception 'Fee challan unpaid or blocked'; end if;
  select * into c from public.courses where id = p_course_id and semester = p.semester and offered for update;
  if not found then raise exception 'Course is unavailable for your semester'; end if;
  if exists(select 1 from public.registrations where student_id = p.id and course_id = c.id and status <> 'dropped') then
    raise exception 'Already registered or waitlisted';
  end if;
  if private.credits(p.id) + c.credit_hours > 18 then raise exception 'Credit hour limit exceeded'; end if;
  next_status := case when c.enrolled_count < c.total_seats then 'registered' else 'waitlisted' end;
  if next_status = 'registered' then
    update public.courses set enrolled_count = enrolled_count + 1 where id = c.id;
  end if;
  insert into public.registrations(student_id, course_id, status)
    values (p.id, c.id, next_status)
    on conflict (student_id, course_id) do update set status = excluded.status, created_at = clock_timestamp()
    returning * into r;
  return r;
end;
$$;
create function public.drop_course_registration(p_registration_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.profiles; c public.courses; r public.registrations; candidate public.registrations; promoted boolean := false;
begin
  p := private.student();
  perform pg_advisory_xact_lock(41000, p.semester);
  perform private.open_window(p.semester);
  select * into r from public.registrations where id = p_registration_id and student_id = p.id and status <> 'dropped';
  if not found then raise exception 'Registration not found' using errcode = '42501'; end if;
  select * into c from public.courses where id = r.course_id for update;
  update public.registrations set status = 'dropped' where id = r.id;
  if r.status = 'waitlisted' then return; end if;
  for candidate in select * from public.registrations where course_id = c.id and status = 'waitlisted' order by created_at, id
  loop
    if private.fee_ok(candidate.student_id) and private.credits(candidate.student_id) + c.credit_hours <= 18 then
      update public.registrations set status = 'registered' where id = candidate.id;
      insert into public.notifications(student_id,message) values(candidate.student_id, 'You were promoted from the waitlist for ' || c.code);
      promoted := true;
      exit;
    end if;
  end loop;
  if not promoted then update public.courses set enrolled_count = enrolled_count - 1 where id = c.id; end if;
end;
$$;
create function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_admin();
  return jsonb_build_object(
    'students', (select count(*) from public.profiles where role = 'student'),
    'paid', (select count(*) from public.challans where status = 'paid' and term = 'Spring 2027'),
    'unpaid', (select count(*) from public.challans where status <> 'paid' and term = 'Spring 2027'),
    'registrationsToday', (select count(*) from public.registrations where status = 'registered'
      and (created_at at time zone 'Asia/Karachi')::date = (now() at time zone 'Asia/Karachi')::date),
    'nearlyFull', (select count(*) from public.courses where offered and total_seats > 0 and total_seats - enrolled_count <= 2)
  );
end;
$$;

alter table public.profiles enable row level security;
alter table public.courses enable row level security;
alter table public.registrations enable row level security;
alter table public.challans enable row level security;
alter table public.registration_windows enable row level security;
alter table public.exams enable row level security;
alter table public.exam_attempts enable row level security;
alter table public.results enable row level security;
alter table public.notifications enable row level security;

create policy profile_scope on public.profiles for select to authenticated using (id = (select auth.uid()) or (select public.is_admin()));
create policy course_scope on public.courses for select to authenticated using (
  (select public.is_admin()) or semester = (select semester from public.profiles where id = (select auth.uid()))
);
create policy admin_insert_courses on public.courses for insert to authenticated with check ((select public.is_admin()));
create policy admin_update_courses on public.courses for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy registration_scope on public.registrations for select to authenticated using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy challan_scope on public.challans for select to authenticated using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy windows_scope on public.registration_windows for select to authenticated using (
  (select public.is_admin()) or semester = (select semester from public.profiles where id = (select auth.uid()))
);
create policy admin_insert_window on public.registration_windows for insert to authenticated with check ((select public.is_admin()));
create policy admin_update_window on public.registration_windows for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy admin_exam_rows on public.exams for select to authenticated using ((select public.is_admin()));
create policy attempt_scope on public.exam_attempts for select to authenticated using ((select public.is_admin()));
create policy result_scope on public.results for select to authenticated using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy notification_scope on public.notifications for select to authenticated using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy notification_mark_read on public.notifications for update to authenticated using (student_id = (select auth.uid())) with check (student_id = (select auth.uid()));

revoke all on public.profiles, public.courses, public.registrations, public.challans, public.registration_windows,
  public.exams, public.exam_attempts, public.results, public.notifications from public, anon, authenticated;
grant select on public.profiles, public.courses, public.registrations, public.challans, public.registration_windows,
  public.exams, public.exam_attempts, public.results, public.notifications to authenticated;
grant insert (code,title,credit_hours,semester,department,total_seats,offered),
  update (title,credit_hours,department,total_seats,offered) on public.courses to authenticated;
grant insert (semester,start_time,end_time,is_open), update (start_time,end_time,is_open) on public.registration_windows to authenticated;
grant update (is_read) on public.notifications to authenticated;
grant all on public.profiles, public.courses, public.registrations, public.challans, public.registration_windows,
  public.exams, public.exam_attempts, public.results, public.notifications to service_role;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.is_admin(), public.pay_challan(uuid), public.verify_challan(text,text), public.reject_challan(uuid,boolean),
  public.register_for_course(uuid), public.drop_course_registration(uuid), public.admin_stats() from public, anon, authenticated;
grant execute on function public.is_admin(), public.pay_challan(uuid), public.reject_challan(uuid,boolean),
  public.register_for_course(uuid), public.drop_course_registration(uuid), public.admin_stats() to authenticated;
grant execute on function public.verify_challan(text,text) to anon, authenticated;
