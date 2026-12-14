-- ReplayArena cloud sync. Run once: Supabase dashboard > SQL Editor > New query > paste > Run.
-- Every row belongs to one signed-in user, and row level security lets only that user read or change it.
-- The app's publishable key is public on purpose; these rules are what protect the data.

create table if not exists public.profiles (
  id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  display text check (char_length(display) between 1 and 24),
  picture text check (char_length(picture) <= 300000), -- a small data: URL
  updated_at timestamptz not null default now()
);

create table if not exists public.progress (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null check (key like 'nq-replay%' and char_length(key) <= 120),
  value text not null check (char_length(value) <= 4000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.profiles enable row level security;
alter table public.progress enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "own progress" on public.progress;
create policy "own progress" on public.progress for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.profiles, public.progress to authenticated;
revoke all on public.profiles, public.progress from anon;
