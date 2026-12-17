-- The end of the year: seasonal cards, a letter sealed until you're together again, and "we talked about it".
--
-- * 'season' cards: a small deck of their own (the Christmas week, the question to carry into the new year), dealt
--   by the app on their days. deal_card accepts them and never swaps them for a pool question.
-- * letters: one per person per year, written during the Christmas week. Only the writer can read it until
--   28 December at 18:00 in the couple's time zone; from then on both can, and it can no longer be changed.
-- * talked: a card the two of you discussed in person, with an optional one-line note. It counts as done.

alter table public.rounds drop constraint rounds_lv_check;
alter table public.rounds add constraint rounds_lv_check check (lv in ('know', 'play', 'world', 'deep', 'ahead', 'wild', 'season', 'own'));

create or replace function public.deal_card(p_couple uuid, p_lv text, p_idx smallint, p_day date default null) returns public.rounds
  language plpgsql security definer set search_path = ''
  as $$
declare
  last public.rounds;
  q public.pool_questions;
  fresh public.rounds;
  me uuid := auth.uid();
begin
  if me is not null and p_couple is distinct from public.my_couple() then raise exception 'Not your cards'; end if;
  if me is null and coalesce(auth.role(), '') <> 'service_role' then raise exception 'Sign in first'; end if;
  if p_lv not in ('know', 'play', 'world', 'deep', 'ahead', 'wild', 'season') or p_idx < 0 then raise exception 'Not a card from the deck'; end if;
  perform 1 from public.couples where id = p_couple for update; -- one deal at a time per couple

  select * into last from public.rounds
   where couple_id = p_couple and skipped_at is null and returned_at is null order by created_at desc limit 1;

  -- The card being covered up: a question from your pool that nobody has answered or started goes back to the pool.
  if last.id is not null and last.lv = 'own' and last.written_by is not null and cardinality(last.answered_by) = 0
     and not exists (select 1 from public.writing w where w.round_id = last.id and w.at > now() - public.writing_window())
     and exists (select 1 from public.pool_questions p where p.dealt_round = last.id) then
    update public.pool_questions set dealt_at = null, dealt_round = null where dealt_round = last.id;
    update public.rounds set returned_at = now() where id = last.id;
    delete from public.writing where round_id = last.id;
    select * into last from public.rounds
     where couple_id = p_couple and skipped_at is null and returned_at is null order by created_at desc limit 1;
  end if;

  -- Seasonal cards (the Christmas week, the end-of-year question) are never swapped for a pool question.
  if p_lv <> 'season' and (last.id is null or last.written_by is null) and random() < 0.5 then
    -- Turn-taking: the author with fewer dealt questions goes first; a coin decides a tie.
    select p.* into q from public.pool_questions p
     where p.couple_id = p_couple and p.dealt_at is null
     order by (select count(*) from public.pool_questions d where d.couple_id = p_couple and d.author_id = p.author_id and d.dealt_at is not null),
              random()
     limit 1 for update;
  end if;

  if q.id is not null then
    insert into public.rounds (couple_id, lv, idx, question, written_by, day, drawn_by)
      values (p_couple, 'own', (select count(*) from public.rounds where couple_id = p_couple and lv = 'own') % 30000, q.question, q.author_id, p_day, me)
      returning * into fresh;
    update public.pool_questions set dealt_at = now(), dealt_round = fresh.id where id = q.id;
  else
    insert into public.rounds (couple_id, lv, idx, day, drawn_by)
      values (p_couple, p_lv, p_idx, p_day, me) returning * into fresh;
  end if;
  return fresh;
end $$;

