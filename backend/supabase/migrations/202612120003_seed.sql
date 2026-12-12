create function public.seed_recount_registrations() returns void
language plpgsql security definer set search_path = '' as $$
begin
  lock table public.registrations in share mode;
  update public.courses c set enrolled_count = (
    select count(*) from public.registrations r where r.course_id = c.id and r.status = 'registered'
  );
end;
$$;
revoke all on function public.seed_recount_registrations() from public, anon, authenticated;
grant execute on function public.seed_recount_registrations() to service_role;
