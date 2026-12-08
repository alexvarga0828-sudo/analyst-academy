-- Analyst Academy multiplayer schema (Supabase / PostgreSQL).
-- Run this once in the Supabase SQL editor, then load the answer key with
-- `python backend/export_supabase_seed.py` (see README, "Multiplayer setup").
--
-- Design: the browser never writes tables directly. Row-level security is on
-- for every table with NO policies for the anon role, so the only way in is
-- the SECURITY DEFINER functions below. They validate the name, rate-limit,
-- and RECOMPUTE every score from the stored answer key, so a client cannot
-- claim a score it did not earn. No passwords or emails are stored: a player
-- is a display name plus a random client id kept in their browser.

create extension if not exists pgcrypto;

-- Answer key: one row per Play card (correct call under the game's +/-5 point rule).
create table if not exists card_outcomes (
  card_id      int primary key,
  correct_call text not null check (correct_call in ('buy','hold','sell'))
);

create table if not exists banned_words (word text primary key);

-- A finished round (solo, daily, room or class).
create table if not exists scores (
  id           bigserial primary key,
  client_id    uuid not null,
  display_name text not null,
  mode         text not null check (mode in ('solo','daily','room','class')),
  code         text,            -- room / class code, or the daily date (YYYY-MM-DD)
  cards        int  not null,
  right_calls  int  not null,
  calls        jsonb not null,  -- [{id, call}] as submitted
  created_at   timestamptz not null default now()
);
create index if not exists scores_mode_code on scores (mode, code);
create index if not exists scores_client on scores (client_id, created_at);

-- Rooms (head-to-head) and class decks: a code and a fixed card order.
create table if not exists decks (
  code        text primary key,
  kind        text not null check (kind in ('room','class')),
  card_ids    int[] not null,
  created_by  text not null,
  created_at  timestamptz not null default now()
);

-- Daily-card crowd votes (one vote per client per card per day).
create table if not exists daily_votes (
  day        date not null,
  card_id    int  not null,
  client_id  uuid not null,
  call       text not null check (call in ('buy','hold','sell')),
  created_at timestamptz not null default now(),
  primary key (day, card_id, client_id)
);

alter table card_outcomes enable row level security;
alter table banned_words  enable row level security;
alter table scores        enable row level security;
alter table decks         enable row level security;
alter table daily_votes   enable row level security;
-- (no policies: anon can't read or write any table directly)

-- ---------------------------------------------------------------- helpers
create or replace function aa_clean_name(p_name text) returns text
language plpgsql stable security definer set search_path = public as $$
declare n text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
        squashed text;
begin
  if char_length(n) < 2 or char_length(n) > 20 then
    raise exception 'Name must be 2-20 characters';
  end if;
  if n !~ '^[A-Za-z0-9 _.\-]+$' then
    raise exception 'Name may use letters, numbers, spaces, _ . - only';
  end if;
  squashed := translate(lower(n), '013457', 'oieast');   -- fold look-alike digits first
  squashed := regexp_replace(squashed, '[^a-z]', '', 'g');
  if exists (select 1 from banned_words w where position(w.word in squashed) > 0) then
    raise exception 'Please choose a different name';
  end if;
  return n;
end $$;

create or replace function aa_rate_limit(p_client uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if (select count(*) from scores where client_id = p_client and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many rounds submitted in the last hour; try again later';
  end if;
  if exists (select 1 from scores where client_id = p_client and created_at > now() - interval '20 seconds') then
    raise exception 'Please wait a few seconds between submissions';
  end if;
end $$;

-- Deterministic daily deck: the same 10 cards for everyone on a given date.
-- The browser computes the same list (md5 of "<date>:<card id>", ascending).
create or replace function aa_daily_ids(p_day date) returns int[]
language sql stable security definer set search_path = public as $$
  select array_agg(card_id order by k) from (
    select card_id, md5(p_day::text || ':' || card_id::text) as k
    from card_outcomes order by k limit 10) t;
$$;

-- ------------------------------------------------------------- public API
-- Submit a finished round. Score is recomputed here from card_outcomes.
create or replace function submit_score(p_client uuid, p_name text, p_mode text, p_code text, p_calls jsonb)
returns json language plpgsql volatile security definer set search_path = public as $$
declare n text; ids int[]; expected int[]; right_calls int; cnt int; sid bigint;
begin
  n := aa_clean_name(p_name);
  perform aa_rate_limit(p_client);
  if p_mode not in ('solo','daily','room','class') then raise exception 'Unknown mode'; end if;
  select array_agg((c->>'id')::int order by ord) into ids
    from jsonb_array_elements(p_calls) with ordinality as e(c, ord);
  cnt := coalesce(array_length(ids, 1), 0);
  if cnt < 1 or cnt > 20 then raise exception 'A round has 1-20 cards'; end if;
  if (select count(distinct x) from unnest(ids) x) <> cnt then raise exception 'Duplicate cards'; end if;
  if exists (select 1 from jsonb_array_elements(p_calls) c where c->>'call' not in ('buy','hold','sell')) then
    raise exception 'Bad call';
  end if;
  if p_mode = 'daily' then
    if p_code::date not between current_date - 1 and current_date + 1 then raise exception 'Not today''s daily'; end if;
    expected := aa_daily_ids(p_code::date);
  elsif p_mode in ('room','class') then
    select card_ids into expected from decks where code = upper(p_code) and kind = p_mode;
    if expected is null then raise exception 'Unknown code'; end if;
  end if;
  if expected is not null and ids <> expected then raise exception 'Cards do not match this deck'; end if;
  if p_mode in ('daily','room','class') and exists (
      select 1 from scores where client_id = p_client and mode = p_mode and code = upper(p_code)) then
    raise exception 'You already played this one';
  end if;
  select count(*) into right_calls
    from jsonb_array_elements(p_calls) c join card_outcomes o on o.card_id = (c->>'id')::int
   where o.correct_call = c->>'call';
  if (select count(*) from card_outcomes where card_id = any(ids)) <> cnt then raise exception 'Unknown card'; end if;
  insert into scores (client_id, display_name, mode, code, cards, right_calls, calls)
  values (p_client, n, p_mode, upper(p_code), cnt, right_calls, p_calls) returning id into sid;
  return json_build_object('id', sid, 'right', right_calls, 'cards', cnt, 'name', n);
end $$;

-- Leaderboard: top 20 players (name, accuracy, cards, date) + the caller's rank.
-- scope 'global' ranks each client's totals over all rounds (min 10 cards);
-- 'class' / 'room' / 'daily' rank rounds for that code.
create or replace function get_leaderboard(p_scope text, p_code text, p_client uuid)
returns json language sql stable security definer set search_path = public as $$
  with base as (
    select client_id, max(display_name) as name, sum(right_calls) as r, sum(cards) as c, max(created_at) as d
      from scores
     where (p_scope = 'global')
        or (p_scope in ('class','room','daily') and mode = p_scope and code = upper(p_code))
     group by client_id
  ), ranked as (
    select *, r::float / c as acc, rank() over (order by r::float / c desc, c desc) as rk
      from base where p_scope <> 'global' or c >= 10
  )
  select json_build_object(
    'rows', coalesce((select json_agg(json_build_object('name', name, 'accuracy', acc, 'cards', c, 'date', d, 'rank', rk) order by rk)
                      from (select * from ranked order by rk limit 20) t), '[]'::json),
    'me', (select json_build_object('rank', rk, 'accuracy', acc, 'cards', c) from ranked where client_id = p_client),
    'players', (select count(*) from ranked));
$$;

-- Rooms and classes
create or replace function create_deck(p_kind text, p_name text, p_card_ids int[])
returns text language plpgsql volatile security definer set search_path = public as $$
declare v_code text; tries int := 0; n text;
begin
  n := aa_clean_name(p_name);
  if p_kind not in ('room','class') then raise exception 'Unknown kind'; end if;
  if array_length(p_card_ids, 1) not between 5 and 20 then raise exception 'A deck has 5-20 cards'; end if;
  if (select count(*) from card_outcomes where card_id = any(p_card_ids)) <> array_length(p_card_ids, 1) then
    raise exception 'Unknown card';
  end if;
  if (select count(*) from decks where created_by = n and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many codes created; try again later';
  end if;
  loop
    v_code := upper(substr(translate(encode(gen_random_bytes(6), 'base64'), '+/=0O1Il', 'XYZ2Q3JK'), 1, 6));
    exit when not exists (select 1 from decks d where d.code = v_code);
    tries := tries + 1; if tries > 10 then raise exception 'Try again'; end if;
  end loop;
  insert into decks (code, kind, card_ids, created_by) values (v_code, p_kind, p_card_ids, n);
  return v_code;
end $$;

create or replace function get_deck(p_code text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('code', code, 'kind', kind, 'card_ids', card_ids, 'created_by', created_by, 'created_at', created_at)
    from decks where code = upper(p_code);
$$;

-- Head-to-head comparison: everyone's calls in a room, card by card.
create or replace function room_results(p_code text) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('name', display_name, 'right', right_calls, 'cards', cards,
                                             'calls', calls, 'date', created_at) order by right_calls desc, created_at), '[]'::json)
    from scores where mode in ('room','class') and code = upper(p_code);
$$;

-- Daily crowd votes: returns the counts only after the caller has voted.
create or replace function daily_vote(p_client uuid, p_day date, p_card int, p_call text)
returns json language plpgsql volatile security definer set search_path = public as $$
begin
  if p_day not between current_date - 1 and current_date + 1 then raise exception 'Not today''s daily'; end if;
  if not (p_card = any(aa_daily_ids(p_day))) then raise exception 'Not a daily card'; end if;
  insert into daily_votes (day, card_id, client_id, call) values (p_day, p_card, p_client, p_call)
    on conflict do nothing;
  return (select json_object_agg(call, n) from (
            select call, count(*) as n from daily_votes where day = p_day and card_id = p_card group by call) t);
end $$;

grant execute on function submit_score(uuid, text, text, text, jsonb) to anon;
grant execute on function get_leaderboard(text, text, uuid) to anon;
grant execute on function create_deck(text, text, int[]) to anon;
grant execute on function get_deck(text) to anon;
grant execute on function room_results(text) to anon;
grant execute on function daily_vote(uuid, date, int, text) to anon;
revoke execute on function aa_clean_name(text) from anon, public;
revoke execute on function aa_rate_limit(uuid) from anon, public;
revoke execute on function aa_daily_ids(date) from anon, public;