-- ---------------------------------------------------------------- letters
create table public.letters (
  couple_id uuid not null references public.couples (id) on delete cascade,
  author_id uuid not null references auth.users (id) on delete cascade,
  season smallint not null check (season between 2024 and 2200),
  body text not null check (char_length(body) between 1 and 6000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (author_id, season)
);

create trigger letters_touch before update on public.letters
  for each row execute function public.touch_updated_at();

-- When a year's letters open: 28 December at 18:00 where the couple lives.
create function public.letters_open_at(p_couple uuid, p_season smallint) returns timestamptz
  language sql stable security definer set search_path = ''
  as $$ select make_timestamptz(p_season, 12, 28, 18, 0, 0, coalesce((select time_zone from public.couples where id = p_couple), 'Europe/Berlin')) $$;
revoke execute on function public.letters_open_at(uuid, smallint) from public, anon;
grant execute on function public.letters_open_at(uuid, smallint) to authenticated;

alter table public.letters enable row level security;
create policy "read my letter, and yours once they open" on public.letters for select to authenticated
  using (author_id = auth.uid() or (couple_id = public.my_couple() and now() >= public.letters_open_at(couple_id, season)));
create policy "write my letter before they open" on public.letters for insert to authenticated
  with check (author_id = auth.uid() and couple_id = public.my_couple() and now() < public.letters_open_at(couple_id, season));
create policy "change my letter before they open" on public.letters for update to authenticated
  using (author_id = auth.uid() and now() < public.letters_open_at(couple_id, season))
  with check (author_id = auth.uid() and now() < public.letters_open_at(couple_id, season));
create policy "take back my letter before they open" on public.letters for delete to authenticated
  using (author_id = auth.uid() and now() < public.letters_open_at(couple_id, season));

revoke all on public.letters from anon;
grant select, insert, update (body), delete on public.letters to authenticated;

-- ---------------------------------------------------------------- talked about it
create table public.talked (
  round_id uuid primary key references public.rounds (id) on delete cascade,
  marked_by uuid not null references auth.users (id) on delete cascade,
  note text check (note is null or char_length(note) between 1 and 140),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger talked_touch before update on public.talked
  for each row execute function public.touch_updated_at();

alter table public.talked enable row level security;
create policy "see what we talked about" on public.talked for select to authenticated
  using (exists (select 1 from public.rounds r where r.id = round_id and r.couple_id = public.my_couple()));
create policy "mark a card talked about" on public.talked for insert to authenticated
  with check (marked_by = auth.uid() and exists (select 1 from public.rounds r where r.id = round_id and r.couple_id = public.my_couple()));
create policy "change the note" on public.talked for update to authenticated
  using (exists (select 1 from public.rounds r where r.id = round_id and r.couple_id = public.my_couple()))
  with check (exists (select 1 from public.rounds r where r.id = round_id and r.couple_id = public.my_couple()));
create policy "unmark a card" on public.talked for delete to authenticated
  using (exists (select 1 from public.rounds r where r.id = round_id and r.couple_id = public.my_couple()));

revoke all on public.talked from anon;
grant select, insert, update (note), delete on public.talked to authenticated;

-- Your partner marking a card as talked about counts as news, like an answer or a comment.
create or replace function public.partner_activity() returns table (round_id uuid, kind text, at timestamptz)
  language sql stable security definer set search_path = ''
  as $$
    with mine as (select public.my_couple() as cid),
         cards as (select r.id from public.rounds r, mine
                    where r.couple_id = mine.cid and r.skipped_at is null and r.returned_at is null)
    select a.round_id, 'answered', a.created_at from public.answers a
      where a.round_id in (select id from cards) and a.user_id <> auth.uid()
    union all
    select c.round_id, 'comment', greatest(c.created_at, c.updated_at) from public.comments c
      where c.round_id in (select id from cards) and c.author_id <> auth.uid()
    union all
    select n.round_id, 'note', greatest(n.created_at, n.updated_at) from public.notes n
      where n.round_id in (select id from cards) and n.author_id <> auth.uid()
    union all
    select t.round_id, 'talked', t.created_at from public.talked t
      where t.round_id in (select id from cards) and t.marked_by <> auth.uid()
  $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.talked;
  end if;
end $$;
