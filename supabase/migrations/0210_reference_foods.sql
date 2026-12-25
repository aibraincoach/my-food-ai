-- Published food tables on our own server (#1960, #1985). Values are per 100 g of the food as eaten.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
create table public.reference_foods (
  food_table text not null check (food_table in ('usda-foundation','usda-fndds','usda-sr','uk','canada')),
  record text not null check (record ~ '^[0-9A-Za-z-]{1,20}$'),
  release text not null check (length(release) between 1 and 40),
  name text not null check (length(btrim(name)) between 1 and 500),
  other_names text,
  food_group text,
  nutrients jsonb not null check (jsonb_typeof(nutrients) = 'object' and nutrients ?| array['1008','2047','2048']),
  marks jsonb not null default '{}'::jsonb check (jsonb_typeof(marks) = 'object'),
  portions jsonb not null default '[]'::jsonb check (jsonb_typeof(portions) = 'array'),
  record_sha256 text not null check (record_sha256 ~ '^[0-9a-f]{64}$'),
  imported_at timestamptz not null default now(),
  words tsvector generated always as (to_tsvector('pg_catalog.english', name || ' ' || coalesce(other_names, ''))) stored,
  primary key (food_table, record),
  -- Protein, fat and carbs each have a number, or the publisher says there is only a trace.
  constraint reference_foods_macros_known check ((nutrients ? '1003' or coalesce(marks->>'1003','') = 'trace') and (nutrients ? '1004' or coalesce(marks->>'1004','') = 'trace') and (nutrients ? '1005' or coalesce(marks->>'1005','') = 'trace'))
);
alter table public.reference_foods enable row level security;
revoke all on public.reference_foods from public, anon, authenticated, service_role;
grant select on public.reference_foods to service_role;
create index reference_foods_words on public.reference_foods using gin (words);
comment on table public.reference_foods is 'Published food composition tables, per 100 g. Our own import writes it; the app only reads it.';

-- Japan's table writes "Tamago-yaki"; people write "tamagoyaki". Each hyphenated word is also found written as one.
create index jp_foods_words on public.jp_foods using gin (to_tsvector('pg_catalog.english', name_en || ' ' || replace(name_en, '-', ''))) where identity_status = 'joined';

-- Every table in one shape. The Japanese table is read where it is, not copied.
create view public.all_reference_foods with (security_invoker = on) as
  select food_table, record, release, name, other_names, food_group, nutrients, marks, portions from public.reference_foods
  union all
  select 'japan', j.food_number, '2023', j.name_en, j.name_ja, j.food_group,
    (select coalesce(jsonb_object_agg(n.key, n.value->'value') filter (where jsonb_typeof(n.value->'value') = 'number'), '{}'::jsonb) from jsonb_each(j.nutrients) n),
    (select coalesce(jsonb_object_agg(n.key, case n.value->>'marker' when 'Tr' then 'trace' else 'not_measured' end) filter (where jsonb_typeof(n.value->'value') is distinct from 'number'), '{}'::jsonb) from jsonb_each(j.nutrients) n),
    '[]'::jsonb
  from public.jp_foods j where j.identity_status = 'joined';
revoke all on public.all_reference_foods from public, anon, authenticated, service_role;
grant select on public.all_reference_foods to service_role;

-- One search over every table we hold. Candidates only: the app's own checks and the chooser decide. Every table keeps
-- its best three, so one large table can't push the others out; the rest of the places go to the best matches of any
-- table. These tables put the food itself first ("Apples, raw"; "Pie, apple"), so a match on the first word counts for
-- more. A person who writes Japanese also gives the food's Japanese name, which finds Japanese records by that name.
create function public.search_reference_foods(p_query text, p_name_ja text default null)
returns table (food_table text, record text, release text, name text, other_names text, food_group text, nutrients jsonb, marks jsonb, portions jsonb, score real)
language sql stable security invoker rows 30
set search_path = public, extensions, pg_temp as $$
  with asked as (
    select lexemes, (select string_agg(quote_literal(l), ' | ')::tsquery from unnest(lexemes) l) as any_word
    from (select array_agg(lexeme) as lexemes from unnest(to_tsvector('pg_catalog.english', left(p_query, 300)))) q
    where lexemes is not null
  ), pieces as (
    -- A one-character name (egg, rice, salmon) is its own piece. Both the ordinary and the full-width space are dropped by
    -- name, because a server set to plain C doesn't count the full-width one as a space.
    select array_agg(distinct substr(n, i, 2)) as pieces, max(length(n)) = 1 as single
    from (select translate(left(p_name_ja, 160), E' \t\u3000', '') as n) q cross join lateral generate_series(1, greatest(length(n) - 1, least(length(n), 1))) i
    having count(*) > 0
  ), matched as (
    select f.food_table, f.record, f.name, f.words from asked a join public.reference_foods f on f.words @@ a.any_word
    union all
    select 'japan', j.food_number, j.name_en, to_tsvector('pg_catalog.english', j.name_en || ' ' || replace(j.name_en, '-', '')) from asked a join public.jp_foods j
      on j.identity_status = 'joined' and to_tsvector('pg_catalog.english', j.name_en || ' ' || replace(j.name_en, '-', '')) @@ a.any_word
  ), scored as (
    select m.food_table, m.record,
      (hit.words::real / cardinality(a.lexemes)
       + 0.5 * word_similarity(left(p_query, 300), m.name)
       + 0.5 * cardinality(a.lexemes)::real / greatest(cardinality(a.lexemes), length(m.words))
       + case when hit.leads then 0.4 else 0 end)::real as score
    from asked a cross join matched m
    cross join lateral (select count(*) as words, bool_or(1 = any(w.positions)) as leads from unnest(m.words) w where w.lexeme = any(a.lexemes)) hit
    union all
    -- Share of the name's two-character pieces that the record has. Trigram matching finds no Japanese on a server whose
    -- language setting is plain C, so it isn't used here.
    select 'japan', j.food_number, (case when ja.single then 0.9 + 0.5 / length(j.name_ja) else 1.9 * count(*) / cardinality(ja.pieces) end)::real
    from pieces ja join public.jp_foods j on j.identity_status = 'joined'
    cross join lateral unnest(ja.pieces) piece
    where position(piece in translate(j.name_ja, E' \t\u3000', '')) > 0
    group by j.food_number, j.name_ja, ja.pieces, ja.single having 2 * count(*) >= cardinality(ja.pieces)
  ), best as (
    select scored.food_table, scored.record, max(scored.score) as score from scored group by 1, 2
  ), ranked as (
    select *, row_number() over (partition by best.food_table order by best.score desc, best.record) as place from best
  ), kept as (
    select * from ranked order by (place <= 3) desc, ranked.score desc, ranked.food_table, ranked.record limit 30
  )
  select f.food_table, f.record, f.release, f.name, f.other_names, f.food_group, f.nutrients, f.marks, f.portions, k.score
  from kept k cross join lateral (select * from public.all_reference_foods a where a.food_table = k.food_table and a.record = k.record offset 0) f -- one lookup per kept row, never the whole view
  order by k.score desc, k.food_table, k.record
$$;
revoke all on function public.search_reference_foods(text, text) from public, anon, authenticated, service_role;
grant execute on function public.search_reference_foods(text, text) to service_role;
notify pgrst, 'reload schema';
commit;
