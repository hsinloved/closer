-- Catching up: what your partner did since you last looked at each card.
--
-- * seen: when you last opened each card. Kept in the database, not on the phone, so it survives re-adding the
--   home-screen app and works on any device. Only you can read or write your own rows.
-- * partner_activity(): when your partner answered, commented or added a note on each of your cards. Times only,
--   never any text, so it can't reveal a sealed answer (that your partner answered is already visible).

create table public.seen (
  round_id uuid not null references public.rounds (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (round_id, user_id)
);

alter table public.seen enable row level security;
create policy "my seen marks" on public.seen for select to authenticated using (user_id = auth.uid());
create policy "mark a card seen" on public.seen for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.rounds r where r.id = round_id and r.couple_id = public.my_couple()));
create policy "update my seen mark" on public.seen for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.seen from anon;
grant select, insert, update (seen_at) on public.seen to authenticated;

create function public.partner_activity() returns table (round_id uuid, kind text, at timestamptz)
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
  $$;
revoke execute on function public.partner_activity() from public, anon;
grant execute on function public.partner_activity() to authenticated;
