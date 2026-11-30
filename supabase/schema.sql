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

