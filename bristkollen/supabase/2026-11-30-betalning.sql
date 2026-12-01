-- Halvhyra.se: betalning med garanti (2026-11-30).
-- Kör i Supabase → SQL Editor, eller via Management API. Skriptet går att köra flera gånger.
-- Rör bara halvhyra_-objekt. Databasen delas med MarkPortfolio.
-- Håll identisk med slutet av supabase/schema.sql.

begin;

alter table public.halvhyra_arende
  -- Samma gränser som PRIS_MIN/PRIS_MAX i src/lib/betalning/pris.ts.
  add column if not exists pris integer check (pris between 195 and 5000),
  add column if not exists pris_satt date,
  add column if not exists betala_senast date,
  add column if not exists betal_paminnelse boolean not null default false,
  add column if not exists betald timestamptz,
  add column if not exists krav_status text check (krav_status in ('vantar_granskning', 'skickat')),
  add column if not exists krav_begart date,
  add column if not exists krav_fran date,
  add column if not exists krav_till date,
  add column if not exists krav_min integer,
  add column if not exists krav_max integer,
  add column if not exists krav_belopp integer check (krav_belopp > 0),
  add column if not exists krav_skickad date,
  add column if not exists garanti_slut date,
  add column if not exists garanti_varnad boolean not null default false,
  add column if not exists utfall text check (utfall in ('ja', 'nej', 'utgatt')),
  add column if not exists utfall_belopp integer check (utfall_belopp > 0),
  add column if not exists utfall_datum date;

alter table public.halvhyra_arende drop constraint if exists halvhyra_arende_status_check;
alter table public.halvhyra_arende add constraint halvhyra_arende_status_check check (
  status in ('vantar_bekraftelse', 'vantar_granskning', 'avvisad', 'vantar_betalning', 'obetald',
             'skickad', 'besvarad', 'atgardad', 'avbruten')
);

drop index if exists public.halvhyra_arende_aktiva;
create index if not exists halvhyra_arende_aktiva on public.halvhyra_arende (status)
  where status in ('skickad', 'besvarad', 'vantar_betalning', 'obetald', 'atgardad');

alter table public.halvhyra_meddelande drop constraint if exists halvhyra_meddelande_typ_check;
alter table public.halvhyra_meddelande add constraint halvhyra_meddelande_typ_check check (
  typ in ('anmalan', 'paminnelse', 'kundsvar', 'krav', 'hyresvardssvar', 'okand_avsandare')
);

create table if not exists public.halvhyra_betalning (
  id uuid primary key,
  arende_id uuid references public.halvhyra_arende (id) on delete set null,
  kort_id text not null,
  typ text not null check (typ in ('betalning', 'aterbetalning')),
  belopp integer not null check (belopp > 0),
  orsak text check (orsak in ('nej', 'utgatt', 'mellanskillnad', 'manuell', 'dubbel')),
  stripe_id text unique,
  stripe_betalning text,
  status text not null check (status in ('klar', 'vantar', 'misslyckad', 'stoppad')),
  skapad timestamptz not null default now(),
  uppdaterad timestamptz not null default now()
);
-- "stoppad": Stripe avvisar återbetalningen för gott. Tabellen kan redan finnas med den gamla kontrollen.
alter table public.halvhyra_betalning drop constraint if exists halvhyra_betalning_status_check;
alter table public.halvhyra_betalning add constraint halvhyra_betalning_status_check check (status in ('klar', 'vantar', 'misslyckad', 'stoppad'));
-- En återbetalning utan orsak skulle slippa förbi det unika indexet nedan (null räknas som olika).
alter table public.halvhyra_betalning drop constraint if exists halvhyra_betalning_aterbetalning_orsak;
alter table public.halvhyra_betalning add constraint halvhyra_betalning_aterbetalning_orsak check (typ <> 'aterbetalning' or orsak is not null);
comment on table public.halvhyra_betalning is
  'Betalningar och återbetalningar. Underlag för bokföringen – sparas i 7 år, även om ärendet raderas.';
create index if not exists halvhyra_betalning_arende on public.halvhyra_betalning (arende_id);
create index if not exists halvhyra_betalning_misslyckad on public.halvhyra_betalning (status) where status = 'misslyckad';
-- Varje sorts återbetalning (utom för dubbelbetalningar) kan bara göras en gång per ärende.
create unique index if not exists halvhyra_betalning_en_aterbetalning on public.halvhyra_betalning (arende_id, orsak)
  where typ = 'aterbetalning' and orsak <> 'dubbel';
-- En dubbelbetalning återbetalas bara en gång.
create unique index if not exists halvhyra_betalning_en_dubbel_aterbetalning on public.halvhyra_betalning (stripe_betalning)
  where typ = 'aterbetalning' and orsak = 'dubbel';
-- Bara en betalning per ärende räknas som ärendets egen (orsak null). Fler blir dubbelbetalningar.
create unique index if not exists halvhyra_betalning_en_betalning on public.halvhyra_betalning (arende_id)
  where typ = 'betalning' and orsak is null;
alter table public.halvhyra_betalning enable row level security;

commit;
