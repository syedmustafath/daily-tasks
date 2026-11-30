-- Run this in the Supabase SQL editor (Project -> SQL Editor). Safe to re-run.
--
-- BEFORE RUNNING: change the admin email on the line marked <<< EDIT ME below (one place only).
-- Then open the app and use "Create account" with that exact email: it becomes the admin.
-- Everyone else who creates an account waits as "pending" until an admin approves them
-- from the app's "Team" screen.
--
-- Also in Supabase: Authentication -> Providers -> Email. Leave "Confirm email" ON (recommended):
-- the admin role is only granted once the admin email address has been confirmed.

-- Legacy single-user table. Kept only so its data can be copied to the admin; locked down below.
create table if not exists public.today15 (
  id         text primary key,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.today15 enable row level security;
drop policy if exists "anon read"   on public.today15;
drop policy if exists "anon insert" on public.today15;
drop policy if exists "anon update" on public.today15;   -- no policies left: the anon key can no longer touch it

-- App settings (not readable by clients). The admin email lives here.
create table if not exists public.app_config (key text primary key, value text not null);
alter table public.app_config enable row level security;
insert into public.app_config (key, value) values ('admin_email', lower('crackandbreak@gmail.com'))   -- <<< EDIT ME: the admin's email address
  on conflict (key) do update set value = excluded.value;

-- One profile per signed-up user.
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  email      text not null,
  role       text not null default 'member' check (role in ('admin','member')),
  approved   boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- One planner document per user.
create table if not exists public.planner (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.planner enable row level security;

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and approved) $$;

create or replace function public.is_approved() returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.profiles where id = auth.uid() and approved) $$;

-- Create a pending profile on sign-up; promote the admin email once it is confirmed.
create or replace function public.handle_user() returns trigger
  language plpgsql security definer set search_path = public as $$
declare
  admin_email text := (select value from public.app_config where key = 'admin_email');
begin
  insert into public.profiles (id, email) values (new.id, new.email) on conflict (id) do nothing;
  if new.email_confirmed_at is not null and lower(new.email) = admin_email then
    update public.profiles set role = 'admin', approved = true where id = new.id;
    -- carry over the old single-user data to the admin, once
    insert into public.planner (user_id, data)
      select new.id, data from public.today15 where id = 'main' on conflict do nothing;
  end if;
  return new;
end $$;

-- Accounts created before this script ran: give them profiles, and promote the admin if already confirmed.
insert into public.profiles (id, email) select id, email from auth.users on conflict (id) do nothing;
update public.profiles p set role = 'admin', approved = true
  from auth.users u, public.app_config c
  where u.id = p.id and u.email_confirmed_at is not null and c.key = 'admin_email' and lower(u.email) = c.value;
insert into public.planner (user_id, data)
  select p.id, t.data from public.profiles p, public.today15 t where p.role = 'admin' and t.id = 'main' on conflict do nothing;

drop trigger if exists on_auth_user on auth.users;
create trigger on_auth_user after insert or update of email_confirmed_at on auth.users
  for each row execute function public.handle_user();

-- profiles: everyone reads their own row, admins read and edit all. Clients cannot insert or delete.
drop policy if exists "profiles read"   on public.profiles;
drop policy if exists "profiles update" on public.profiles;
create policy "profiles read"   on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
create policy "profiles update" on public.profiles for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- planner: each approved user reads and writes only their own document.
drop policy if exists "planner read"   on public.planner;
drop policy if exists "planner insert" on public.planner;
drop policy if exists "planner update" on public.planner;
create policy "planner read"   on public.planner for select to authenticated using (user_id = auth.uid() and public.is_approved());
create policy "planner insert" on public.planner for insert to authenticated with check (user_id = auth.uid() and public.is_approved());
create policy "planner update" on public.planner for update to authenticated using (user_id = auth.uid() and public.is_approved()) with check (user_id = auth.uid() and public.is_approved());

-- ---------- Assigned tasks ----------
create table if not exists public.assignments (
  id           uuid primary key default gen_random_uuid(),
  title        text not null check (char_length(title) between 1 and 200),
  notes        text not null default '' check (char_length(notes) <= 2000),
  assigned_by  uuid not null references auth.users(id) on delete cascade,
  assigned_to  uuid not null references auth.users(id) on delete cascade,
  due          date,
  status       text not null default 'open' check (status in ('open','done')),
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists assignments_to_idx on public.assignments (assigned_to);
create index if not exists assignments_by_idx on public.assignments (assigned_by);
alter table public.assignments enable row level security;

create or replace function public.user_approved(uid uuid) returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.profiles where id = uid and approved) $$;

-- Tasks can only be assigned to approved non-admin members.
create or replace function public.user_assignable(uid uuid) returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.profiles where id = uid and approved and role <> 'admin') $$;

-- Approved teammates can see each other (needed to pick who to assign to).
drop policy if exists "profiles team read" on public.profiles;
create policy "profiles team read" on public.profiles for select to authenticated using (public.is_approved() and approved);

