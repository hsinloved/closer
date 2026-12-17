-- Who has sealed a letter this year, without what it says: so "Michael has sealed a letter for you" can show
-- before the letters open. Only for your own couple.
create function public.letters_sealed(p_season smallint) returns table (author_id uuid)
  language sql stable security definer set search_path = ''
  as $$ select l.author_id from public.letters l where l.couple_id = public.my_couple() and l.season = p_season $$;
revoke execute on function public.letters_sealed(smallint) from public, anon;
grant execute on function public.letters_sealed(smallint) to authenticated;
