-- Besöksstatistik (2026-12-03): bara antal per dag, typ, namn och detalj. Inga kakor, inga IP-adresser.
-- Tabellen och funktionen nås bara med service role-nyckeln (servern). Projektet delas med MarkPortfolio,
-- så anon och authenticated får varken läsa tabellen eller anropa funktionen.
begin;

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

commit;
