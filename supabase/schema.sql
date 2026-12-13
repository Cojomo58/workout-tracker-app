-- public.user_data: one row per auth user.
--
-- Diff before you apply
-- ---------------------
-- This file is the schema the app expects. The live project already has
-- public.user_data. Compare the live catalog with this file before you run
-- it. The guards below skip creating a policy or an updated_at trigger when
-- one already covers that job. They will not drop a policy that is wider
-- than auth.uid() = id. CREATE TABLE IF NOT EXISTS will not change columns,
-- defaults, nullability, or foreign keys on a table that already exists.
--
-- In the Supabase SQL editor, run these read-only queries and compare the
-- result with the CREATE TABLE, policies, and trigger in this file:
--
--   select column_name, data_type, udt_name, is_nullable, column_default
--   from information_schema.columns
--   where table_schema = 'public' and table_name = 'user_data'
--   order by ordinal_position;
--
--   select c.conname, pg_get_constraintdef(c.oid) as def
--   from pg_constraint c
--   where c.conrelid = 'public.user_data'::regclass
--   order by c.conname;
--
--   select polname, polcmd::text as command,
--          pg_get_expr(polqual, polrelid) as using_expr,
--          pg_get_expr(polwithcheck, polrelid) as check_expr
--   from pg_policy
--   where polrelid = 'public.user_data'::regclass
--   order by polname;
--
--   select tgname, pg_get_triggerdef(oid) as def
--   from pg_trigger
--   where tgrelid = 'public.user_data'::regclass
--     and not tgisinternal
--   order by tgname;
--
--   select grantee, privilege_type
--   from information_schema.role_table_grants
--   where table_schema = 'public' and table_name = 'user_data'
--   order by grantee, privilege_type;
--
-- What a match looks like, observed 2026-12-13 through the anon key by
-- inserting one throwaway row and reading it back:
--   id uuid primary key (constraint name user_data_pkey)
--   workout_logs jsonb null default '{}'::jsonb
--   weekly_metrics jsonb null default '{}'::jsonb
--     Legacy body-weight column. The app no longer reads or writes it.
--   blocks jsonb null default '[]'::jsonb
--   personal_records jsonb null default '{}'::jsonb
--   updated_at timestamptz null default now()
--     Omitting it on insert stores now(). Sending null on insert stores null.
--     Any update stores now(), including an update that sends null or a
--     past timestamp. That is a BEFORE UPDATE trigger already on the live table.
--   current_block integer null default 1
--   block_metadata jsonb null default '{}'::jsonb
--   training_maxes jsonb not null default '{}'::jsonb
--
-- id is the auth user's id. This file declares
-- references auth.users (id) on delete cascade.
-- The anon key cannot read pg_constraint. A write with any other id fails
-- row level security before a foreign key error can surface, so that foreign
-- key was not confirmed live. Confirm the constraint query. CREATE TABLE IF
-- NOT EXISTS will not add the foreign key to the existing table. If the
-- query shows no foreign key, or a different ON DELETE action, add that
-- change yourself after you decide you want it.
--
-- Policies observed live: signed-in user A reading user B's id returns 0
-- rows. User A upserting user B's id fails with SQLSTATE 42501. Requests
-- that carry only the anon key, with no user session, also see 0 rows. If
-- the policy query already shows SELECT, INSERT, UPDATE, and DELETE coverage
-- (separate policies, or one FOR ALL policy) whose check is auth.uid() = id,
-- leave those policies in place. Postgres ORs permissive policies, so a
-- second policy does not replace a wider one. If a policy's check is wider
-- than auth.uid() = id, drop or replace it yourself. This file will not.
--
-- Trigger: if the trigger query shows a definition that mentions updated_at,
-- leave it. This file creates user_data_set_updated_at only when no trigger
-- definition mentions updated_at.
--
-- Grants: this file grants select, insert, update, and delete to
-- authenticated. Grants the anon role already has stay in place. This file
-- does not add anon grants and does not revoke them. Row level security is
-- what keeps those anon requests at 0 rows.
--
-- If the catalog matches the notes above, running this file adds nothing.
-- Confirm that with the queries before you run it.
--
-- After any change, run: node scripts/verify-rls.mjs
-- The script uses only the anon key. It signs up two users, checks the
-- cross-user read and upsert, and deletes the probe rows. Delete the auth
-- users afterward (email prefix rls-verify-). Self-delete returns 405.

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table if not exists public.user_data (
  id uuid primary key references auth.users (id) on delete cascade,
  workout_logs jsonb default '{}'::jsonb,
  -- Legacy body-weight stats. The app no longer reads or writes this column.
  weekly_metrics jsonb default '{}'::jsonb,
  blocks jsonb default '[]'::jsonb,
  personal_records jsonb default '{}'::jsonb,
  updated_at timestamptz default now(),
  current_block integer default 1,
  block_metadata jsonb default '{}'::jsonb,
  training_maxes jsonb not null default '{}'::jsonb
);