-- You see tasks you assigned or received; admins see everything (for the completion report).
drop policy if exists "assign read"   on public.assignments;
drop policy if exists "assign insert" on public.assignments;
drop policy if exists "assign update" on public.assignments;
drop policy if exists "assign delete" on public.assignments;
create policy "assign read"   on public.assignments for select to authenticated
  using (public.is_approved() and (assigned_by = auth.uid() or assigned_to = auth.uid() or public.is_admin()));
create policy "assign insert" on public.assignments for insert to authenticated
  with check (public.is_approved() and assigned_by = auth.uid() and public.user_assignable(assigned_to));
create policy "assign update" on public.assignments for update to authenticated
  using (public.is_approved() and (assigned_by = auth.uid() or assigned_to = auth.uid() or public.is_admin()))
  with check (public.is_approved() and (assigned_by = auth.uid() or assigned_to = auth.uid() or public.is_admin()));
create policy "assign delete" on public.assignments for delete to authenticated
  using (public.is_approved() and (assigned_by = auth.uid() or public.is_admin()));

-- The assignee may only mark a task done / not done. Completion time is set here, so it can't be forged.
create or replace function public.assignment_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and auth.uid() <> old.assigned_by and not public.is_admin() then
    new.title := old.title; new.notes := old.notes; new.due := old.due;
  end if;
  new.assigned_by := old.assigned_by; new.assigned_to := old.assigned_to; new.created_at := old.created_at;
  if new.status = 'done' and old.status <> 'done' then new.completed_at := now();
  elsif new.status = 'open' then new.completed_at := null;
  else new.completed_at := old.completed_at; end if;
  return new;
end $$;
drop trigger if exists assignment_guard on public.assignments;
create trigger assignment_guard before update on public.assignments for each row execute function public.assignment_guard();

-- ---------- WhatsApp numbers ----------
-- Teammates see each other's number (needed to message them). Digits only, with country code.
alter table public.profiles add column if not exists phone text;
alter table public.profiles drop constraint if exists profiles_phone_check;
alter table public.profiles add constraint profiles_phone_check check (phone is null or phone ~ '^[1-9][0-9]{7,14}$');

-- People set their own number through this function, so they can't touch their role or approval.
create or replace function public.set_my_phone(p text) returns void
  language sql security definer set search_path = public as
  $$ update public.profiles set phone = nullif(p, '') where id = auth.uid() $$;
revoke all on function public.set_my_phone(text) from public;
grant execute on function public.set_my_phone(text) to authenticated;

-- ---------- Permanent task record (append-only) ----------
-- Every task created, completed, reopened, renamed, re-prioritised, tagged, scheduled, carried over or deleted is logged here.
-- Nobody can edit or delete rows (not even admins through the app), so the history is perpetual. Admins export it from the app.
create table if not exists public.task_events (
  id          bigint generated always as identity primary key,
  eid         text not null unique,                 -- client-generated id so retries never double-record
  at          timestamptz not null default now(),   -- when it happened
  recorded_at timestamptz not null default now(),   -- when the server received it
  user_id     uuid,                                 -- who did it (no foreign key, so history survives account removal)
  user_email  text,
  kind        text not null check (kind in ('personal','assigned','day')),
  task_id     text not null,
  event       text not null,
  snap        jsonb not null default '{}'::jsonb    -- the task's fields at that moment
);
create index if not exists task_events_task_idx on public.task_events (kind, task_id, at);
create index if not exists task_events_at_idx   on public.task_events (at);
alter table public.task_events enable row level security;

create or replace function public.task_events_guard() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.at is null or new.at > now() + interval '1 day' then new.at := now(); end if;
    new.recorded_at := now();
    if new.user_id is not null then new.user_email := (select email from public.profiles where id = new.user_id); end if;
    return new;
  end if;
  raise exception 'task_events is append-only';
end $$;
drop trigger if exists task_events_ins on public.task_events;
create trigger task_events_ins before insert on public.task_events for each row execute function public.task_events_guard();
drop trigger if exists task_events_nomod on public.task_events;
create trigger task_events_nomod before update or delete on public.task_events for each row execute function public.task_events_guard();
drop trigger if exists task_events_notrunc on public.task_events;
create trigger task_events_notrunc before truncate on public.task_events for each statement execute function public.task_events_guard();

drop policy if exists "events insert" on public.task_events;
drop policy if exists "events read"   on public.task_events;
create policy "events insert" on public.task_events for insert to authenticated
  with check (public.is_approved() and user_id = auth.uid() and kind in ('personal','day'));
create policy "events read"   on public.task_events for select to authenticated using (public.is_admin());

-- Assigned tasks are logged by the database itself, so even a deleted assignment stays on record.
create or replace function public.assignments_log() returns trigger
  language plpgsql security definer set search_path = public as $$
