-- Halvhyra.se: väntelistan och ärenden.
-- Kör i Supabase → SQL Editor. Projektet ligger i EU (Stockholm).
-- Alla namn börjar med halvhyra_ eftersom Supabase-projektet delas med MarkPortfolio.
-- Skriptet skapar bara halvhyra_-objekt och rör inget annat.

create table if not exists public.halvhyra_vantelista (
  id bigint generated always as identity primary key,
  epost text not null unique check (char_length(epost) between 3 and 254),
  brist text check (
    brist in ('kyla', 'renovering', 'kok_badrum', 'buller', 'granne',
              'hiss', 'tvattstuga', 'mogel', 'vattenskada')
  ),
  postnummer text check (postnummer ~ '^[1-9][0-9]{4}$'),
  -- Vilken version av integritetspolicyn personen godkände.
  integritet_version text not null,
  skapad timestamptz not null default now()
);

comment on table public.halvhyra_vantelista is
  'Väntelista. Bara e-post (krävs), brist och postnummer (frivilliga). Ingen IP-adress sparas.';

-- Radnivåskydd utan policyer: ingen kan läsa eller skriva med den publika nyckeln.
-- Servern använder den hemliga nyckeln (SUPABASE_SECRET_KEY), som går förbi RLS.
alter table public.halvhyra_vantelista enable row level security;

-- Radera en person på begäran (GDPR):
--   delete from public.halvhyra_vantelista where epost = 'namn@exempel.se';

-- ---------------------------------------------------------------------------
-- Ärenden: anmälningar som vi sköter åt hyresgästen.
-- Se docs/superpowers/specs/2026-11-27-vi-skoter-arendet-design.md
create table if not exists public.halvhyra_arende (
  id uuid primary key,
  kort_id text not null unique check (kort_id ~ '^[a-z0-9]{10}$'),
  -- vantar_granskning och avvisad används bara när ägaren granskar ärenden (GRANSKARE_EPOST).
  status text not null check (status in ('vantar_bekraftelse', 'vantar_granskning', 'avvisad', 'skickad', 'besvarad', 'atgardad')),
  bekrafta_hash text not null unique,
  bekrafta_giltig_till timestamptz not null,
  kund_namn text not null,
  kund_epost text not null,
  kund_telefon text,
  gatuadress text not null,
  postnummer text not null,
  ort text not null,
  lagenhetsnummer text not null,
  hyresvard_namn text not null,
  hyresvard_epost text not null,
  brist text not null,
  temperatur numeric(4, 1),
  sedan date not null,
  beskrivning_kund text not null,
  beskrivning_ai text,
  amne text not null,
  brevtext text not null,
  brev_sha256 text not null,
  uppdrag_version text not null,
  skapad timestamptz not null default now(),
  skickad timestamptz,
  skickad_datum date,
  paminnelser smallint not null default 0,
  nasta_paminnelse date,
  inget_svar_meddelat boolean not null default false,
  kundfragor smallint not null default 0,
  atgardad date,
  manadshyra integer,
  avvisad_orsak text
);
create index if not exists halvhyra_arende_aktiva on public.halvhyra_arende (status) where status in ('skickad', 'besvarad');
alter table public.halvhyra_arende enable row level security;

-- Brevet kunden godkände, adresserna och kort_id får aldrig ändras.
create or replace function public.halvhyra_arende_las_brev() returns trigger language plpgsql as $$
begin
  if new.amne is distinct from old.amne
     or new.brevtext is distinct from old.brevtext
     or new.brev_sha256 is distinct from old.brev_sha256
     or new.kund_epost is distinct from old.kund_epost
     or new.hyresvard_epost is distinct from old.hyresvard_epost
     or new.kort_id is distinct from old.kort_id then
    raise exception 'Brevet och adresserna i ett ärende kan inte ändras';
  end if;
  return new;
end $$;
drop trigger if exists halvhyra_arende_las_brev on public.halvhyra_arende;
create trigger halvhyra_arende_las_brev before update on public.halvhyra_arende
  for each row execute function public.halvhyra_arende_las_brev();

