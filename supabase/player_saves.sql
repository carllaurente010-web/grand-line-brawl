-- Grand Line Brawl cloud saves with per-account version history.
-- Safe to run repeatedly in the linked Supabase project.

create table if not exists public.player_saves (
  user_id uuid primary key references auth.users(id) on delete cascade,
  save_data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.player_saves
  add column if not exists save_version bigint not null default 1;

create table if not exists public.player_save_versions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  save_version bigint not null,
  save_data jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.player_saves enable row level security;
alter table public.player_save_versions enable row level security;

drop policy if exists "Players can read their own save" on public.player_saves;
create policy "Players can read their own save"
  on public.player_saves for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Players can create their own save" on public.player_saves;
create policy "Players can create their own save"
  on public.player_saves for insert to authenticated
  with check ((select auth.uid()) = user_id);
drop policy if exists "Players can update their own save" on public.player_saves;
create policy "Players can update their own save"
  on public.player_saves for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Players can read their own save history" on public.player_save_versions;
create policy "Players can read their own save history"
  on public.player_save_versions for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Players can archive their own save history" on public.player_save_versions;
create policy "Players can archive their own save history"
  on public.player_save_versions for insert to authenticated
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.player_saves to authenticated;
grant select, insert on public.player_save_versions to authenticated;
grant usage, select on sequence public.player_save_versions_id_seq to authenticated;

create index if not exists player_save_versions_user_created_idx
  on public.player_save_versions (user_id, created_at desc);

create or replace function public.archive_player_save_before_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.player_save_versions (user_id, save_version, save_data)
  values (old.user_id, old.save_version, old.save_data);
  new.save_version := old.save_version + 1;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.archive_player_save_before_update() from public, anon, authenticated;
drop trigger if exists archive_player_save_before_update on public.player_saves;
create trigger archive_player_save_before_update
before update on public.player_saves
for each row execute function public.archive_player_save_before_update();