declare r public.assignments; evs text[] := '{}'; e text;
begin
  if tg_op = 'DELETE' then r := old; evs := array['deleted'];
  elsif tg_op = 'INSERT' then r := new; evs := array['created'];
  else
    r := new;
    if old.status <> new.status then evs := evs || (case when new.status = 'done' then 'completed' else 'reopened' end); end if;
    if old.title <> new.title then evs := evs || 'renamed'; end if;
    if old.due is distinct from new.due then evs := evs || 'due_changed'; end if;
    if old.notes <> new.notes then evs := evs || 'notes_changed'; end if;
  end if;
  foreach e in array evs loop
    insert into public.task_events (eid, at, user_id, kind, task_id, event, snap)
    values (gen_random_uuid()::text, now(), auth.uid(), 'assigned', r.id::text, e, jsonb_build_object(
      'text', r.title, 'notes', r.notes, 'due', r.due, 'done', r.status = 'done',
      'assigned_by', r.assigned_by, 'assigned_to', r.assigned_to,
      'assigned_by_email', (select email from public.profiles where id = r.assigned_by),
      'assigned_to_email', (select email from public.profiles where id = r.assigned_to)));
  end loop;
  return null;
end $$;
drop trigger if exists assignments_log on public.assignments;
create trigger assignments_log after insert or update or delete on public.assignments for each row execute function public.assignments_log();

-- Record assignments that already existed (safe to re-run).
insert into public.task_events (eid, at, kind, task_id, event, snap)
select 'a-'||id||'-created', created_at, 'assigned', id::text, 'created', jsonb_build_object('text', title, 'notes', notes, 'due', due, 'done', false, 'imported', true,
  'assigned_by', assigned_by, 'assigned_to', assigned_to,
  'assigned_by_email', (select email from public.profiles where id = assigned_by), 'assigned_to_email', (select email from public.profiles where id = assigned_to))
from public.assignments on conflict (eid) do nothing;
insert into public.task_events (eid, at, kind, task_id, event, snap)
select 'a-'||id||'-completed', completed_at, 'assigned', id::text, 'completed', jsonb_build_object('text', title, 'notes', notes, 'due', due, 'done', true, 'imported', true,
  'assigned_by', assigned_by, 'assigned_to', assigned_to,
  'assigned_by_email', (select email from public.profiles where id = assigned_by), 'assigned_to_email', (select email from public.profiles where id = assigned_to))
from public.assignments where status = 'done' and completed_at is not null on conflict (eid) do nothing;

-- Admin export: one row per task with its metrics. Filtered by the date the task was created.
create or replace function public.export_task_summary(p_from timestamptz default null, p_to timestamptz default null)
returns table (kind text, task_id text, owner_email text, assigned_by_email text, task text, brand text, priority int, status text,
  created_at timestamptz, completed_at timestamptz, hours_to_complete numeric, deleted_at timestamptz, due date,
  carried_count bigint, reopened_count bigint, edit_count bigint, scheduled boolean, duration_min int, repeating boolean, last_event_at timestamptz)
language sql stable security definer set search_path = public as $$
  with ev as (select * from public.task_events where kind in ('personal','assigned') and public.is_admin()),
  lastev as (select distinct on (kind, task_id) kind, task_id, event, at, snap, user_email from ev order by kind, task_id, at desc, id desc),
  agg as (select kind, task_id,
      min(at) filter (where event = 'created') as c_at, min(at) as first_at,
      max(at) filter (where event = 'completed') as comp_at,
      count(*) filter (where event = 'carried') as carried,
      count(*) filter (where event = 'reopened') as reopened,
      count(*) filter (where event in ('renamed','priority_changed','brand_changed','due_changed','notes_changed','duration_changed')) as edits
    from ev group by kind, task_id)
  select l.kind, l.task_id,
    case when l.kind = 'assigned' then l.snap->>'assigned_to_email' else l.user_email end,
    l.snap->>'assigned_by_email',
    l.snap->>'text', l.snap->>'b', (l.snap->>'p')::int,
    case when l.event = 'deleted' then 'deleted' when coalesce((l.snap->>'done')::boolean, false) then 'done' else 'open' end,
    coalesce(a.c_at, a.first_at),
    case when coalesce((l.snap->>'done')::boolean, false) then a.comp_at end,
    case when coalesce((l.snap->>'done')::boolean, false) and a.comp_at is not null
         then round((extract(epoch from (a.comp_at - coalesce(a.c_at, a.first_at))) / 3600)::numeric, 2) end,
    case when l.event = 'deleted' then l.at end,
    (l.snap->>'due')::date,
    a.carried, a.reopened, a.edits,
    (l.snap->>'start') is not null, (l.snap->>'dur')::int, coalesce((l.snap->>'rep')::boolean, false), l.at
  from lastev l join agg a using (kind, task_id)
  where (p_from is null or coalesce(a.c_at, a.first_at) >= p_from) and (p_to is null or coalesce(a.c_at, a.first_at) < p_to)
  order by coalesce(a.c_at, a.first_at), l.task_id
$$;
revoke all on function public.export_task_summary(timestamptz, timestamptz) from public;
grant execute on function public.export_task_summary(timestamptz, timestamptz) to authenticated;