create table if not exists public.halvhyra_meddelande (
  id uuid primary key,
  arende_id uuid not null references public.halvhyra_arende (id) on delete cascade,
  riktning text not null check (riktning in ('ut', 'in')),
  typ text not null check (typ in ('anmalan', 'paminnelse', 'kundsvar', 'hyresvardssvar', 'okand_avsandare')),
  fran text not null,
  till text not null,
  kopia text,
  amne text not null,
  text text not null,
  sha256 text not null,
  leverantor_id text unique,
  ai_sammanfattning text,
  ai_kategori text check (ai_kategori in ('lovar_atgard', 'atgardad', 'fragar', 'bestrider', 'ovrigt')),
  ai_fraga text,
  skapad timestamptz not null default now()
);
create index if not exists halvhyra_meddelande_arende on public.halvhyra_meddelande (arende_id, skapad);
alter table public.halvhyra_meddelande enable row level security;

-- Meddelanden är bevis och ändras aldrig.
create or replace function public.halvhyra_meddelande_las() returns trigger language plpgsql as $$
begin
  raise exception 'Meddelanden kan inte ändras';
end $$;
drop trigger if exists halvhyra_meddelande_las on public.halvhyra_meddelande;
create trigger halvhyra_meddelande_las before update on public.halvhyra_meddelande
  for each row execute function public.halvhyra_meddelande_las();

create table if not exists public.halvhyra_bilaga (
  id uuid primary key,
  arende_id uuid not null references public.halvhyra_arende (id) on delete cascade,
  meddelande_id uuid references public.halvhyra_meddelande (id) on delete cascade,
  kalla text not null check (kalla in ('kund', 'hyresvard')),
  filnamn text not null,
  mime text not null,
  storlek integer not null,
  sha256 text not null,
  sokvag text not null unique,
  skapad timestamptz not null default now()
);
create index if not exists halvhyra_bilaga_arende on public.halvhyra_bilaga (arende_id);
alter table public.halvhyra_bilaga enable row level security;

-- Privat bucket för kundens foton och hyresvärdens bilagor.
insert into storage.buckets (id, name, public) values ('halvhyra-bilagor', 'halvhyra-bilagor', false) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Betalning med garanti (2026-11-30). Samma innehåll som supabase/2026-11-30-betalning.sql,
-- så att en ny databas får allt genom att köra den här filen.
-- Se docs/superpowers/specs/2026-11-30-betalning-design.md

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


-- Besöksstatistik (2026-12-03): bara antal per dag, typ, namn och detalj. Inga kakor, inga IP-adresser.
-- Tabellen och funktionen nås bara med service role-nyckeln (servern). Projektet delas med MarkPortfolio,
-- så anon och authenticated får varken läsa tabellen eller anropa funktionen.

create table if not exists public.halvhyra_traffar (
  dag date not null,
  typ text not null check (typ in ('sida', 'landning', 'enhet', 'handling')),
  namn text not null check (char_length(namn) between 1 and 120),
  detalj text not null default '' check (char_length(detalj) <= 120),
  antal integer not null default 0 check (antal >= 0),
  primary key (dag, typ, namn, detalj)
);

alter table public.halvhyra_traffar enable row level security;
revoke all on table public.halvhyra_traffar from anon, authenticated;

-- Räknar upp varje rad med ett. Raderna i ett anrop har alltid olika typ, så ingen rad träffas två gånger.
create or replace function public.halvhyra_rakna(p_dag date, p_rader jsonb)
returns void
language sql
set search_path = public
as $$
  insert into public.halvhyra_traffar (dag, typ, namn, detalj, antal)
  select p_dag, r ->> 'typ', r ->> 'namn', coalesce(r ->> 'detalj', ''), 1
  from jsonb_array_elements(p_rader) as r
  on conflict (dag, typ, namn, detalj) do update set antal = public.halvhyra_traffar.antal + 1;
$$;

revoke all on function public.halvhyra_rakna(date, jsonb) from public, anon, authenticated;
grant execute on function public.halvhyra_rakna(date, jsonb) to service_role;
