-- ReplayArena lobby codes. Run once: Supabase dashboard > SQL Editor > New query > paste > Run.
-- Lets a signed-in friend join with just the six-letter code: the host's app notes the code's invite link
-- here and the friend's app looks it up. Nobody can list the table; you have to know a code.

create table if not exists public.lobby_links (
  code text primary key check (code ~ '^[A-Z0-9]{6}$'),
  link text not null check (char_length(link) <= 300),
  owner uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.lobby_links enable row level security; -- no policies: only the two functions below get in
revoke all on public.lobby_links from anon, authenticated;

create or replace function public.publish_lobby(p_code text, p_link text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if p_link !~ '^https://[a-z0-9.-]+\.(trycloudflare\.com|pinggy-free\.link|lhr\.life)/\?lobby=[A-Z0-9]{6}&key=[0-9a-f]+$' then
    raise exception 'not an invite link';
  end if;
  -- one lobby per host, and nothing older than two hours is kept
  delete from public.lobby_links where owner = auth.uid() or created_at < now() - interval '2 hours';
  -- a code that someone else is using right now stays theirs
  insert into public.lobby_links (code, link, owner) values (p_code, p_link, auth.uid()) on conflict (code) do nothing;
end $$;

create or replace function public.find_lobby(p_code text) returns text
language sql stable security definer set search_path = '' as $$
  select link from public.lobby_links where code = p_code and created_at > now() - interval '2 hours' and auth.uid() is not null
$$;

revoke all on function public.publish_lobby(text, text), public.find_lobby(text) from public, anon;
grant execute on function public.publish_lobby(text, text), public.find_lobby(text) to authenticated;