-- No-ops when the column is already present. Does not change the type,
-- default, or nullability of an existing column.
alter table public.user_data add column if not exists workout_logs jsonb default '{}'::jsonb;
alter table public.user_data add column if not exists weekly_metrics jsonb default '{}'::jsonb;
alter table public.user_data add column if not exists blocks jsonb default '[]'::jsonb;
alter table public.user_data add column if not exists personal_records jsonb default '{}'::jsonb;
alter table public.user_data add column if not exists updated_at timestamptz default now();
alter table public.user_data add column if not exists current_block integer default 1;
alter table public.user_data add column if not exists block_metadata jsonb default '{}'::jsonb;
alter table public.user_data add column if not exists training_maxes jsonb not null default '{}'::jsonb;

alter table public.user_data enable row level security;

grant select, insert, update, delete on public.user_data to authenticated;

-- ---------------------------------------------------------------------------
-- Policies. One permissive policy per command, skipped when that command is
-- already covered (including by a FOR ALL policy).
-- ---------------------------------------------------------------------------

do $do$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.user_data'::regclass
      and polcmd::text in ('r', '*')
  ) then
    create policy user_data_select_own
      on public.user_data
      for select
      to authenticated
      using (auth.uid() = id);
  end if;
end
$do$;

do $do$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.user_data'::regclass
      and polcmd::text in ('a', '*')
  ) then
    create policy user_data_insert_own
      on public.user_data
      for insert
      to authenticated
      with check (auth.uid() = id);
  end if;
end
$do$;

do $do$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.user_data'::regclass
      and polcmd::text in ('w', '*')
  ) then
    create policy user_data_update_own
      on public.user_data
      for update
      to authenticated
      using (auth.uid() = id)
      with check (auth.uid() = id);
  end if;
end
$do$;

do $do$
begin
  if not exists (
    select 1 from pg_policy
    where polrelid = 'public.user_data'::regclass
      and polcmd::text in ('d', '*')
  ) then
    create policy user_data_delete_own
      on public.user_data
      for delete
      to authenticated
      using (auth.uid() = id);
  end if;
end
$do$;

-- ---------------------------------------------------------------------------
-- updated_at. Insert uses the column default. Update always stores now().
-- Skipped when a trigger on this table already mentions updated_at.
-- ---------------------------------------------------------------------------

do $do$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgrelid = 'public.user_data'::regclass
      and not tgisinternal
      and pg_get_triggerdef(oid) ilike '%updated_at%'
  ) then
    create or replace function public.set_user_data_updated_at()
    returns trigger
    language plpgsql
    security invoker
    set search_path = public
    as $fn$
    begin
      new.updated_at = now();
      return new;
    end;
    $fn$;

    revoke all on function public.set_user_data_updated_at() from public;
    revoke all on function public.set_user_data_updated_at() from anon;
    grant execute on function public.set_user_data_updated_at() to authenticated;

    create trigger user_data_set_updated_at
      before update on public.user_data
      for each row
      execute function public.set_user_data_updated_at();
  end if;
end
$do$;
