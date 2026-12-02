# Betalning med garanti – implementeringsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Halvhyra.se tar betalt per ärende via Stripe Checkout, skickar anmälan först efter betalning, tar fram ett krav på hyresnedsättning som ägaren granskar, och betalar automatiskt tillbaka enligt garantin.

**Architecture:** Ärendets logik ligger i den rena statusmaskinen `nastaSteg` (`src/lib/arende/status.ts`), som får nya händelser, fält och tidsgränser. Motorn (`motor.ts`) utför åtgärderna. Stripe anropas med `fetch` utan SDK (`src/lib/betalning/stripe.ts`). Betalningar och återbetalningar loggas i en egen tabell (`halvhyra_betalning`). Betalning är på bara när Stripe-nycklar och säljaruppgifter finns. Annars fungerar tjänsten gratis som i dag.

**Tech Stack:** Next.js 16 (App Router), TypeScript, Vitest, Playwright (Edge på Windows), Supabase REST, Resend, Stripe REST API (version `2026-05-27.dahlia`), Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-11-30-betalning-design.md`

**Arbetskatalog:** `C:\Users\Ander\bristkollen\bristkollen` (gren `feat/bristkollen`). Alla kommandon körs därifrån. Kör alltid `export NODE_OPTIONS=--use-system-ca` före `npm install` på den här datorn.

**Regler som gäller hela planen (från ägarens uppdrag):**
- Hitta inte på lagrum, belopp eller rättsfall. Det enda lagrummet i nya texter är 12 kap. 11 § jordabalken, och det används bara i kravbrevet.
- Råd aldrig någon att hålla inne hyran. Lova aldrig ett visst utfall. Garantin gäller pengarna kunden betalar.
- Nämn inte Hyresgästföreningen, myndigheter eller konkurrenter i nya texter.
- WCAG 2.1 AA, `lang="sv"`, inget får scrolla i sidled på 360 px, inga mörka mönster (rutor är aldrig förkryssade).
- Skriv aldrig filtext med backticks eller backslash via bash. Använd editorverktygen.
- Driftsättning och databasmigrering i produktion kräver ägarens uttryckliga ja (Task 23).

---

## Filkarta

**Nya filer**

| Fil | Ansvar |
| --- | --- |
| `src/lib/betalning/pris.ts` | Prisförslag, prisgränser, kravets spann och gränser (ren logik) |
| `src/lib/betalning/stripe.ts` | Stripe-klient (fetch), låtsas-Stripe, kontroll av webhook-signatur |
| `src/lib/betalning/mejl.ts` | Alla nya mejltexter (kund och ägare) |
| `src/lib/betalning/aterbetalning.ts` | Återbetalningar: räkna, logga, skicka till Stripe, försök igen |
| `src/lib/betalning/betalning.ts` | Ta emot en betalning (från webhook eller simulering) |
| `src/lib/arende/mejldelar.ts` | Delade bitar i kundmejlen (hälsning, avslut, hyresraden) |
| `src/app/api/betala/route.ts` | Visa betalningssidan och starta Stripe Checkout |
| `src/app/api/betala/simulera/route.ts` | Bara testläge: låtsas att kunden betalar |
| `src/app/api/stripe/route.ts` | Stripes webhook |
| `src/app/betala/page.tsx` | Sidan /betala |
| `src/components/BetalaSida.tsx` | Betalningssidans klientdel |
| `supabase/2026-11-30-betalning.sql` | Migrering för befintlig databas |
| `e2e/betalning.spec.ts` | Webbläsartest av betalflödet |

**Ändrade filer:** `status.ts`, `lagring.ts`, `tjanst.ts`, `testdata.ts`, `motor.ts`, `brev.ts`, `kundmejl.ts`, `validering.ts`, `src/app/api/arende/route.ts`, `granska/route.ts`, `sida/route.ts`, `cron/dagligen/route.ts`, `GranskaSida.tsx`, `ArendeSida.tsx`, `AnmalanFormular.tsx`, `src/app/anmal/page.tsx`, `SaFunkarDet.tsx`, `src/app/page.tsx`, `VanligaFragor.tsx`, `villkor.mdx`, `integritet.mdx`, `om.mdx`, `src/app/villkor/page.tsx`, `src/app/integritet/page.tsx`, `brand.ts`, `supabase/schema.sql`, `docs/JURIST-TODO.md`, `README.md`, `.env.example`, `playwright.config.ts`, `playwright.cloudflare.config.ts`, `e2e/arende.spec.ts` och tillhörande testfiler.

---

### Task 1: Nya fält på ärendet och databasen

**Files:**
- Modify: `src/lib/arende/status.ts:11-54`
- Modify: `src/lib/arende/testdata.ts:27-64`
- Modify: `src/app/api/arende/route.ts:85-88`
- Modify: `supabase/schema.sql` (sist i filen)
- Create: `supabase/2026-11-30-betalning.sql`

- [ ] **Step 1: Lägg till statusar och fält i `Arende`**

I `src/lib/arende/status.ts`, ersätt raderna 11–12 (kommentaren och `ArendeStatus`) med:

```ts
/**
 * vantar_granskning och avvisad används bara när ägaren granskar ärenden innan de skickas (GRANSKARE_EPOST).
 * vantar_betalning, obetald och avbruten används bara när betalning är på.
 */
export type ArendeStatus =
  | "vantar_bekraftelse"
  | "vantar_granskning"
  | "avvisad"
  | "vantar_betalning"
  | "obetald"
  | "skickad"
  | "besvarad"
  | "atgardad"
  | "avbruten";

export type KravStatus = "vantar_granskning" | "skickat";
export type Utfall = "ja" | "nej" | "utgatt";
/** Varför pengar betalas tillbaka. "dubbel" = kunden betalade två gånger. */
export type Orsak = "nej" | "utgatt" | "mellanskillnad" | "manuell" | "dubbel";
```

Ersätt sedan de sista raderna i `Arende` (raderna 51–54):

```ts
  manadshyra: number | null;
  /** Ägarens förklaring till kunden när ärendet avvisas. */
  avvisadOrsak: string | null;
};
```

med:

```ts
  /** Månadshyra i hela kronor. Obligatorisk i /anmal sedan 2026-11-30, null i äldre ärenden. */
  manadshyra: number | null;
  /** Ägarens förklaring till kunden när ärendet avvisas. */
  avvisadOrsak: string | null;
  /** Priset ägaren satte, i kronor (195–5 000). */
  pris: number | null;
  /** Svensk dag då betalningslänken skickades, ÅÅÅÅ-MM-DD. */
  prisSatt: string | null;
  /** Sista dagen länken gäller (prisSatt + 14). */
  betalaSenast: string | null;
  betalPaminnelse: boolean;
  /** När Stripe bekräftade betalningen (ISO-tid). Null = inte betalt. */
  betald: string | null;
  kravStatus: KravStatus | null;
  /** Dagen kravet togs fram. Påminnelserna till ägaren räknas härifrån. */
  kravBegart: string | null;
  kravFran: string | null;
  kravTill: string | null;
  /** Spannet från kalkylatorn. Null när spann saknas (yta eller kyla på 20 °C eller mer). */
  kravMin: number | null;
  kravMax: number | null;
  kravBelopp: number | null;
  kravSkickad: string | null;
  /** kravSkickad + 60. Har inget ja markerats då betalas allt tillbaka. */
  garantiSlut: string | null;
  garantiVarnad: boolean;
  utfall: Utfall | null;
  /** Beviljad nedsättning i kronor (vid ja). */
  utfallBelopp: number | null;
  utfallDatum: string | null;
};
```

- [ ] **Step 2: Standardvärden i testdata**

I `src/lib/arende/testdata.ts`, i `exempelArende`, ersätt:

```ts
    manadshyra: null,
    avvisadOrsak: null,
    ...over,
```

med:

```ts
    manadshyra: 8000,
    avvisadOrsak: null,
    pris: null,
    prisSatt: null,
    betalaSenast: null,
    betalPaminnelse: false,
    betald: null,
    kravStatus: null,
    kravBegart: null,
    kravFran: null,
    kravTill: null,
    kravMin: null,
    kravMax: null,
    kravBelopp: null,
    kravSkickad: null,
    garantiSlut: null,
    garantiVarnad: false,
    utfall: null,
    utfallBelopp: null,
    utfallDatum: null,
    ...over,
```

- [ ] **Step 3: Standardvärden när ett ärende skapas**

I `src/app/api/arende/route.ts`, ersätt:

```ts
    manadshyra: null,
    avvisadOrsak: null,
  };
```

med:

```ts
    manadshyra: null,
    avvisadOrsak: null,
    pris: null,
    prisSatt: null,
    betalaSenast: null,
    betalPaminnelse: false,
    betald: null,
    kravStatus: null,
    kravBegart: null,
    kravFran: null,
    kravTill: null,
    kravMin: null,
    kravMax: null,
    kravBelopp: null,
    kravSkickad: null,
    garantiSlut: null,
    garantiVarnad: false,
    utfall: null,
    utfallBelopp: null,
    utfallDatum: null,
  };
```

(`manadshyra` fylls från formuläret i Task 11.)

- [ ] **Step 4: Kör typkontroll och testerna**

Run: `npm run typecheck && npm test`
Expected: inga typfel. Två tester i `kundmejl.test.ts` kan påverkas av att `exempelArende` nu har `manadshyra: 8000`. Kör dem och kontrollera: `uppskattningText` testas med egna värden (`manadshyra: 9000` och `null`), så alla tester ska fortfarande vara gröna. Om något test misslyckas på grund av den nya standardhyran, sätt `manadshyra: null` i just det testets `exempelArende({ ... })`.

- [ ] **Step 5: Skriv migreringen**

Skapa `supabase/2026-11-30-betalning.sql`:

```sql
-- Halvhyra.se: betalning med garanti (2026-11-30).
-- Kör i Supabase → SQL Editor, eller via Management API. Skriptet går att köra flera gånger.
-- Rör bara halvhyra_-objekt. Databasen delas med MarkPortfolio.

alter table public.halvhyra_arende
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
  status text not null check (status in ('klar', 'vantar', 'misslyckad')),
  skapad timestamptz not null default now(),
  uppdaterad timestamptz not null default now()
);
comment on table public.halvhyra_betalning is
  'Betalningar och återbetalningar. Underlag för bokföringen – sparas i 7 år, även om ärendet raderas.';
create index if not exists halvhyra_betalning_arende on public.halvhyra_betalning (arende_id);
create index if not exists halvhyra_betalning_misslyckad on public.halvhyra_betalning (status) where status = 'misslyckad';
alter table public.halvhyra_betalning enable row level security;
```

- [ ] **Step 6: Lägg samma ändringar i `schema.sql`**

Öppna `supabase/schema.sql` och lägg till sist i filen:

```sql

-- ---------------------------------------------------------------------------
-- Betalning med garanti (2026-11-30). Samma innehåll som supabase/2026-11-30-betalning.sql,
-- så att en ny databas får allt genom att köra den här filen.
-- Se docs/superpowers/specs/2026-11-30-betalning-design.md
```

och klistra sedan in hela innehållet i `supabase/2026-11-30-betalning.sql` (utom de tre första kommentarsraderna) under den kommentaren.

- [ ] **Step 7: Commit**

```bash
git add src/lib/arende/status.ts src/lib/arende/testdata.ts src/app/api/arende/route.ts supabase/schema.sql supabase/2026-11-30-betalning.sql
git commit -m "feat(halvhyra): fält och tabell för betalning med garanti" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Prisförslag och kravets gränser

**Files:**
- Create: `src/lib/betalning/pris.ts`
- Test: `src/lib/betalning/pris.test.ts`

- [ ] **Step 1: Skriv testerna**

Skapa `src/lib/betalning/pris.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { PRIS_MAX, PRIS_MIN, kravGranser, kravSpann, prisforslag } from "./pris";

describe("prisforslag", () => {
  it("är 50 % av mitten av en månads nedsättning, avrundat nedåt till tiotal", () => {
    // Buller 10–35 %, hyra 8 000: 8 000 × 22,5 % × 0,5 = 900.
    expect(prisforslag({ brist: "buller", temperatur: null, manadshyra: 8000 })).toEqual({
      pris: 900,
      manad: { min: 800, max: 2800 },
    });
    // Kyla under 18 °C, 5–25 %, hyra 8 333: 8 333 × 15 % × 0,5 = 624,975 → 620.
    expect(prisforslag({ brist: "kyla", temperatur: 16.5, manadshyra: 8333 }).pris).toBe(620);
  });
  it("är lägst 195 kr och högst 5 000 kr", () => {
    expect(prisforslag({ brist: "hiss", temperatur: null, manadshyra: 8000 }).pris).toBe(PRIS_MIN);
    expect(prisforslag({ brist: "kok_badrum", temperatur: null, manadshyra: 30000 }).pris).toBe(PRIS_MAX);
  });
  it("föreslår 195 kr utan spann vid vattenskada, varm kyla och saknad hyra", () => {
    expect(prisforslag({ brist: "vattenskada", temperatur: null, manadshyra: 8000 })).toEqual({ pris: 195, manad: null });
    expect(prisforslag({ brist: "kyla", temperatur: 20, manadshyra: 8000 })).toEqual({ pris: 195, manad: null });
    expect(prisforslag({ brist: "buller", temperatur: null, manadshyra: null })).toEqual({ pris: 195, manad: null });
  });
});

describe("kravSpann", () => {
  const a = { brist: "buller" as const, temperatur: null, manadshyra: 9000 };
  it("räknar som kalkylatorn från anmälan till slutdagen", () => {
    // 9 000 × 10–35 % × 30 dagar ÷ 30 = 900–3 150.
    expect(kravSpann(a, "2026-12-01", "2026-12-31")).toEqual({ min: 900, max: 3150 });
  });
  it("saknas vid vattenskada, varm kyla och saknad hyra", () => {
    expect(kravSpann({ ...a, brist: "vattenskada" }, "2026-12-01", "2026-12-31")).toBeNull();
    expect(kravSpann({ ...a, brist: "kyla", temperatur: 21 }, "2026-12-01", "2026-12-31")).toBeNull();
    expect(kravSpann({ ...a, manadshyra: null }, "2026-12-01", "2026-12-31")).toBeNull();
  });
});

describe("kravGranser", () => {
  it("följer spannet, men aldrig under 1 kr", () => {
    expect(kravGranser({ kravMin: 900, kravMax: 3150, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-31" })).toEqual({ min: 900, max: 3150 });
    expect(kravGranser({ kravMin: 0, kravMax: 450, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-31" })).toEqual({ min: 1, max: 450 });
  });
  it("utan spann: från 1 kr till hela hyran för perioden", () => {
    expect(kravGranser({ kravMin: null, kravMax: null, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-31" })).toEqual({ min: 1, max: 9000 });
  });
  it("ger max 0 när perioden är 0 dagar, så att inget krav kan skickas", () => {
    expect(kravGranser({ kravMin: null, kravMax: null, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-01" }).max).toBe(0);
  });
});
```

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/betalning/pris.test.ts`
Expected: FAIL – `Cannot find module './pris'` (eller motsvarande).

- [ ] **Step 3: Skriv koden**

Skapa `src/lib/betalning/pris.ts`:

```ts
/**
 * Pris och krav. Ren logik utan anrop – testas i pris.test.ts.
 * Procentsatserna kommer från kalkylatorns tabell (utkast, se docs/JURIST-TODO.md).
 */
import { KYLA_GRANS, PROCENTSATSER, type ProcentRad, type Spann } from "@/data/procentsatser";
import type { Arende } from "@/lib/arende/status";
import { raknaUt, valjRad } from "@/lib/kalkylator";

export const PRIS_MIN = 195;
export const PRIS_MAX = 5000;

type PrisIndata = Pick<Arende, "brist" | "temperatur" | "manadshyra">;

/** Procent av månadshyran för bristen, eller null när vi inte kan räkna (yta, varm kyla). */
function manadsProcent(a: Pick<Arende, "brist" | "temperatur">): Spann | null {
  if (a.brist === "kyla" && a.temperatur !== null && a.temperatur >= KYLA_GRANS.varmGrans) return null;
  const rad: ProcentRad = PROCENTSATSER[valjRad(a.brist, a.temperatur)];
  if (rad.berakning === "yta" || !rad.procent) return null;
  return rad.procent;
}

/**
 * Sajtens förslag: 50 % av mitten av en månads uppskattade nedsättning, avrundat nedåt till tiotal kronor,
 * lägst 195 kr och högst 5 000 kr. manad = uppskattad nedsättning per månad (visas för ägaren).
 */
export function prisforslag(a: PrisIndata): { pris: number; manad: Spann | null } {
  const procent = manadsProcent(a);
  if (!procent || !a.manadshyra) return { pris: PRIS_MIN, manad: null };
  const manad = {
    min: Math.floor((a.manadshyra * procent.min) / 100),
    max: Math.ceil((a.manadshyra * procent.max) / 100),
  };
  const mitt = (a.manadshyra * (procent.min + procent.max)) / 2 / 100;
  const forslag = Math.floor((mitt * 0.5) / 10) * 10;
  return { pris: Math.min(PRIS_MAX, Math.max(PRIS_MIN, forslag)), manad };
}

/** Kalkylatorns spann för perioden fran–till. Null när kalkylatorn inte ger något belopp. */
export function kravSpann(a: PrisIndata, fran: string, till: string): Spann | null {
  const r = raknaUt({
    brist: a.brist,
    manadshyra: a.manadshyra,
    temperatur: a.temperatur,
    ytaTotal: null,
    ytaObrukbar: null,
    anmaldSkriftligt: true,
    anmalanDatum: fran,
    atgardad: true,
    atgardDatum: till,
    idag: till,
  });
  return r.typ === "uppskattning" ? r.belopp : null;
}

const dagarMellan = (fran: string, till: string) =>
  Math.round((Date.parse(`${till}T00:00:00Z`) - Date.parse(`${fran}T00:00:00Z`)) / 86_400_000);

/**
 * Tillåtna belopp i kravet. Med spann: spannet (lägst 1 kr). Utan spann: 1 kr till hela hyran för perioden.
 * max < min betyder att inget krav kan skickas (till exempel en period på 0 dagar).
 */
export function kravGranser(a: Pick<Arende, "kravMin" | "kravMax" | "manadshyra" | "kravFran" | "kravTill">): Spann {
  if (a.kravMin !== null && a.kravMax !== null) return { min: Math.max(1, a.kravMin), max: a.kravMax };
  const dagar = a.kravFran && a.kravTill ? Math.max(0, dagarMellan(a.kravFran, a.kravTill)) : 0;
  return { min: 1, max: a.manadshyra ? Math.round((a.manadshyra * dagar) / 30) : 0 };
}
```

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/lib/betalning/pris.test.ts`
Expected: PASS (8 tester).

- [ ] **Step 5: Commit**

```bash
git add src/lib/betalning/pris.ts src/lib/betalning/pris.test.ts
git commit -m "feat(halvhyra): prisförslag och kravets gränser" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 3: Mejltexter för betalning, krav och återbetalning

**Files:**
- Create: `src/lib/arende/mejldelar.ts`
- Modify: `src/lib/arende/kundmejl.ts:24-27`
- Create: `src/lib/betalning/mejl.ts`
- Test: `src/lib/betalning/mejl.test.ts`

- [ ] **Step 1: Flytta de delade mejlbitarna till en egen fil**

Skapa `src/lib/arende/mejldelar.ts`:

```ts
/** Delade bitar i mejlen till kunden. Används av kundmejl.ts och betalning/mejl.ts. */
import { brand } from "@/config/brand";

export const HYRAN = "Betala hyran som vanligt. Håll aldrig inne hyran – då riskerar du att förlora lägenheten.";
export const ARTIKEL = `${brand.url}/artiklar/sa-anmaler-du-en-brist`;
export const avslut = (lank: string) => `Följ ditt ärende här:\n${lank}\n\nVänliga hälsningar\n${brand.namn}`;
export const hej = (a: { kundNamn: string }) => `Hej ${a.kundNamn}!`;
```

I `src/lib/arende/kundmejl.ts`, ta bort raderna 24–27:

```ts
const HYRAN = "Betala hyran som vanligt. Håll aldrig inne hyran – då riskerar du att förlora lägenheten.";
const avslut = (lank: string) => `Följ ditt ärende här:\n${lank}\n\nVänliga hälsningar\n${brand.namn}`;
const hej = (a: K) => `Hej ${a.kundNamn}!`;
const ARTIKEL = `${brand.url}/artiklar/sa-anmaler-du-en-brist`;
```

och lägg till importen efter `import type { Mejltext } from "./brev";`:

```ts
import { ARTIKEL, HYRAN, avslut, hej } from "./mejldelar";
```

Run: `npx vitest run src/lib/arende/kundmejl.test.ts`
Expected: PASS (ingen ändring i texterna).

- [ ] **Step 2: Skriv testerna för de nya mejlen**

Skapa `src/lib/betalning/mejl.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { exempelArende } from "@/lib/arende/testdata";
import { kronor, kronorSpann } from "@/lib/format";
import {
  kvittoText,
  mejlAterbetalning,
  mejlAterbetalningMisslyckades,
  mejlAtgardadBetald,
  mejlBetalningPaminnelse,
  mejlBetalningslank,
  mejlGranskareKrav,
  mejlGranskareVarning,
  mejlKravSkickat,
  mejlObetaldStangd,
  mejlUtfallJa,
  mejlUtfallNej,
} from "./mejl";

const LANK = "https://halvhyra.se/arende#abc";
const BETALA = "https://halvhyra.se/betala#xyz";
const a = exempelArende({
  status: "atgardad",
  pris: 900,
  prisSatt: "2026-12-01",
  betalaSenast: "2026-12-15",
  betald: "2026-12-02T10:00:00.000Z",
  atgardad: "2026-12-31",
  kravStatus: "skickat",
  kravFran: "2026-12-01",
  kravTill: "2026-12-31",
  kravMin: 900,
  kravMax: 3150,
  kravBelopp: 3150,
  kravSkickad: "2027-01-03",
  garantiSlut: "2027-03-04",
  utfallBelopp: 600,
});

describe("mejl till kunden om betalning", () => {
  const alla = [
    mejlBetalningslank(a, LANK, BETALA),
    mejlBetalningPaminnelse(a, LANK, BETALA),
    mejlObetaldStangd(a, LANK),
    mejlAtgardadBetald(a, LANK),
    mejlKravSkickat(a, LANK),
    mejlUtfallJa(a, LANK),
    mejlUtfallNej(a, LANK),
    mejlAterbetalning(a, 300, "mellanskillnad", LANK),
  ];
  it("har hälsning, ämne och länk till ärendesidan", () => {
    for (const m of alla) {
      expect(m.text.startsWith("Hej Anna Andersson!")).toBe(true);
      expect(m.amne.length).toBeGreaterThan(5);
      expect(m.text).toContain(LANK);
    }
  });
  it("lovar aldrig ett visst utfall och råder aldrig att hålla inne hyran", () => {
    for (const m of alla) {
      expect(m.text).not.toMatch(/garanterar|vi lovar|du får sänkt hyra/i);
      expect(m.text).not.toMatch(/håll inne hyran|hålla inne hyran/i);
    }
  });
  it("betalningslänken har pris utan moms, vad som ingår, garantin och sista dag", () => {
    const m = mejlBetalningslank(a, LANK, BETALA);
    expect(m.amne).toBe("Din anmälan är granskad – pris 900 kr");
    for (const del of [BETALA, "900 kr", "Ingen moms tillkommer.", "uppskattning", "60 dagar", "mellanskillnaden", "15 december 2026", "Håll aldrig inne hyran"]) {
      expect(m.text).toContain(del);
    }
  });
  it("påminnelsen har länken och sista dag", () => {
    const m = mejlBetalningPaminnelse(a, LANK, BETALA);
    expect(m.text).toContain(BETALA);
    expect(m.amne).toContain("15 december 2026");
  });
  it("kravet: belopp, period och garantins sista dag", () => {
    const m = mejlKravSkickat(a, LANK);
    for (const del of [kronor(3150), "1 december 2026", "31 december 2026", "4 mars 2027"]) expect(m.text).toContain(del);
  });
  it("nej nämner hyresnämnden och återbetalningen", () => {
    expect(mejlUtfallNej(a, LANK).text).toMatch(/hyresnämnden/);
    expect(mejlUtfallNej(a, LANK).text).toMatch(/betalar vi tillbaka hela beloppet/);
  });
  it("återbetalningen förklarar orsaken", () => {
    expect(mejlAterbetalning(a, 300, "mellanskillnad", LANK).text).toContain("mellanskillnaden, 300 kr");
    expect(mejlAterbetalning(a, 900, "utgatt", LANK).text).toContain("inom 60 dagar");
    expect(mejlAterbetalning(a, 900, "dubbel", LANK).text).toContain("två gånger");
    expect(mejlAterbetalning(a, 900, "nej", LANK).amne).toBe("Vi betalar tillbaka 900 kr");
  });
});

describe("kvitto", () => {
  it("har belopp, ingen moms, ärende och säljare", () => {
    const k = kvittoText(a, { namn: "TK innovations", adress: "Eskilstuna" });
    for (const del of ["Kvitto", "900 kr", "Ingen moms tillkommer.", "abcde23456", "TK innovations, Eskilstuna"]) expect(k).toContain(del);
  });
  it("utan säljaruppgifter står ingen säljarrad", () => {
    expect(kvittoText(a, null)).not.toContain("Säljare");
  });
});

describe("mejl till ägaren", () => {
  it("kravet att granska har period, spann och länk", () => {
    const m = mejlGranskareKrav({ ...a, kravStatus: "vantar_granskning" }, "https://halvhyra.se/granska#g");
    for (const del of ["Ingenting har skickats", "1 december 2026", "31 december 2026", kronorSpann({ min: 900, max: 3150 }), "https://halvhyra.se/granska#g"]) {
      expect(m.text).toContain(del);
    }
  });
  it("utan spann står högsta tillåtna belopp", () => {
    const m = mejlGranskareKrav({ ...a, kravMin: null, kravMax: null, manadshyra: 9000 }, "x");
    expect(m.text).toContain(`högst ${kronor(9000)}`);
  });
  it("varningen nämner sista dagen och beloppet som betalas tillbaka", () => {
    const m = mejlGranskareVarning(a, "x");
    expect(m.text).toContain("4 mars 2027");
    expect(m.text).toContain("900 kr");
  });
  it("misslyckad återbetalning nämner belopp och ärende", () => {
    const m = mejlAterbetalningMisslyckades(a, 300, "x");
    expect(m.text).toContain("300 kr");
    expect(m.amne).toContain("abcde23456");
  });
});
```

- [ ] **Step 3: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/betalning/mejl.test.ts`
Expected: FAIL – modulen `./mejl` finns inte.

- [ ] **Step 4: Skriv mejlen**

Skapa `src/lib/betalning/mejl.ts`:

```ts
/**
 * Mejl om betalning, krav och återbetalning – till kunden och till ägaren. Bara text.
 * Utkast – se docs/JURIST-TODO.md. Lova aldrig ett visst utfall, råd aldrig att hålla inne hyran.
 */
import { brand } from "@/config/brand";
import type { Mejltext } from "@/lib/arende/brev";
import { ARTIKEL, HYRAN, avslut, hej } from "@/lib/arende/mejldelar";
import type { Arende, Orsak } from "@/lib/arende/status";
import { datumText, kronor, kronorSpann, tidText } from "@/lib/format";
import { kravGranser } from "./pris";

export type Saljare = { namn: string; adress: string };

const INGEN_MOMS = "Ingen moms tillkommer.";
const datum = (d: string | null) => (d ? datumText(d) : "");

type Kund = Pick<
  Arende,
  | "kundNamn"
  | "hyresvardNamn"
  | "kortId"
  | "pris"
  | "betalaSenast"
  | "betald"
  | "atgardad"
  | "kravBelopp"
  | "kravFran"
  | "kravTill"
  | "garantiSlut"
  | "utfallBelopp"
>;

export function kvittoText(a: Pick<Arende, "pris" | "betald" | "kortId">, saljare: Saljare | null): string {
  return [
    "Kvitto",
    `Belopp: ${kronor(a.pris ?? 0)}. ${INGEN_MOMS}`,
    `Betalt: ${a.betald ? tidText(a.betald) : ""}`,
    `Ärende: ${a.kortId}`,
    ...(saljare ? [`Säljare: ${saljare.namn}, ${saljare.adress}`] : []),
  ].join("\n");
}

export function mejlBetalningslank(a: Kund, lank: string, betalaLank: string): Mejltext {
  return {
    amne: `Din anmälan är granskad – pris ${kronor(a.pris ?? 0)}`,
    text: `${hej(a)}

Vi har gått igenom din anmälan till ${a.hyresvardNamn} och kan sköta ärendet åt dig.

Pris: ${kronor(a.pris ?? 0)}. ${INGEN_MOMS}
Priset bygger på ungefär hur mycket hyran kan sänkas under en månad med den här bristen. Det är en uppskattning, ingen garanti.

Det här ingår:
- Vi skickar anmälan till hyresvärden i ditt namn och påminner om svaret dröjer.
- Vi tar emot hyresvärdens svar och mejlar dig när något händer.
- Vi skickar ett krav på hyresnedsättning i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan.

Pengarna tillbaka: säger hyresvärden nej, eller har hyresvärden inte gått med på sänkt hyra inom 60 dagar efter kravet, får du tillbaka hela beloppet. Blir nedsättningen lägre än priset får du tillbaka mellanskillnaden.

Betala här. Länken gäller till och med ${datum(a.betalaSenast)}:
${betalaLank}

Ingenting skickas till hyresvärden förrän du har betalat. Hyran kan sänkas från den dag hyresvärden får anmälan, så betala gärna snart. Vill du inte betala behöver du inte göra något – då stänger vi ärendet.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlBetalningPaminnelse(a: Kund, lank: string, betalaLank: string): Mejltext {
  return {
    amne: `Påminnelse: betala senast ${datum(a.betalaSenast)} så skickar vi din anmälan`,
    text: `${hej(a)}

Du har inte betalat för ärendet om din anmälan till ${a.hyresvardNamn} än. Ingenting har skickats till hyresvärden.

Pris: ${kronor(a.pris ?? 0)}. ${INGEN_MOMS} Länken gäller till och med ${datum(a.betalaSenast)}:
${betalaLank}

Vill du inte betala behöver du inte göra något. Då stänger vi ärendet efter sista dagen.

${avslut(lank)}`,
  };
}

export function mejlObetaldStangd(a: Kund, lank: string): Mejltext {
  return {
    amne: "Ditt ärende är stängt",
    text: `${hej(a)}

Vi fick ingen betalning, så vi har stängt ärendet. Ingenting har skickats till ${a.hyresvardNamn}.

Du kan själv skicka en skriftlig anmälan till hyresvärden. Så gör du: ${ARTIKEL}

Du kan också fylla i en ny anmälan på ${brand.url}/anmal.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlAtgardadBetald(a: Kund, lank: string): Mejltext {
  return {
    amne: "Bristen är åtgärdad – vi tar fram kravet",
    text: `${hej(a)}

Du har markerat att bristen är åtgärdad${a.atgardad ? ` den ${datumText(a.atgardad)}` : ""}.

Har vi inte redan skickat ett krav på hyresnedsättning tar vi fram det nu. Du får ett mejl när kravet är skickat till ${a.hyresvardNamn}.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlKravSkickat(a: Kund, lank: string): Mejltext {
  return {
    amne: `Vi har skickat ett krav på hyresnedsättning till ${a.hyresvardNamn}`,
    text: `${hej(a)}

Vi har skickat ett krav i ditt namn till ${a.hyresvardNamn} på ${kronor(a.kravBelopp ?? 0)} för tiden ${datum(a.kravFran)} till ${datum(a.kravTill)}. Du har fått en kopia. Vi har bett hyresvärden svara skriftligt inom 14 dagar.

Beloppet är en uppskattning. Vi kan inte lova att hyresvärden går med på kravet.

Pengarna tillbaka: har hyresvärden inte gått med på sänkt hyra senast ${datum(a.garantiSlut)} får du tillbaka hela beloppet du betalade.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlUtfallJa(a: Kund, lank: string): Mejltext {
  return {
    amne: "Hyresvärden har gått med på sänkt hyra",
    text: `${hej(a)}

Hyresvärden har gått med på att sänka hyran med ${kronor(a.utfallBelopp ?? 0)}. Kontrollera att nedsättningen syns på din hyresavi.

Blev nedsättningen lägre än priset du betalade betalar vi tillbaka mellanskillnaden. Då får du ett separat mejl.

${avslut(lank)}`,
  };
}

export function mejlUtfallNej(a: Kund, lank: string): Mejltext {
  return {
    amne: "Hyresvärden har inte gått med på sänkt hyra",
    text: `${hej(a)}

Hyresvärden har inte gått med på kravet på hyresnedsättning. Enligt garantin betalar vi tillbaka hela beloppet du betalade. Du får ett separat mejl när pengarna är på väg.

Vill du gå vidare kan du vända dig till hyresnämnden. Läs mer: ${ARTIKEL}

${HYRAN}

${avslut(lank)}`,
  };
}

const ORSAK_TEXT: Record<Orsak, (belopp: string) => string> = {
  nej: (b) => `Hyresvärden har inte gått med på sänkt hyra. Enligt garantin betalar vi tillbaka ${b}.`,
  utgatt: (b) => `Hyresvärden har inte gått med på sänkt hyra inom 60 dagar efter kravet. Enligt garantin betalar vi tillbaka ${b}.`,
  mellanskillnad: (b) => `Nedsättningen blev lägre än priset du betalade, så vi betalar tillbaka mellanskillnaden, ${b}.`,
  manuell: (b) => `Vi har betalat tillbaka ${b} och avslutat ärendet.`,
  dubbel: (b) => `Du betalade två gånger för samma ärende. Vi betalar tillbaka den andra betalningen, ${b}.`,
};

export function mejlAterbetalning(a: Pick<Arende, "kundNamn">, belopp: number, orsak: Orsak, lank: string): Mejltext {
  return {
    amne: `Vi betalar tillbaka ${kronor(belopp)}`,
    text: `${hej(a)}

${ORSAK_TEXT[orsak](kronor(belopp))}

Pengarna kommer tillbaka till samma kort eller konto som du betalade med. Det brukar ta 5–10 bankdagar.

${avslut(lank)}`,
  };
}

type Agare = Pick<
  Arende,
  | "amne"
  | "kortId"
  | "kundNamn"
  | "kundEpost"
  | "hyresvardNamn"
  | "hyresvardEpost"
  | "kravMin"
  | "kravMax"
  | "kravFran"
  | "kravTill"
  | "manadshyra"
  | "garantiSlut"
  | "pris"
>;

/** Till ägaren: ett krav väntar på granskning. Skickas igen var 7:e dag tills kravet är hanterat. */
export function mejlGranskareKrav(a: Agare, lank: string): Mejltext {
  const spann =
    a.kravMin !== null && a.kravMax !== null
      ? `Spann från kalkylatorn: ${kronorSpann({ min: a.kravMin, max: a.kravMax })}`
      : `Spann saknas – skriv beloppet själv (högst ${kronor(kravGranser(a).max)}).`;
  return {
    amne: `Krav att granska: ${a.amne}`,
    text: `Ett krav på hyresnedsättning väntar på din granskning. Ingenting har skickats.

Ärende: ${a.kortId}
Kund: ${a.kundNamn} <${a.kundEpost}>
Hyresvärd: ${a.hyresvardNamn} <${a.hyresvardEpost}>
Period: ${datum(a.kravFran)} till ${datum(a.kravTill)}
${spann}

Granska och skicka kravet här:
${lank}

Garantitiden börjar först när kravet är skickat.`,
  };
}

/** Till ägaren 7 dagar innan garantin går ut. */
export function mejlGranskareVarning(a: Agare, lank: string): Mejltext {
  return {
    amne: `Garantin går ut ${datum(a.garantiSlut)}: ${a.amne}`,
    text: `Garantin för ärende ${a.kortId} (${a.kundNamn}) går ut ${datum(a.garantiSlut)}.

Har hyresvärden gått med på sänkt hyra? Markera det på granskningssidan innan dess. Annars betalas ${kronor(a.pris ?? 0)} tillbaka automatiskt.

${lank}`,
  };
}

export function mejlAterbetalningMisslyckades(a: Pick<Arende, "kortId" | "kundNamn">, belopp: number, lank: string): Mejltext {
  return {
    amne: `Återbetalning misslyckades: ärende ${a.kortId}`,
    text: `En återbetalning på ${kronor(belopp)} till ${a.kundNamn} (ärende ${a.kortId}) misslyckades hos Stripe. Vi försöker igen i morgon.

Händer det igen: kontrollera betalningen i Stripe.

${lank}`,
  };
}
```

- [ ] **Step 5: Kör testerna**

Run: `npx vitest run src/lib/betalning/mejl.test.ts src/lib/arende/kundmejl.test.ts`
Expected: PASS. (Belopp från 1 000 kr skrivs med hårt mellanslag av `Intl.NumberFormat`, därför jämför testerna med `kronor()` och `kronorSpann()`.)

- [ ] **Step 6: Commit**

```bash
git add src/lib/arende/mejldelar.ts src/lib/arende/kundmejl.ts src/lib/betalning/mejl.ts src/lib/betalning/mejl.test.ts
git commit -m "feat(halvhyra): mejl om betalning, krav och återbetalning" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 4: Statusmaskinen – pris, betalning och betalningstid

**Files:**
- Modify: `src/lib/arende/status.ts` (hela filen ersätts i steg 3)
- Test: `src/lib/arende/status.test.ts`

- [ ] **Step 1: Uppdatera befintliga tester till de nya händelserna**

I `src/lib/arende/status.test.ts`:

Ersätt rad 15:

```ts
const kontroll = (a: Arende, idag: string) => nastaSteg(a, { typ: "dagligKontroll", idag });
```

med:

```ts
const kontroll = (a: Arende, idag: string) => nastaSteg(a, { typ: "dagligKontroll", idag, nu: `${idag}T07:00:00.000Z` });
```

Ersätt testet "avslutar ärendet när bristen är åtgärdad" och testet efter det (raderna 111–119):

```ts
  it("avslutar ärendet när bristen är åtgärdad", () => {
    const steg = nastaSteg(skickat(), { typ: "kundenAtgardad", datum: "2026-12-10", manadshyra: 9000 });
    expect(steg?.arende).toMatchObject({ status: "atgardad", atgardad: "2026-12-10", manadshyra: 9000, nastaPaminnelse: null });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "avslutat" }]);
    expect(kontroll(steg!.arende, "2027-01-30")?.atgarder).toEqual([]);
  });
  it("kan inte avsluta innan anmälan är skickad", () => {
    expect(nastaSteg(exempelArende(), { typ: "kundenAtgardad", datum: "2026-12-10", manadshyra: null })).toBeNull();
  });
```

med:

```ts
  it("avslutar ärendet när bristen är åtgärdad", () => {
    const steg = nastaSteg(skickat(), { typ: "kundenAtgardad", datum: "2026-12-10", idag: "2026-12-12" });
    expect(steg?.arende).toMatchObject({ status: "atgardad", atgardad: "2026-12-10", nastaPaminnelse: null, kravStatus: null });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "avslutat" }]);
    expect(kontroll(steg!.arende, "2027-01-30")?.atgarder).toEqual([]);
  });
  it("kan inte avsluta innan anmälan är skickad", () => {
    expect(nastaSteg(exempelArende(), { typ: "kundenAtgardad", datum: "2026-12-10", idag: "2026-12-12" })).toBeNull();
  });
```

Ersätt på rad 157:

```ts
    expect(nastaSteg(a, { typ: "dagligKontroll", idag: "2026-12-30" })?.atgarder).toEqual([]);
```

med:

```ts
    expect(nastaSteg(a, { typ: "dagligKontroll", idag: "2026-12-30", nu: "2026-12-30T07:00:00.000Z" })?.atgarder).toEqual([]);
```

- [ ] **Step 2: Skriv nya tester för pris och betalning**

Lägg till sist i `src/lib/arende/status.test.ts`:

```ts
describe("betalning", () => {
  const granskas = () => exempelArende({ status: "vantar_granskning" });
  const vantarBetalning = () => nastaSteg(granskas(), { typ: "prisSatt", pris: 600, idag: "2026-12-01" })!.arende;

  it("ägaren sätter priset: väntar på betalning i 14 dagar och mejlar länken", () => {
    const steg = nastaSteg(granskas(), { typ: "prisSatt", pris: 600, idag: "2026-12-01" });
    expect(steg?.arende).toMatchObject({ status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2026-12-15", betalPaminnelse: false });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "betalningslank" }]);
  });
  it("priset kan bara sättas på ärenden som väntar på granskning", () => {
    expect(nastaSteg(exempelArende(), { typ: "prisSatt", pris: 600, idag: "2026-12-01" })).toBeNull();
    expect(nastaSteg(vantarBetalning(), { typ: "prisSatt", pris: 700, idag: "2026-12-01" })).toBeNull();
  });
  it("skickar anmälan när betalningen är registrerad", () => {
    const betald = { ...vantarBetalning(), betald: "2026-12-02T10:00:00.000Z" };
    const steg = nastaSteg(betald, { typ: "betald", nu: "2026-12-02T10:00:01.000Z", idag: "2026-12-02" });
    expect(steg?.arende).toMatchObject({ status: "skickad", skickadDatum: "2026-12-02", nastaPaminnelse: "2026-12-09" });
    expect(steg?.atgarder).toEqual([{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }]);
  });
  it("skickar ingenting om betalningen inte är registrerad", () => {
    expect(nastaSteg(vantarBetalning(), { typ: "betald", nu: "x", idag: "2026-12-02" })).toBeNull();
  });
  it("godtar en betalning som kommer efter att ärendet stängts", () => {
    const stangt = { ...vantarBetalning(), status: "obetald" as const, betald: "2026-12-16T10:00:00.000Z" };
    expect(nastaSteg(stangt, { typ: "betald", nu: "x", idag: "2026-12-16" })?.arende.status).toBe("skickad");
  });
  it("påminner kunden dag 7, en gång", () => {
    expect(kontroll(vantarBetalning(), "2026-12-07")?.atgarder).toEqual([]);
    const dag8 = kontroll(vantarBetalning(), "2026-12-08")!;
    expect(dag8.arende.betalPaminnelse).toBe(true);
    expect(dag8.atgarder).toEqual([{ typ: "mejlaKund", mejl: "betalningPaminnelse" }]);
    expect(kontroll(dag8.arende, "2026-12-09")?.atgarder).toEqual([]);
  });
  it("stänger ärendet dagen efter sista betalningsdag, utan att skicka något", () => {
    expect(kontroll({ ...vantarBetalning(), betalPaminnelse: true }, "2026-12-15")?.atgarder).toEqual([]);
    const stangt = kontroll({ ...vantarBetalning(), betalPaminnelse: true }, "2026-12-16")!;
    expect(stangt.arende.status).toBe("obetald");
    expect(stangt.atgarder).toEqual([{ typ: "mejlaKund", mejl: "obetaldStangd" }]);
    expect(kontroll(stangt.arende, "2026-12-30")?.atgarder).toEqual([]);
  });
  it("försöker skicka igen om ärendet är betalt men anmälan inte gick iväg", () => {
    const betaldEjSkickad = { ...vantarBetalning(), betald: "2026-12-02T10:00:00.000Z" };
    const steg = kontroll(betaldEjSkickad, "2026-12-03");
    expect(steg?.arende.status).toBe("skickad");
    expect(steg?.atgarder).toEqual([{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }]);
  });
});
```

- [ ] **Step 3: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/arende/status.test.ts`
Expected: FAIL – typfel/okända händelser (`prisSatt`, `betald`) och fel antal argument.

- [ ] **Step 4: Skriv den nya statusmaskinen (hela filen)**

Ersätt hela innehållet i `src/lib/arende/status.ts` med följande. Det innehåller även kravet, utfallet och garantin, som testas i Task 5.

```ts
/**
 * Ärendets logik: vad som händer när något inträffar. Ren funktion – inga anrop och ingen klocka.
 * Anroparen sparar det nya ärendet och utför åtgärderna (se motor.ts).
 * Betalning: se docs/superpowers/specs/2026-11-30-betalning-design.md
 */
import type { BristId } from "@/data/procentsatser";
import { kravGranser, kravSpann } from "@/lib/betalning/pris";

export const PAMINNELSE_EFTER_DAGAR = 7;
/** Dagar efter anmälan då vi frågar kunden om bristen är åtgärdad. */
export const KUNDFRAGA_DAGAR = [14, 30] as const;
export const BETALA_INOM_DAGAR = 14;
export const BETALPAMINNELSE_DAG = 7;
/** Senast så här många dagar efter anmälan tas kravet fram, för tiden fram till dess. */
export const KRAV_SENAST_DAGAR = 45;
/** Väntar ett krav på ägarens granskning påminns ägaren med det här intervallet. */
export const KRAVPAMINNELSE_DAGAR = 7;
export const GARANTI_DAGAR = 60;
export const GARANTI_VARNING_DAGAR = 7;

/**
 * vantar_granskning och avvisad används bara när ägaren granskar ärenden innan de skickas (GRANSKARE_EPOST).
 * vantar_betalning, obetald och avbruten används bara när betalning är på.
 */
export type ArendeStatus =
  | "vantar_bekraftelse"
  | "vantar_granskning"
  | "avvisad"
  | "vantar_betalning"
  | "obetald"
  | "skickad"
  | "besvarad"
  | "atgardad"
  | "avbruten";

export type KravStatus = "vantar_granskning" | "skickat";
export type Utfall = "ja" | "nej" | "utgatt";
/** Varför pengar betalas tillbaka. "dubbel" = kunden betalade två gånger. */
export type Orsak = "nej" | "utgatt" | "mellanskillnad" | "manuell" | "dubbel";

export type Arende = {
  id: string;
  /** Slumpad del av ärendets e-postadress, arende-<kortId>@… Går inte att gissa. */
  kortId: string;
  status: ArendeStatus;
  /** SHA-256 av token i bekräftelselänken. Själva token sparas aldrig. */
  bekraftaHash: string;
  bekraftaGiltigTill: string;
  kundNamn: string;
  kundEpost: string;
  kundTelefon: string | null;
  gatuadress: string;
  postnummer: string;
  ort: string;
  lagenhetsnummer: string;
  hyresvardNamn: string;
  hyresvardEpost: string;
  brist: BristId;
  temperatur: number | null;
  /** ÅÅÅÅ-MM-DD */
  sedan: string;
  beskrivningKund: string;
  beskrivningAi: string | null;
  /** Brevet kunden godkände. Ändras aldrig. */
  amne: string;
  brevtext: string;
  brevSha256: string;
  uppdragVersion: string;
  skapad: string;
  skickad: string | null;
  /** Svensk dag då anmälan skickades, ÅÅÅÅ-MM-DD. */
  skickadDatum: string | null;
  paminnelser: number;
  nastaPaminnelse: string | null;
  ingetSvarMeddelat: boolean;
  kundfragor: number;
  atgardad: string | null;
  /** Månadshyra i hela kronor. Obligatorisk i /anmal sedan 2026-11-30, null i äldre ärenden. */
  manadshyra: number | null;
  /** Ägarens förklaring till kunden när ärendet avvisas. */
  avvisadOrsak: string | null;
  /** Priset ägaren satte, i kronor (195–5 000). */
  pris: number | null;
  /** Svensk dag då betalningslänken skickades, ÅÅÅÅ-MM-DD. */
  prisSatt: string | null;
  /** Sista dagen länken gäller (prisSatt + 14). */
  betalaSenast: string | null;
  betalPaminnelse: boolean;
  /** När Stripe bekräftade betalningen (ISO-tid). Null = inte betalt. */
  betald: string | null;
  kravStatus: KravStatus | null;
  /** Dagen kravet togs fram. Påminnelserna till ägaren räknas härifrån. */
  kravBegart: string | null;
  kravFran: string | null;
  kravTill: string | null;
  /** Spannet från kalkylatorn. Null när spann saknas (yta eller kyla på 20 °C eller mer). */
  kravMin: number | null;
  kravMax: number | null;
  kravBelopp: number | null;
  kravSkickad: string | null;
  /** kravSkickad + 60. Har inget ja markerats då betalas allt tillbaka. */
  garantiSlut: string | null;
  garantiVarnad: boolean;
  utfall: Utfall | null;
  /** Beviljad nedsättning i kronor (vid ja). */
  utfallBelopp: number | null;
  utfallDatum: string | null;
};

export type KundMejl =
  | "granskas"
  | "avvisad"
  | "skickad"
  | "paminnelse1"
  | "paminnelse2"
  | "ingetSvar"
  | "arAtgardad"
  | "avslutat"
  | "betalningslank"
  | "betalningPaminnelse"
  | "obetaldStangd"
  | "atgardadBetald"
  | "kravSkickat"
  | "utfallJa"
  | "utfallNej";

export type Handelse =
  /** granskning: ägaren vill gå igenom ärendet innan det skickas till hyresvärden. */
  | { typ: "bekraftad"; nu: string; idag: string; granskning: boolean }
  | { typ: "godkand"; nu: string; idag: string }
  | { typ: "avvisad"; orsak: string }
  | { typ: "prisSatt"; pris: number; idag: string }
  /** Betalningen är redan registrerad (betald satt). Händelsen skickar anmälan. */
  | { typ: "betald"; nu: string; idag: string }
  | { typ: "hyresvardSvarade"; meddelandeId: string }
  | { typ: "kundenSvarade"; text: string }
  | { typ: "kundenAtgardad"; datum: string; idag: string }
  | { typ: "kravBegart"; idag: string }
  | { typ: "kravGodkant"; belopp: number; idag: string }
  | { typ: "utfallMarkerat"; ja: boolean; belopp: number | null; idag: string }
  | { typ: "allaPengarTillbaka" }
  | { typ: "dagligKontroll"; idag: string; nu: string };

export type Atgard =
  | { typ: "skickaAnmalan" }
  | { typ: "skickaPaminnelse"; nummer: 1 | 2 }
  | { typ: "skickaKundsvar"; text: string }
  | { typ: "skickaKrav" }
  | { typ: "mejlaGranskare" }
  | { typ: "mejlaGranskareKrav" }
  | { typ: "mejlaGranskareVarning" }
  | { typ: "mejlaKund"; mejl: KundMejl }
  | { typ: "mejlaKundOmSvar"; meddelandeId: string }
  | { typ: "aterbetala"; orsak: Exclude<Orsak, "dubbel">; belopp: number | "resten" };

export type Steg = { arende: Arende; atgarder: Atgard[] };

const OPPEN: readonly ArendeStatus[] = ["skickad", "besvarad"];
/** Anmälan har gått till hyresvärden. */
const SKICKAD: readonly ArendeStatus[] = ["skickad", "besvarad", "atgardad"];

export const arBetald = (a: Pick<Arende, "betald">) => a.betald !== null;

export function plusDagar(datum: string, dagar: number): string {
  const d = new Date(`${datum}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dagar);
  return d.toISOString().slice(0, 10);
}

export function dagarMellan(fran: string, till: string): number {
  return Math.round((Date.parse(`${till}T00:00:00Z`) - Date.parse(`${fran}T00:00:00Z`)) / 86_400_000);
}

/** Kunden kan svara hyresvärden medan ärendet är öppet, och i betalda ärenden tills utfallet är markerat. */
export function kanSvara(a: Arende): boolean {
  return OPPEN.includes(a.status) || (a.status === "atgardad" && arBetald(a) && a.utfall === null);
}

/** Ett krav kan tas fram en gång per betalt ärende, efter att anmälan skickats och innan utfallet är markerat. */
export function kanBegaraKrav(a: Arende): boolean {
  return arBetald(a) && a.kravStatus === null && a.utfall === null && SKICKAD.includes(a.status) && a.skickadDatum !== null;
}

/** Null betyder att händelsen inte är tillåten i ärendets läge. */
export function nastaSteg(a: Arende, h: Handelse): Steg | null {
  switch (h.typ) {
    case "bekraftad":
      if (a.status !== "vantar_bekraftelse") return null;
      if (h.granskning) {
        return {
          arende: { ...a, status: "vantar_granskning" },
          atgarder: [{ typ: "mejlaGranskare" }, { typ: "mejlaKund", mejl: "granskas" }],
        };
      }
      return skicka(a, h.nu, h.idag);
    case "godkand":
      if (a.status !== "vantar_granskning") return null;
      return skicka(a, h.nu, h.idag);
    case "avvisad":
      if (a.status !== "vantar_granskning") return null;
      return { arende: { ...a, status: "avvisad", avvisadOrsak: h.orsak }, atgarder: [{ typ: "mejlaKund", mejl: "avvisad" }] };
    case "prisSatt":
      if (a.status !== "vantar_granskning") return null;
      return {
        arende: {
          ...a,
          status: "vantar_betalning",
          pris: h.pris,
          prisSatt: h.idag,
          betalaSenast: plusDagar(h.idag, BETALA_INOM_DAGAR),
          betalPaminnelse: false,
        },
        atgarder: [{ typ: "mejlaKund", mejl: "betalningslank" }],
      };
    case "betald":
      if (!arBetald(a) || (a.status !== "vantar_betalning" && a.status !== "obetald")) return null;
      return skicka(a, h.nu, h.idag);
    case "hyresvardSvarade":
      if (!SKICKAD.includes(a.status)) return null;
      return {
        arende: a.status === "atgardad" ? a : { ...a, status: "besvarad", nastaPaminnelse: null },
        atgarder: [{ typ: "mejlaKundOmSvar", meddelandeId: h.meddelandeId }],
      };
    case "kundenSvarade":
      if (!kanSvara(a)) return null;
      return { arende: a, atgarder: [{ typ: "skickaKundsvar", text: h.text }] };
    case "kundenAtgardad": {
      if (!OPPEN.includes(a.status)) return null;
      const atgardat: Arende = { ...a, status: "atgardad", atgardad: h.datum, nastaPaminnelse: null };
      if (!arBetald(a)) return { arende: atgardat, atgarder: [{ typ: "mejlaKund", mejl: "avslutat" }] };
      const krav = kanBegaraKrav(atgardat) ? begarKrav(atgardat, h.idag) : { arende: atgardat, atgarder: [] };
      return { arende: krav.arende, atgarder: [{ typ: "mejlaKund", mejl: "atgardadBetald" }, ...krav.atgarder] };
    }
    case "kravBegart":
      if (!kanBegaraKrav(a)) return null;
      return begarKrav(a, h.idag);
    case "kravGodkant": {
      if (a.kravStatus !== "vantar_granskning" || a.utfall !== null || a.status === "avbruten") return null;
      const g = kravGranser(a);
      if (!Number.isInteger(h.belopp) || h.belopp < g.min || h.belopp > g.max) return null;
      return {
        arende: {
          ...a,
          kravStatus: "skickat",
          kravBelopp: h.belopp,
          kravSkickad: h.idag,
          garantiSlut: plusDagar(h.idag, GARANTI_DAGAR),
          garantiVarnad: false,
        },
        atgarder: [{ typ: "skickaKrav" }, { typ: "mejlaKund", mejl: "kravSkickat" }],
      };
    }
    case "utfallMarkerat": {
      if (!arBetald(a) || a.utfall !== null || !SKICKAD.includes(a.status)) return null;
      if (!h.ja) {
        return {
          arende: { ...a, utfall: "nej", utfallDatum: h.idag },
          atgarder: [{ typ: "mejlaKund", mejl: "utfallNej" }, { typ: "aterbetala", orsak: "nej", belopp: "resten" }],
        };
      }
      if (h.belopp === null || !Number.isInteger(h.belopp) || h.belopp < 1) return null;
      const atgarder: Atgard[] = [{ typ: "mejlaKund", mejl: "utfallJa" }];
      if (a.pris !== null && h.belopp < a.pris) {
        atgarder.push({ typ: "aterbetala", orsak: "mellanskillnad", belopp: a.pris - h.belopp });
      }
      return { arende: { ...a, utfall: "ja", utfallBelopp: h.belopp, utfallDatum: h.idag }, atgarder };
    }
    case "allaPengarTillbaka":
      if (!arBetald(a) || a.status === "avbruten") return null;
      return {
        arende: { ...a, status: "avbruten", nastaPaminnelse: null },
        atgarder: [{ typ: "aterbetala", orsak: "manuell", belopp: "resten" }],
      };
    case "dagligKontroll":
      return dagligKontroll(a, h.idag, h.nu);
  }
}

function skicka(a: Arende, nu: string, idag: string): Steg {
  return {
    arende: {
      ...a,
      status: "skickad",
      skickad: nu,
      skickadDatum: idag,
      nastaPaminnelse: plusDagar(idag, PAMINNELSE_EFTER_DAGAR),
    },
    atgarder: [{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }],
  };
}

/** Kravet gäller från anmälan till åtgärdsdagen, eller till i dag om bristen finns kvar. */
function begarKrav(a: Arende, idag: string): Steg {
  const fran = a.skickadDatum as string;
  const till = a.atgardad ?? idag;
  const spann = kravSpann(a, fran, till);
  return {
    arende: {
      ...a,
      kravStatus: "vantar_granskning",
      kravBegart: idag,
      kravFran: fran,
      kravTill: till,
      kravMin: spann?.min ?? null,
      kravMax: spann?.max ?? null,
    },
    atgarder: [{ typ: "mejlaGranskareKrav" }],
  };
}

function dagligKontroll(a: Arende, idag: string, nu: string): Steg {
  if (a.status === "vantar_betalning" || a.status === "obetald") {
    // Betalt men anmälan gick inte iväg (till exempel fel hos Resend): försök igen.
    if (arBetald(a)) return skicka(a, nu, idag);
    return a.status === "vantar_betalning" ? betalningsKontroll(a, idag) : { arende: a, atgarder: [] };
  }
  const steg = paminnelserOchFragor(a, idag);
  return arBetald(steg.arende) ? kravOchGaranti(steg, idag) : steg;
}

function betalningsKontroll(a: Arende, idag: string): Steg {
  if (a.betalaSenast && idag > a.betalaSenast) {
    return { arende: { ...a, status: "obetald" }, atgarder: [{ typ: "mejlaKund", mejl: "obetaldStangd" }] };
  }
  if (!a.betalPaminnelse && a.prisSatt && idag >= plusDagar(a.prisSatt, BETALPAMINNELSE_DAG)) {
    return { arende: { ...a, betalPaminnelse: true }, atgarder: [{ typ: "mejlaKund", mejl: "betalningPaminnelse" }] };
  }
  return { arende: a, atgarder: [] };
}

function paminnelserOchFragor(a: Arende, idag: string): Steg {
  const skickadDatum = a.skickadDatum;
  if (!OPPEN.includes(a.status) || !skickadDatum) return { arende: a, atgarder: [] };
  let arende = a;
  const atgarder: Atgard[] = [];

  if (arende.status === "skickad" && arende.nastaPaminnelse && idag >= arende.nastaPaminnelse) {
    if (arende.paminnelser < 2) {
      const nummer = (arende.paminnelser + 1) as 1 | 2;
      arende = { ...arende, paminnelser: nummer, nastaPaminnelse: plusDagar(idag, PAMINNELSE_EFTER_DAGAR) };
      atgarder.push(
        { typ: "skickaPaminnelse", nummer },
        { typ: "mejlaKund", mejl: nummer === 1 ? "paminnelse1" : "paminnelse2" },
      );
    } else if (!arende.ingetSvarMeddelat) {
      arende = { ...arende, ingetSvarMeddelat: true, nastaPaminnelse: null };
      atgarder.push({ typ: "mejlaKund", mejl: "ingetSvar" });
    }
  }

  const fragaDag = KUNDFRAGA_DAGAR[arende.kundfragor];
  if (fragaDag !== undefined && dagarMellan(skickadDatum, idag) >= fragaDag) {
    arende = { ...arende, kundfragor: arende.kundfragor + 1 };
    atgarder.push({ typ: "mejlaKund", mejl: "arAtgardad" });
  }
  return { arende, atgarder };
}

/** Betalda ärenden: kravet senast dag 45, påminnelser till ägaren, varning dag 53 och garantin dag 60. */
function kravOchGaranti(steg: Steg, idag: string): Steg {
  const a = steg.arende;
  if (a.status === "avbruten" || a.utfall !== null) return steg;
  const med = (arende: Arende, ...atgarder: Atgard[]): Steg => ({ arende, atgarder: [...steg.atgarder, ...atgarder] });

  if (kanBegaraKrav(a) && OPPEN.includes(a.status) && dagarMellan(a.skickadDatum as string, idag) >= KRAV_SENAST_DAGAR) {
    const krav = begarKrav(a, idag);
    return med(krav.arende, ...krav.atgarder);
  }
  if (a.kravStatus === "vantar_granskning" && a.kravBegart) {
    const dagar = dagarMellan(a.kravBegart, idag);
    if (dagar > 0 && dagar % KRAVPAMINNELSE_DAGAR === 0) return med(a, { typ: "mejlaGranskareKrav" });
  }
  if (a.kravStatus === "skickat" && a.garantiSlut) {
    if (idag >= a.garantiSlut) {
      return med({ ...a, utfall: "utgatt", utfallDatum: idag }, { typ: "aterbetala", orsak: "utgatt", belopp: "resten" });
    }
    if (!a.garantiVarnad && idag >= plusDagar(a.garantiSlut, -GARANTI_VARNING_DAGAR)) {
      return med({ ...a, garantiVarnad: true }, { typ: "mejlaGranskareVarning" });
    }
  }
  return steg;
}
```

- [ ] **Step 5: Kör testerna**

Run: `npx vitest run src/lib/arende/status.test.ts`
Expected: PASS (alla gamla tester plus 8 nya).

- [ ] **Step 6: Typkontroll**

Run: `npm run typecheck`
Expected: fel i `src/lib/arende/kundmejl.ts` (switchen saknar de nya mejlen), `src/app/api/arende/sida/route.ts` (kundenAtgardad tar inte längre `manadshyra`) och `src/app/api/cron/dagligen/route.ts` (dagligKontroll saknar `nu`). Rätta dem nu, så att typkontrollen är grön.

I `src/lib/arende/kundmejl.ts`, lägg till importen (efter importen av `./brev`):

```ts
import {
  kvittoText,
  mejlAtgardadBetald,
  mejlBetalningPaminnelse,
  mejlBetalningslank,
  mejlKravSkickat,
  mejlObetaldStangd,
  mejlUtfallJa,
  mejlUtfallNej,
  type Saljare,
} from "@/lib/betalning/mejl";
```

Ersätt funktionen `kundMejl` med:

```ts
/** Länkar och uppgifter som bara behövs i mejlen om betalning. */
export type MejlExtra = { betalaLank: string; saljare: Saljare | null };

export function kundMejl(typ: KundMejl, a: K, lank: string, idag: string, extra: MejlExtra = { betalaLank: "", saljare: null }): Mejltext {
  switch (typ) {
    case "granskas":
      return mejlGranskas(a, lank);
    case "avvisad":
      return mejlAvvisad(a, lank);
    case "skickad":
      return mejlSkickad(a, lank, extra.saljare);
    case "paminnelse1":
      return mejlPaminnelse(a, 1, lank);
    case "paminnelse2":
      return mejlPaminnelse(a, 2, lank);
    case "ingetSvar":
      return mejlIngetSvar(a, lank);
    case "arAtgardad":
      return mejlArAtgardad(a, lank);
    case "avslutat":
      return mejlAvslutat(a, lank, idag);
    case "betalningslank":
      return mejlBetalningslank(a, lank, extra.betalaLank);
    case "betalningPaminnelse":
      return mejlBetalningPaminnelse(a, lank, extra.betalaLank);
    case "obetaldStangd":
      return mejlObetaldStangd(a, lank);
    case "atgardadBetald":
      return mejlAtgardadBetald(a, lank);
    case "kravSkickat":
      return mejlKravSkickat(a, lank);
    case "utfallJa":
      return mejlUtfallJa(a, lank);
    case "utfallNej":
      return mejlUtfallNej(a, lank);
  }
}
```

Utöka typen `K` överst i filen så att den även tar med fälten de nya mejlen behöver. Ersätt:

```ts
  | "manadshyra"
  | "avvisadOrsak"
>;
```

med:

```ts
  | "manadshyra"
  | "avvisadOrsak"
  | "kortId"
  | "pris"
  | "betalaSenast"
  | "betald"
  | "kravBelopp"
  | "kravFran"
  | "kravTill"
  | "garantiSlut"
  | "utfallBelopp"
>;
```

Ersätt `mejlSkickad` med en version som lägger till kvittot när ärendet är betalt:

```ts
export function mejlSkickad(a: K, lank: string, saljare: Saljare | null = null): Mejltext {
  const kvitto = a.betald && a.pris !== null ? `\n${kvittoText(a, saljare)}\n` : "";
  return {
    amne: `Din anmälan är skickad till ${a.hyresvardNamn}`,
    text: `${hej(a)}

Vi skickade din anmälan till ${a.hyresvardNamn} (${a.hyresvardEpost})${a.skickad ? ` ${tidText(a.skickad)}` : ""}. Du har fått en kopia. Spara den – den visar vilken dag hyresvärden fick veta om bristen.

När hyresvärden svarar får du ett mejl från oss. Svarar hyresvärden inte inom 7 dagar skickar vi en påminnelse.
${kvitto}
${HYRAN}

${avslut(lank)}`,
  };
}
```

Kör `npx vitest run src/lib/arende/kundmejl.test.ts` och se att de gamla mejltesterna fortfarande är gröna (obetalda ärenden får inget kvitto).

Rätta sedan de två API-vägarna:

I `src/app/api/arende/sida/route.ts`, ersätt:

```ts
      const efter = await hantera(t, a, { typ: "kundenAtgardad", datum: v.datum, manadshyra: v.manadshyra }, bas);
```

med:

```ts
      const efter = await hantera(t, a, { typ: "kundenAtgardad", datum: v.datum, idag }, bas);
```

I `src/app/api/cron/dagligen/route.ts`, ersätt:

```ts
      await hantera(t, a, { typ: "dagligKontroll", idag }, brand.url);
```

med:

```ts
      await hantera(t, a, { typ: "dagligKontroll", idag, nu: nu.toISOString() }, brand.url);
```

Run: `npm run typecheck && npm test`
Expected: inga typfel, alla tester gröna.

- [ ] **Step 7: Commit**

```bash
git add src/lib/arende/status.ts src/lib/arende/status.test.ts src/lib/arende/kundmejl.ts src/app/api/arende/sida/route.ts src/app/api/cron/dagligen/route.ts
git commit -m "feat(halvhyra): statusmaskinen kan ta betalt, kräva och betala tillbaka" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Statusmaskinen – krav, utfall och garanti (tester)

Koden skrevs i Task 4. Här testas den.

**Files:**
- Test: `src/lib/arende/status.test.ts`

- [ ] **Step 1: Skriv testerna**

Lägg till sist i `src/lib/arende/status.test.ts`:

```ts
describe("krav, utfall och garanti", () => {
  // Betalt ärende, anmälan skickad 1 december, hyra 9 000 kr, buller (10–35 %).
  const betalt = (over: Partial<Arende> = {}) =>
    skickat({ brist: "buller", temperatur: null, manadshyra: 9000, pris: 900, betald: "2026-12-01T08:00:00.000Z", ...over });

  it("åtgärdat betalt ärende: tar fram kravet och mejlar ägaren", () => {
    const steg = nastaSteg(betalt(), { typ: "kundenAtgardad", datum: "2026-12-31", idag: "2027-01-02" });
    expect(steg?.arende).toMatchObject({
      status: "atgardad",
      atgardad: "2026-12-31",
      kravStatus: "vantar_granskning",
      kravBegart: "2027-01-02",
      kravFran: "2026-12-01",
      kravTill: "2026-12-31",
      kravMin: 900,
      kravMax: 3150,
    });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "atgardadBetald" }, { typ: "mejlaGranskareKrav" }]);
  });
  it("kunden kan begära krav för tiden hittills, en gång", () => {
    const steg = nastaSteg(betalt(), { typ: "kravBegart", idag: "2026-12-31" });
    expect(steg?.arende).toMatchObject({ kravStatus: "vantar_granskning", kravFran: "2026-12-01", kravTill: "2026-12-31" });
    expect(nastaSteg(steg!.arende, { typ: "kravBegart", idag: "2027-01-05" })).toBeNull();
  });
  it("obetalda ärenden får inget krav", () => {
    expect(nastaSteg(skickat(), { typ: "kravBegart", idag: "2026-12-31" })).toBeNull();
  });
  it("tar fram kravet automatiskt 45 dagar efter anmälan", () => {
    const a = betalt({ status: "besvarad", nastaPaminnelse: null, kundfragor: 2 });
    expect(kontroll(a, "2027-01-14")?.atgarder).toEqual([]);
    const dag45 = kontroll(a, "2027-01-15")!;
    expect(dag45.arende).toMatchObject({ kravStatus: "vantar_granskning", kravTill: "2027-01-15" });
    expect(dag45.atgarder).toEqual([{ typ: "mejlaGranskareKrav" }]);
  });
  it("påminner ägaren var 7:e dag om ett krav som väntar", () => {
    const a = betalt({ status: "besvarad", nastaPaminnelse: null, kundfragor: 2, kravStatus: "vantar_granskning", kravBegart: "2027-01-02", kravFran: "2026-12-01", kravTill: "2026-12-31", kravMin: 900, kravMax: 3150 });
    expect(kontroll(a, "2027-01-08")?.atgarder).toEqual([]);
    expect(kontroll(a, "2027-01-09")?.atgarder).toEqual([{ typ: "mejlaGranskareKrav" }]);
    expect(kontroll(a, "2027-01-16")?.atgarder).toEqual([{ typ: "mejlaGranskareKrav" }]);
  });
  it("ägaren skickar kravet inom gränserna, och garantin börjar", () => {
    const a = betalt({ status: "atgardad", atgardad: "2026-12-31", kravStatus: "vantar_granskning", kravBegart: "2027-01-02", kravFran: "2026-12-01", kravTill: "2026-12-31", kravMin: 900, kravMax: 3150 });
    expect(nastaSteg(a, { typ: "kravGodkant", belopp: 3151, idag: "2027-01-03" })).toBeNull();
    expect(nastaSteg(a, { typ: "kravGodkant", belopp: 899, idag: "2027-01-03" })).toBeNull();
    const steg = nastaSteg(a, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-03" });
    expect(steg?.arende).toMatchObject({ kravStatus: "skickat", kravBelopp: 3150, kravSkickad: "2027-01-03", garantiSlut: "2027-03-04", garantiVarnad: false });
    expect(steg?.atgarder).toEqual([{ typ: "skickaKrav" }, { typ: "mejlaKund", mejl: "kravSkickat" }]);
  });
  const kravSkickat = () =>
    betalt({ status: "atgardad", atgardad: "2026-12-31", kravStatus: "skickat", kravBelopp: 3150, kravSkickad: "2027-01-03", garantiSlut: "2027-03-04" });

  it("varnar ägaren 7 dagar innan garantin går ut, en gång", () => {
    expect(kontroll(kravSkickat(), "2027-02-24")?.atgarder).toEqual([]);
    const varnad = kontroll(kravSkickat(), "2027-02-25")!;
    expect(varnad.arende.garantiVarnad).toBe(true);
    expect(varnad.atgarder).toEqual([{ typ: "mejlaGranskareVarning" }]);
    expect(kontroll(varnad.arende, "2027-02-26")?.atgarder).toEqual([]);
  });
  it("betalar tillbaka allt när garantin gått ut utan markering", () => {
    const steg = kontroll({ ...kravSkickat(), garantiVarnad: true }, "2027-03-04")!;
    expect(steg.arende).toMatchObject({ utfall: "utgatt", utfallDatum: "2027-03-04" });
    expect(steg.atgarder).toEqual([{ typ: "aterbetala", orsak: "utgatt", belopp: "resten" }]);
    expect(kontroll(steg.arende, "2027-03-05")?.atgarder).toEqual([]);
  });
  it("nej: hela beloppet tillbaka", () => {
    const steg = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" });
    expect(steg?.arende).toMatchObject({ utfall: "nej", utfallDatum: "2027-01-20" });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "utfallNej" }, { typ: "aterbetala", orsak: "nej", belopp: "resten" }]);
  });
  it("ja med lägre belopp än priset: mellanskillnaden tillbaka", () => {
    const steg = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: true, belopp: 600, idag: "2027-01-20" });
    expect(steg?.arende).toMatchObject({ utfall: "ja", utfallBelopp: 600 });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "utfallJa" }, { typ: "aterbetala", orsak: "mellanskillnad", belopp: 300 }]);
  });
  it("ja med minst priset: inget tillbaka", () => {
    expect(nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: true, belopp: 900, idag: "2027-01-20" })?.atgarder).toEqual([
      { typ: "mejlaKund", mejl: "utfallJa" },
    ]);
  });
  it("utfallet kan markeras innan kravet skickats, och stoppar då kravet och påminnelserna", () => {
    const vantar = betalt({ status: "besvarad", kravStatus: "vantar_granskning", kravBegart: "2027-01-02", kravFran: "2026-12-01", kravTill: "2026-12-31", kravMin: 900, kravMax: 3150 });
    const ja = nastaSteg(vantar, { typ: "utfallMarkerat", ja: true, belopp: 2000, idag: "2027-01-05" })!.arende;
    expect(nastaSteg(ja, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-06" })).toBeNull();
    expect(kontroll(ja, "2027-01-09")?.atgarder.some((x) => x.typ === "mejlaGranskareKrav")).toBe(false);
  });
  it("utfallet kan bara markeras en gång och bara i betalda ärenden", () => {
    const nej = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" })!.arende;
    expect(nastaSteg(nej, { typ: "utfallMarkerat", ja: true, belopp: 900, idag: "2027-01-21" })).toBeNull();
    expect(nastaSteg(skickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" })).toBeNull();
    expect(nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: true, belopp: null, idag: "2027-01-20" })).toBeNull();
  });
  it("betala tillbaka allt: avbryter ärendet och stoppar allt annat", () => {
    const steg = nastaSteg(kravSkickat(), { typ: "allaPengarTillbaka" });
    expect(steg?.arende.status).toBe("avbruten");
    expect(steg?.atgarder).toEqual([{ typ: "aterbetala", orsak: "manuell", belopp: "resten" }]);
    expect(nastaSteg(steg!.arende, { typ: "allaPengarTillbaka" })).toBeNull();
    expect(nastaSteg(steg!.arende, { typ: "kundenSvarade", text: "Hej" })).toBeNull();
    expect(kontroll(steg!.arende, "2027-03-10")?.atgarder).toEqual([]);
  });
  it("kunden kan svara hyresvärden i ett betalt åtgärdat ärende tills utfallet är markerat", () => {
    expect(nastaSteg(kravSkickat(), { typ: "kundenSvarade", text: "Hej" })?.atgarder).toEqual([{ typ: "skickaKundsvar", text: "Hej" }]);
    const nej = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" })!.arende;
    expect(nastaSteg(nej, { typ: "kundenSvarade", text: "Hej" })).toBeNull();
  });
});
```

- [ ] **Step 2: Kör testerna**

Run: `npx vitest run src/lib/arende/status.test.ts`
Expected: PASS. Om ett test misslyckas: rätta koden i `status.ts` så att den följer specen (inte testet), om inte testet räknar fel. Kontrollera datum med `plusDagar`: 2027-01-03 + 60 = 2027-03-04, 2027-03-04 − 7 = 2027-02-25, 2026-12-01 + 45 = 2027-01-15.

- [ ] **Step 3: Commit**

```bash
git add src/lib/arende/status.test.ts
git commit -m "test(halvhyra): krav, utfall och garanti i statusmaskinen" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 6: Kravbrevet

**Files:**
- Modify: `src/lib/arende/brev.ts` (ny funktion sist i filen)
- Test: `src/lib/arende/brev.test.ts`

- [ ] **Step 1: Skriv testerna**

I `src/lib/arende/brev.test.ts`, ändra importen på rad 2 till:

```ts
import { skapaBekraftelse, skapaBrev, skapaKrav, skapaKundsvar, skapaPaminnelse } from "./brev";
```

och lägg till sist i filen:

```ts
describe("skapaKrav", () => {
  const a = exempelArende({
    status: "atgardad",
    skickadDatum: "2026-12-01",
    atgardad: "2026-12-31",
    kravFran: "2026-12-01",
    kravTill: "2026-12-31",
    kravBelopp: 3150,
    kravSkickad: "2027-01-03",
  });
  const krav = skapaKrav(a);

  it("har ett ämne med brist, adress och lägenhetsnummer", () => {
    expect(krav.amne).toBe("Krav på hyresnedsättning: Kallt i lägenheten – Storgatan 12, lgh 1102");
  });
  it("säger när bristen anmäldes och åtgärdades, belopp, period och sista svarsdag", () => {
    expect(krav.text).toContain("Den 1 december 2026 anmälde jag en brist i min lägenhet: Kallt i lägenheten.");
    expect(krav.text).toContain("Bristen åtgärdades den 31 december 2026.");
    expect(krav.text).toMatch(/Jag begär nedsättning av hyran med 3\s150 kr för tiden 1 december 2026 till och med 31 december 2026\./);
    expect(krav.text).toContain("senast 17 januari 2027");
    expect(krav.text).toContain("Till Exempelbostäder AB");
    expect(krav.text).toContain("Vänliga hälsningar\nAnna Andersson");
  });
  it("säger att bristen finns kvar när den inte är åtgärdad", () => {
    expect(skapaKrav({ ...a, atgardad: null }).text).toContain("Bristen finns fortfarande kvar.");
  });
  it("nämner bara 12 kap. 11 § jordabalken och aldrig att hålla inne hyran", () => {
    expect(krav.text).toContain("12 kap. 11 § jordabalken");
    expect(krav.text.match(/§/g)).toHaveLength(1);
    expect(krav.text).not.toMatch(/inne hyran|innehålla|hyresgästföreningen/i);
  });
  it("har sidfoten och den ursprungliga anmälan", () => {
    expect(krav.text).toContain("på uppdrag av Anna Andersson");
    expect(krav.text).toContain(`Ämne: ${a.amne}`);
    expect(krav.text).toContain(a.brevtext);
  });
});
```

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/arende/brev.test.ts`
Expected: FAIL – `skapaKrav` finns inte.

- [ ] **Step 3: Skriv kravbrevet**

I `src/lib/arende/brev.ts`, ändra importen av status-typen (rad 9) till:

```ts
import { plusDagar, type Arende } from "./status";
```

och lägg till sist i filen:

```ts
type KravArende = Pick<
  Arende,
  | "amne"
  | "brevtext"
  | "hyresvardNamn"
  | "kundNamn"
  | "brist"
  | "gatuadress"
  | "lagenhetsnummer"
  | "skickadDatum"
  | "atgardad"
  | "kravBelopp"
  | "kravFran"
  | "kravTill"
  | "kravSkickad"
>;

/**
 * Kravet på hyresnedsättning. Fast mall utan AI. Enda lagrummet är 12 kap. 11 § jordabalken.
 * Inga hot och inget om att hålla inne hyran. Utkast – se docs/JURIST-TODO.md.
 */
export function skapaKrav(a: KravArende): Mejltext {
  const brist = BRISTTYPER.find((b) => b.id === a.brist)?.namn ?? a.brist;
  const anmald = a.skickadDatum ? datumText(a.skickadDatum) : "";
  const belopp = new Intl.NumberFormat("sv-SE", { maximumFractionDigits: 0 }).format(a.kravBelopp ?? 0);
  const svarSenast = a.kravSkickad ? datumText(plusDagar(a.kravSkickad, 14)) : "";
  return {
    amne: `Krav på hyresnedsättning: ${brist} – ${a.gatuadress}, lgh ${a.lagenhetsnummer}`,
    text: `Till ${a.hyresvardNamn}

Den ${anmald} anmälde jag en brist i min lägenhet: ${brist}. ${a.atgardad ? `Bristen åtgärdades den ${datumText(a.atgardad)}.` : "Bristen finns fortfarande kvar."}

En hyresgäst har rätt till skälig nedsättning av hyran när lägenheten är bristfällig (12 kap. 11 § jordabalken).

Jag begär nedsättning av hyran med ${belopp} kr för tiden ${a.kravFran ? datumText(a.kravFran) : ""} till och med ${a.kravTill ? datumText(a.kravTill) : ""}.

Jag ber er svara skriftligt senast ${svarSenast}, till exempel genom att bekräfta att beloppet dras av på nästa hyresavi. Svara på det här mejlet, så når svaret mig.

Vänliga hälsningar
${a.kundNamn}

--
${sidfot(a.kundNamn)}

---------- Anmälan som skickades ${anmald} ----------
Ämne: ${a.amne}

${a.brevtext}`,
  };
}
```

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/lib/arende/brev.test.ts`
Expected: PASS. Kontrollera datumet: 2027-01-03 + 14 = 2027-01-17.

- [ ] **Step 5: Commit**

```bash
git add src/lib/arende/brev.ts src/lib/arende/brev.test.ts
git commit -m "feat(halvhyra): kravbrev med fast mall" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Stripe-klienten och webhook-signaturen

**Files:**
- Create: `src/lib/betalning/stripe.ts`
- Test: `src/lib/betalning/stripe.test.ts`

- [ ] **Step 1: Skriv testerna**

Skapa `src/lib/betalning/stripe.test.ts`:

```ts
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { STRIPE_VERSION, falskStripe, stripeKlient, verifieraStripeSignatur, type StripeAnrop } from "./stripe";

type Fangat = { url: string; method: string; headers: Record<string, string>; body: URLSearchParams };
function falskFetch(svar: unknown, status = 200) {
  const fangat: Fangat[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    fangat.push({ url, method: init.method ?? "GET", headers: init.headers as Record<string, string>, body: new URLSearchParams(String(init.body)) });
    return new Response(JSON.stringify(svar), { status });
  }) as unknown as typeof fetch;
  return { fangat, fetchFn };
}

const SESSION = {
  arendeId: "11111111-1111-4111-8111-111111111111",
  kortId: "abcde23456",
  belopp: 600,
  epost: "anna@exempel.se",
  lyckadUrl: "https://halvhyra.se/betala?betald=1#tok",
  avbrytUrl: "https://halvhyra.se/betala#tok",
};

describe("stripeKlient", () => {
  it("skapar en Checkout Session med pris i öre, metadata och kontoutdragstext", async () => {
    const { fangat, fetchFn } = falskFetch({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    const s = await stripeKlient("sk_test_x", fetchFn).skapaSession(SESSION);
    expect(s).toEqual({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    const [f] = fangat;
    expect(f.url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(f.method).toBe("POST");
    expect(f.headers.Authorization).toBe("Bearer sk_test_x");
    expect(f.headers["Stripe-Version"]).toBe(STRIPE_VERSION);
    expect(Object.fromEntries(f.body)).toMatchObject({
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "sek",
      "line_items[0][price_data][unit_amount]": "60000",
      "line_items[0][price_data][product_data][name]": "Halvhyra.se – anmälan och krav, ärende abcde23456",
      customer_email: "anna@exempel.se",
      client_reference_id: SESSION.arendeId,
      "metadata[arende_id]": SESSION.arendeId,
      "payment_intent_data[metadata][arende_id]": SESSION.arendeId,
      "payment_intent_data[statement_descriptor_suffix]": "HALVHYRA",
      locale: "sv",
      success_url: SESSION.lyckadUrl,
      cancel_url: SESSION.avbrytUrl,
    });
  });
  it("återbetalar i öre med idempotensnyckel", async () => {
    const { fangat, fetchFn } = falskFetch({ id: "re_1", status: "succeeded" });
    const r = await stripeKlient("sk_test_x", fetchFn).aterbetala({ betalning: "pi_1", belopp: 300, nyckel: "aterbetalning-r1" });
    expect(r).toEqual({ id: "re_1", status: "succeeded" });
    expect(fangat[0].url).toBe("https://api.stripe.com/v1/refunds");
    expect(fangat[0].headers["Idempotency-Key"]).toBe("aterbetalning-r1");
    expect(Object.fromEntries(fangat[0].body)).toEqual({ payment_intent: "pi_1", amount: "30000", "metadata[nyckel]": "aterbetalning-r1" });
  });
  it("hittar en tidigare återbetalning med samma nyckel, men inte misslyckade", async () => {
    const { fangat, fetchFn } = falskFetch({
      data: [
        { id: "re_misslyckad", status: "failed", metadata: { nyckel: "aterbetalning-r1" } },
        { id: "re_annan", status: "succeeded", metadata: { nyckel: "aterbetalning-r2" } },
        { id: "re_ratt", status: "succeeded", metadata: { nyckel: "aterbetalning-r1" } },
      ],
    });
    const klient = stripeKlient("sk_test_x", fetchFn);
    expect(await klient.hittaAterbetalning("pi_1", "aterbetalning-r1")).toEqual({ id: "re_ratt" });
    expect(await klient.hittaAterbetalning("pi_1", "aterbetalning-r9")).toBeNull();
    expect(fangat[0].url).toBe("https://api.stripe.com/v1/refunds?payment_intent=pi_1&limit=100");
    expect(fangat[0].method).toBe("GET");
    expect(fangat[0].headers.Authorization).toBe("Bearer sk_test_x");
  });
  it("kastar fel vid fel svar och vid misslyckad återbetalning", async () => {
    await expect(stripeKlient("k", falskFetch({ error: {} }, 402).fetchFn).skapaSession(SESSION)).rejects.toThrow(/402/);
    await expect(stripeKlient("k", falskFetch({ id: "re_2", status: "failed" }).fetchFn).aterbetala({ betalning: "pi", belopp: 1, nyckel: "n" })).rejects.toThrow(/failed/);
  });
});

describe("falskStripe", () => {
  it("loggar anropen och kan misslyckas med flit", async () => {
    const logg: StripeAnrop[] = [];
    const s = falskStripe(logg, (x) => x.typ === "aterbetalning");
    expect((await s.skapaSession(SESSION)).id).toMatch(/^cs_test_/);
    await expect(s.aterbetala({ betalning: "pi", belopp: 1, nyckel: "n" })).rejects.toThrow();
    expect(logg.map((x) => x.typ)).toEqual(["session"]);
  });
  it("hittar återbetalningar som gjorts tidigare eller angetts som redan gjorda", async () => {
    const s = falskStripe([], undefined, new Map([["gammal", "re_gammal"]]));
    expect(await s.hittaAterbetalning("pi", "gammal")).toEqual({ id: "re_gammal" });
    expect(await s.hittaAterbetalning("pi", "ny")).toBeNull();
    const r = await s.aterbetala({ betalning: "pi", belopp: 1, nyckel: "ny" });
    expect(await s.hittaAterbetalning("pi", "ny")).toEqual({ id: r.id });
  });
});

describe("verifieraStripeSignatur", () => {
  const HEMLIS = "whsec_test";
  const signera = (payload: string, t: number, hemlis = HEMLIS) =>
    `t=${t},v1=${createHmac("sha256", hemlis).update(`${t}.${payload}`).digest("hex")}`;
  const NU = 1_800_000_000;

  it("godtar rätt signatur", async () => {
    expect(await verifieraStripeSignatur("{}", signera("{}", NU), HEMLIS, NU)).toBe(true);
  });
  it("godtar när en av flera v1-signaturer stämmer", async () => {
    const header = `t=${NU},v1=${"0".repeat(64)},${signera("{}", NU).split(",")[1]}`;
    expect(await verifieraStripeSignatur("{}", header, HEMLIS, NU)).toBe(true);
  });
  it("stoppar fel hemlighet, ändrad text, för gammal tid och saknad header", async () => {
    expect(await verifieraStripeSignatur("{}", signera("{}", NU, "whsec_annan"), HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur('{"a":1}', signera("{}", NU), HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur("{}", signera("{}", NU - 301), HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur("{}", null, HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur("{}", "skräp", HEMLIS, NU)).toBe(false);
  });
});
```

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/betalning/stripe.test.ts`
Expected: FAIL – modulen `./stripe` finns inte.

- [ ] **Step 3: Skriv klienten**

Skapa `src/lib/betalning/stripe.ts`:

```ts
/**
 * Stripe via REST, utan SDK – fungerar likadant i Node och i Cloudflare Workers.
 * Två anrop: skapa Checkout Session och återbetala. Plus kontroll av webhookens signatur med Web Crypto.
 */

/** Kontots API-version 2026-11-30. Samma version används för webhooken. */
export const STRIPE_VERSION = "2026-05-27.dahlia";
const BAS = "https://api.stripe.com/v1";
/** Webhooken godtar högst 5 minuter gamla händelser. */
const TOLERANS_SEK = 300;

export type SessionIn = {
  arendeId: string;
  kortId: string;
  /** Kronor. Skickas i öre till Stripe. */
  belopp: number;
  epost: string;
  lyckadUrl: string;
  avbrytUrl: string;
};
export type AterbetalningIn = { betalning: string; belopp: number; nyckel: string };

export interface StripeKlient {
  skapaSession(in_: SessionIn): Promise<{ id: string; url: string }>;
  /** Nyckeln skickas både som idempotensnyckel och som metadata, så att återbetalningen går att hitta igen. */
  aterbetala(in_: AterbetalningIn): Promise<{ id: string; status: string }>;
  /**
   * Finns redan en återbetalning med den här nyckeln för betalningen? Används före ett nytt försök, eftersom
   * Stripe bara minns idempotensnycklar i ungefär 24 timmar.
   */
  hittaAterbetalning(betalning: string, nyckel: string): Promise<{ id: string } | null>;
}

export function stripeKlient(nyckel: string, fetchFn: typeof fetch = fetch): StripeKlient {
  async function hamta(sokvag: string) {
    const svar = await fetchFn(`${BAS}${sokvag}`, {
      headers: { Authorization: `Bearer ${nyckel}`, "Stripe-Version": STRIPE_VERSION },
    });
    if (!svar.ok) throw new Error(`Stripe svarade ${svar.status}`);
    return (await svar.json()) as Record<string, unknown>;
  }
  async function post(sokvag: string, falt: Record<string, string>, idempotens?: string) {
    const svar = await fetchFn(`${BAS}${sokvag}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${nyckel}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Stripe-Version": STRIPE_VERSION,
        ...(idempotens ? { "Idempotency-Key": idempotens } : {}),
      },
      body: new URLSearchParams(falt).toString(),
    });
    if (!svar.ok) throw new Error(`Stripe svarade ${svar.status}`);
    return (await svar.json()) as Record<string, unknown>;
  }

  return {
    async skapaSession(s) {
      const j = await post("/checkout/sessions", {
        mode: "payment",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "sek",
        "line_items[0][price_data][unit_amount]": String(Math.round(s.belopp * 100)),
        "line_items[0][price_data][product_data][name]": `Halvhyra.se – anmälan och krav, ärende ${s.kortId}`,
        customer_email: s.epost,
        client_reference_id: s.arendeId,
        "metadata[arende_id]": s.arendeId,
        "payment_intent_data[metadata][arende_id]": s.arendeId,
        "payment_intent_data[statement_descriptor_suffix]": "HALVHYRA",
        locale: "sv",
        success_url: s.lyckadUrl,
        cancel_url: s.avbrytUrl,
      });
      if (typeof j.id !== "string" || typeof j.url !== "string") throw new Error("Stripe gav ingen betalsida");
      return { id: j.id, url: j.url };
    },
    async aterbetala(r) {
      const j = await post(
        "/refunds",
        { payment_intent: r.betalning, amount: String(Math.round(r.belopp * 100)), "metadata[nyckel]": r.nyckel },
        r.nyckel,
      );
      const status = String(j.status);
      // Klarna och liknande kan ge "pending" – pengarna är på väg. Bara failed och canceled är fel.
      if (status === "failed" || status === "canceled") throw new Error(`Återbetalningen ${status}`);
      return { id: String(j.id), status };
    },
    async hittaAterbetalning(betalning, nyckelAttHitta) {
      const j = await hamta(`/refunds?payment_intent=${encodeURIComponent(betalning)}&limit=100`);
      const lista = Array.isArray(j.data) ? (j.data as { id?: unknown; status?: unknown; metadata?: { nyckel?: unknown } }[]) : [];
      const traff = lista.find(
        (r) => r.metadata?.nyckel === nyckelAttHitta && r.status !== "failed" && r.status !== "canceled" && typeof r.id === "string",
      );
      return traff ? { id: traff.id as string } : null;
    },
  };
}

export type StripeAnrop = { typ: "session"; in_: SessionIn } | { typ: "aterbetalning"; in_: AterbetalningIn };

/**
 * Låtsas-Stripe för testläget och testerna. felPa gör att vissa anrop misslyckas.
 * redanGjorda: återbetalningar som "redan finns hos Stripe" (nyckel → id), för att testa nya försök.
 */
export function falskStripe(
  logg: StripeAnrop[] = [],
  felPa?: (a: StripeAnrop) => boolean,
  redanGjorda: Map<string, string> = new Map(),
): StripeKlient {
  let n = 0;
  return {
    async hittaAterbetalning(_betalning, nyckel) {
      const id = redanGjorda.get(nyckel);
      return id ? { id } : null;
    },
    async skapaSession(in_) {
      const anrop: StripeAnrop = { typ: "session", in_ };
      if (felPa?.(anrop)) throw new Error("Stripe svarade 500");
      logg.push(anrop);
      n++;
      return { id: `cs_test_${n}`, url: `https://checkout.stripe.com/c/pay/cs_test_${n}` };
    },
    async aterbetala(in_) {
      const anrop: StripeAnrop = { typ: "aterbetalning", in_ };
      if (felPa?.(anrop)) throw new Error("Stripe svarade 500");
      logg.push(anrop);
      n++;
      redanGjorda.set(in_.nyckel, `re_test_${n}`);
      return { id: `re_test_${n}`, status: "succeeded" };
    },
  };
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

function likaKonstantTid(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let skillnad = 0;
  for (let i = 0; i < a.length; i++) skillnad |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return skillnad === 0;
}

/** Stripe-Signature: "t=<sekunder>,v1=<hex>[,v1=<hex>…]". HMAC-SHA256 av "<t>.<payload>" med webhook-hemligheten. */
export async function verifieraStripeSignatur(
  payload: string,
  header: string | null,
  hemlighet: string,
  nuSek: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!header) return false;
  const delar = header.split(",").map((d) => d.trim().split("="));
  const t = Number(delar.find(([k]) => k === "t")?.[1]);
  const signaturer = delar.filter(([k, v]) => k === "v1" && v).map(([, v]) => v);
  if (!Number.isFinite(t) || signaturer.length === 0 || Math.abs(nuSek - t) > TOLERANS_SEK) return false;
  const kodare = new TextEncoder();
  const nyckel = await crypto.subtle.importKey("raw", kodare.encode(hemlighet), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const vantad = hex(await crypto.subtle.sign("HMAC", nyckel, kodare.encode(`${t}.${payload}`)));
  return signaturer.some((s) => likaKonstantTid(s, vantad));
}
```

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/lib/betalning/stripe.test.ts`
Expected: PASS (11 tester).

- [ ] **Step 5: Commit**

```bash
git add src/lib/betalning/stripe.ts src/lib/betalning/stripe.test.ts
git commit -m "feat(halvhyra): Stripe-klient utan SDK och kontroll av webhook-signatur" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Lagring av betalningar och fler aktiva ärenden

**Files:**
- Modify: `src/lib/arende/lagring.ts`
- Test: `src/lib/arende/lagring.test.ts`

- [ ] **Step 1: Skriv testerna**

I `src/lib/arende/lagring.test.ts`, ändra importen på rad 2 till:

```ts
import { minnesLagring, supabaseLagring, tomtMinne, type Betalningsrad, type Meddelande } from "./lagring";
```

Lägg till efter `meddelande`-hjälparen:

```ts
const betalning = (over: Partial<Betalningsrad> = {}): Betalningsrad => ({
  id: "b1",
  arendeId: exempelArende().id,
  kortId: exempelArende().kortId,
  typ: "betalning",
  belopp: 900,
  orsak: null,
  stripeId: "cs_1",
  stripeBetalning: "pi_1",
  status: "klar",
  skapad: "2026-12-02T10:00:00.000Z",
  uppdaterad: "2026-12-02T10:00:00.000Z",
  ...over,
});
```

Lägg till sist i `describe("minnesLagring", …)`:

```ts
  it("sparar betalningar, stoppar dubbletter på Stripe-id och hittar misslyckade återbetalningar", async () => {
    const l = minnesLagring(tomtMinne());
    const a = exempelArende();
    await l.skapa(a);
    expect(await l.laggTillBetalning(betalning())).toBe("ny");
    expect(await l.laggTillBetalning(betalning({ id: "b2" }))).toBe("dubblett");
    // Återbetalningar utan Stripe-id får finnas flera av.
    await l.laggTillBetalning(betalning({ id: "r1", typ: "aterbetalning", stripeId: null, status: "vantar", orsak: "nej" }));
    await l.laggTillBetalning(betalning({ id: "r2", typ: "aterbetalning", stripeId: null, status: "vantar", orsak: "manuell" }));
    await l.uppdateraBetalning("r1", { status: "misslyckad" });
    expect((await l.betalningar(a.id)).map((b) => b.id)).toEqual(["b1", "r1", "r2"]);
    expect((await l.misslyckadeAterbetalningar()).map((b) => b.id)).toEqual(["r1"]);
    // r2 har väntat sedan 2026-12-02 10:00 – med en gräns efter det räknas den som fastnad.
    expect((await l.misslyckadeAterbetalningar("2026-12-01T00:00:00.000Z")).map((b) => b.id)).toEqual(["r1"]);
    expect((await l.misslyckadeAterbetalningar("2026-12-03T00:00:00.000Z")).map((b) => b.id)).toEqual(["r1", "r2"]);
    expect((await l.hamtaViaId(a.id))?.kortId).toBe(a.kortId);
  });
  it("samma sorts återbetalning kan bara göras en gång per ärende, utom för dubbelbetalningar", async () => {
    const l = minnesLagring(tomtMinne());
    const ater = (id: string, orsak: Betalningsrad["orsak"]) =>
      betalning({ id, typ: "aterbetalning", stripeId: null, status: "vantar", orsak });
    expect(await l.laggTillBetalning(ater("r1", "nej"))).toBe("ny");
    expect(await l.laggTillBetalning(ater("r2", "nej"))).toBe("dubblett");
    expect(await l.laggTillBetalning(ater("r3", "manuell"))).toBe("ny");
    expect(await l.laggTillBetalning(ater("r4", "dubbel"))).toBe("ny");
    expect(await l.laggTillBetalning(ater("r5", "dubbel"))).toBe("ny");
    expect(await l.laggTillBetalning({ ...ater("r6", "nej"), arendeId: "annat-arende" })).toBe("ny");
  });
  it("behåller betalningarna när ärendet raderas, utan koppling till ärendet", async () => {
    const l = minnesLagring(tomtMinne());
    const a = exempelArende();
    await l.skapa(a);
    await l.laggTillBetalning(betalning());
    await l.radera(a.id);
    expect(await l.betalningar(a.id)).toEqual([]);
    expect(await l.hamtaViaId(a.id)).toBeNull();
  });
  it("aktiva ärenden: öppna, väntar på betalning, och betalda som inte är klara", async () => {
    const l = minnesLagring(tomtMinne());
    const ett = (id: string, over: Parameters<typeof exempelArende>[0]) => l.skapa(exempelArende({ id, kortId: id.padEnd(10, "a").slice(0, 10), ...over }));
    await ett("a1", { status: "skickad" });
    await ett("a2", { status: "vantar_betalning" });
    await ett("a3", { status: "atgardad", betald: "x", utfall: null });
    await ett("a4", { status: "atgardad", betald: "x", utfall: "ja" });
    await ett("a5", { status: "atgardad", betald: null });
    await ett("a6", { status: "obetald", betald: "x" });
    await ett("a7", { status: "obetald", betald: null });
    await ett("a8", { status: "avbruten", betald: "x" });
    expect((await l.aktiva()).map((a) => a.id).sort()).toEqual(["a1", "a2", "a3", "a6"]);
  });
```

Lägg till sist i `describe("supabaseLagring", …)`:

```ts
  it("hämtar aktiva ärenden med ett filter som motsvarar minnesvarianten", async () => {
    const { anrop, l } = falsk([]);
    await l.aktiva();
    expect(decodeURIComponent(anrop[0].url)).toBe(
      "https://p.supabase.co/rest/v1/halvhyra_arende?or=(status.in.(skickad,besvarad,vantar_betalning),and(status.eq.atgardad,betald.not.is.null,utfall.is.null),and(status.eq.obetald,betald.not.is.null))&select=*",
    );
  });
  it("sparar betalningar med on_conflict på stripe_id och känner igen dubbletter", async () => {
    const ny = falsk([{ id: "b1" }]);
    expect(await ny.l.laggTillBetalning(betalning())).toBe("ny");
    expect(ny.anrop[0]).toMatchObject({
      url: "https://p.supabase.co/rest/v1/halvhyra_betalning?on_conflict=stripe_id",
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
    });
    expect(ny.anrop[0].body).toMatchObject({ arende_id: exempelArende().id, stripe_betalning: "pi_1", belopp: 900 });
    expect(await falsk([]).l.laggTillBetalning(betalning())).toBe("dubblett");
  });
  it("409 från databasen (samma sorts återbetalning finns) räknas som dubblett, andra fel kastas", async () => {
    const med = (status: number, kropp: object) =>
      supabaseLagring("https://p.supabase.co", "sb_secret", (async () => new Response(JSON.stringify(kropp), { status })) as unknown as typeof fetch);
    const rad = betalning({ id: "r1", typ: "aterbetalning", stripeId: null, status: "vantar", orsak: "nej" });
    expect(await med(409, { code: "23505" }).laggTillBetalning(rad)).toBe("dubblett");
    // 409 av annan orsak (till exempel ett ärende som raderats samtidigt, 23503) är ett riktigt fel.
    await expect(med(409, { code: "23503" }).laggTillBetalning(rad)).rejects.toThrow(/409/);
    await expect(med(500, {}).laggTillBetalning(rad)).rejects.toThrow(/500/);
  });
  it("hämtar misslyckade återbetalningar och uppdaterar en rad", async () => {
    const { anrop, l } = falsk([]);
    await l.misslyckadeAterbetalningar();
    await l.uppdateraBetalning("r1", { status: "klar", stripeId: "re_1" });
    expect(anrop[0].url).toBe("https://p.supabase.co/rest/v1/halvhyra_betalning?typ=eq.aterbetalning&status=eq.misslyckad&select=*&order=skapad.asc");
    expect(anrop[1]).toMatchObject({ url: "https://p.supabase.co/rest/v1/halvhyra_betalning?id=eq.r1", method: "PATCH", body: { status: "klar", stripe_id: "re_1" } });
  });
  it("tar med återbetalningar som fastnat som väntande före en viss tid", async () => {
    const { anrop, l } = falsk([]);
    await l.misslyckadeAterbetalningar("2026-12-01T10:00:00.000Z");
    expect(decodeURIComponent(anrop[0].url)).toBe(
      "https://p.supabase.co/rest/v1/halvhyra_betalning?typ=eq.aterbetalning&or=(status.eq.misslyckad,and(status.eq.vantar,uppdaterad.lt.2026-12-01T10:00:00.000Z))&select=*&order=skapad.asc",
    );
  });
```

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/arende/lagring.test.ts`
Expected: FAIL – `Betalningsrad` och de nya metoderna finns inte.

- [ ] **Step 3: Skriv koden**

I `src/lib/arende/lagring.ts`:

Ändra importen på rad 6 till:

```ts
import type { Arende, Orsak } from "./status";
```

Ändra `typ` i `Meddelande` (rad 12) till:

```ts
  typ: "anmalan" | "paminnelse" | "kundsvar" | "krav" | "hyresvardssvar" | "okand_avsandare";
```

Lägg till efter typen `Bilaga`:

```ts
/** En betalning eller återbetalning. Underlag för bokföringen – sparas även om ärendet raderas. */
export type Betalningsrad = {
  id: string;
  /** Null när ärendet har raderats. */
  arendeId: string | null;
  kortId: string;
  typ: "betalning" | "aterbetalning";
  /** Kronor. */
  belopp: number;
  /** Null för ärendets betalning. "dubbel" för en andra betalning och dess återbetalning. */
  orsak: Orsak | null;
  /** Session-id för betalning, återbetalnings-id när återbetalningen lyckats. Unikt. */
  stripeId: string | null;
  /** Stripes payment intent – behövs för att återbetala. */
  stripeBetalning: string | null;
  status: "klar" | "vantar" | "misslyckad";
  skapad: string;
  uppdaterad: string;
};
```

Ersätt gränssnittet `ArendeLagring` med:

```ts
export interface ArendeLagring {
  namn: "minne" | "supabase";
  skapa(a: Arende): Promise<void>;
  hamtaViaId(id: string): Promise<Arende | null>;
  hamtaViaBekrafta(hash: string): Promise<Arende | null>;
  hamtaViaKortId(kortId: string): Promise<Arende | null>;
  uppdatera(id: string, andring: Partial<Arende>): Promise<void>;
  laggTillMeddelande(m: Meddelande): Promise<"ny" | "dubblett">;
  meddelanden(arendeId: string): Promise<Meddelande[]>;
  laggTillBilaga(b: Bilaga): Promise<void>;
  bilagor(arendeId: string): Promise<Bilaga[]>;
  /** "dubblett" när en rad med samma Stripe-id redan finns. */
  laggTillBetalning(b: Betalningsrad): Promise<"ny" | "dubblett">;
  uppdateraBetalning(id: string, andring: Partial<Betalningsrad>): Promise<void>;
  betalningar(arendeId: string): Promise<Betalningsrad[]>;
  /**
   * Återbetalningar att försöka igen: misslyckade, och – om fastnadeFore anges – väntande som inte har ändrats sedan
   * dess (till exempel om processen dog mellan sparandet och Stripes svar).
   */
  misslyckadeAterbetalningar(fastnadeFore?: string): Promise<Betalningsrad[]>;
  /**
   * Ärenden som den dagliga körningen ska titta på: öppna, väntar på betalning, betalda men inte skickade,
   * och betalda åtgärdade ärenden utan utfall.
   */
  aktiva(): Promise<Arende[]>;
  /** Obekräftade ärenden vars bekräftelselänk har gått ut. */
  utgangna(nu: string): Promise<Arende[]>;
  /** Raderar ärendet med meddelanden och bilagor. Betalningsraderna sparas, utan koppling till ärendet. */
  radera(id: string): Promise<void>;
}
```

Ersätt `Minne` och `tomtMinne`:

```ts
export type Minne = { arenden: Map<string, Arende>; meddelanden: Meddelande[]; bilagor: Bilaga[]; betalningar: Betalningsrad[] };
export const tomtMinne = (): Minne => ({ arenden: new Map(), meddelanden: [], bilagor: [], betalningar: [] });

/**
 * Varje sorts återbetalning (utom för dubbelbetalningar) får bara göras en gång per ärende.
 * Samma regel som det unika indexet halvhyra_betalning_en_aterbetalning i databasen. Skyddar mot dubbelklick
 * och mot att nattjobbet och ägaren gör samma sak samtidigt.
 */
function arSammaAterbetalning(x: Betalningsrad, b: Betalningsrad): boolean {
  return (
    b.typ === "aterbetalning" &&
    b.orsak !== "dubbel" &&
    b.arendeId !== null &&
    x.typ === "aterbetalning" &&
    x.arendeId === b.arendeId &&
    x.orsak === b.orsak
  );
}

/** Samma urval som filtret i supabaseLagring.aktiva(). */
export function arAktivt(a: Pick<Arende, "status" | "betald" | "utfall">): boolean {
  if (a.status === "skickad" || a.status === "besvarad" || a.status === "vantar_betalning") return true;
  if (a.status === "atgardad") return a.betald !== null && a.utfall === null;
  if (a.status === "obetald") return a.betald !== null;
  return false;
}
```

I `minnesLagring`, lägg till efter `async skapa(a) { … },`:

```ts
    async hamtaViaId(id) {
      return hitta((a) => a.id === id);
    },
```

Ersätt `aktiva` och `radera` i `minnesLagring` med:

```ts
    async aktiva() {
      return [...minne.arenden.values()].filter(arAktivt);
    },
    async utgangna(nu) {
      return [...minne.arenden.values()].filter((a) => a.status === "vantar_bekraftelse" && a.bekraftaGiltigTill < nu);
    },
    async laggTillBetalning(b) {
      if (b.stripeId && minne.betalningar.some((x) => x.stripeId === b.stripeId)) return "dubblett";
      if (minne.betalningar.some((x) => arSammaAterbetalning(x, b))) return "dubblett";
      minne.betalningar.push({ ...b });
      return "ny";
    },
    async uppdateraBetalning(id, andring) {
      minne.betalningar = minne.betalningar.map((b) => (b.id === id ? { ...b, ...andring } : b));
    },
    async betalningar(arendeId) {
      return minne.betalningar.filter((b) => b.arendeId === arendeId).sort((a, b) => a.skapad.localeCompare(b.skapad)).map((b) => ({ ...b }));
    },
    async misslyckadeAterbetalningar(fastnadeFore) {
      return minne.betalningar
        .filter(
          (b) =>
            b.typ === "aterbetalning" &&
            (b.status === "misslyckad" || (fastnadeFore !== undefined && b.status === "vantar" && b.uppdaterad < fastnadeFore)),
        )
        .map((b) => ({ ...b }));
    },
    async radera(id) {
      minne.arenden.delete(id);
      minne.meddelanden = minne.meddelanden.filter((m) => m.arendeId !== id);
      minne.bilagor = minne.bilagor.filter((b) => b.arendeId !== id);
      minne.betalningar = minne.betalningar.map((b) => (b.arendeId === id ? { ...b, arendeId: null } : b));
    },
```

(Ta bort den gamla `utgangna` i `minnesLagring`, den finns nu i blocket ovan.)

I `supabaseLagring`, i funktionen `anrop`, ersätt raden

```ts
    if (!svar.ok) throw new Error(`Supabase svarade ${svar.status}`);
```

med (felkoden från Postgres, till exempel 23505, följer med i felmeddelandet):

```ts
    if (!svar.ok) {
      const kod = ((await svar.json().catch(() => null)) as { code?: unknown } | null)?.code;
      throw new Error(`Supabase svarade ${svar.status}${typeof kod === "string" ? ` (${kod})` : ""}`);
    }
```

I `supabaseLagring`, lägg till efter `async skapa(a) { … },`:

```ts
    hamtaViaId: (arendeId) => en("id", arendeId),
```

och ersätt raden med `aktiva:` med:

```ts
    aktiva: () =>
      rader<Arende>(
        "/halvhyra_arende?or=(status.in.(skickad,besvarad,vantar_betalning),and(status.eq.atgardad,betald.not.is.null,utfall.is.null),and(status.eq.obetald,betald.not.is.null))&select=*",
      ),
```

Lägg till före `async radera(arendeId) {` i `supabaseLagring`:

```ts
    async laggTillBetalning(b) {
      try {
        const svar = (await anrop("/halvhyra_betalning?on_conflict=stripe_id", {
          method: "POST",
          body: tillRad(b),
          prefer: "resolution=ignore-duplicates,return=representation",
        })) as unknown[];
        return svar.length === 0 ? "dubblett" : "ny";
      } catch (e) {
        // 23505 (unik nyckel): samma sorts återbetalning finns redan (index halvhyra_betalning_en_aterbetalning).
        // Andra fel, även andra 409 (till exempel 23503 när ärendet raderats samtidigt), kastas vidare.
        if (e instanceof Error && e.message.includes("(23505)")) return "dubblett";
        throw e;
      }
    },
    async uppdateraBetalning(radId, andring) {
      await anrop(`/halvhyra_betalning?id=eq.${id(radId)}`, { method: "PATCH", body: tillRad(andring), prefer: "return=minimal" });
    },
    betalningar: (arendeId) => rader<Betalningsrad>(`/halvhyra_betalning?arende_id=eq.${id(arendeId)}&select=*&order=skapad.asc`),
    misslyckadeAterbetalningar: (fastnadeFore) =>
      rader<Betalningsrad>(
        fastnadeFore === undefined
          ? "/halvhyra_betalning?typ=eq.aterbetalning&status=eq.misslyckad&select=*&order=skapad.asc"
          : `/halvhyra_betalning?typ=eq.aterbetalning&or=(status.eq.misslyckad,and(status.eq.vantar,uppdaterad.lt.${id(fastnadeFore)}))&select=*&order=skapad.asc`,
      ),
```

Lägg till samma regel i databasen. I `supabase/2026-11-30-betalning.sql` (inom `begin;` … `commit;`) och i `supabase/schema.sql`, direkt före raden `alter table public.halvhyra_betalning enable row level security;`:

```sql
-- Varje sorts återbetalning (utom för dubbelbetalningar) kan bara göras en gång per ärende.
create unique index if not exists halvhyra_betalning_en_aterbetalning on public.halvhyra_betalning (arende_id, orsak)
  where typ = 'aterbetalning' and orsak <> 'dubbel';
```

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/lib/arende/lagring.test.ts`
Expected: PASS.

- [ ] **Step 5: Typkontroll och alla tester**

Run: `npm run typecheck && npm test`
Expected: grönt. (`testTjanster` använder `minnesLagring(tomtMinne())`, som nu har `betalningar`.)

- [ ] **Step 6: Commit**

```bash
git add src/lib/arende/lagring.ts src/lib/arende/lagring.test.ts supabase/2026-11-30-betalning.sql supabase/schema.sql
git commit -m "feat(halvhyra): lagring av betalningar och återbetalningar" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Inställningar – betalning på eller av, betalningstoken och säljare

**Files:**
- Modify: `src/lib/arende/tjanst.ts`
- Modify: `src/lib/arende/testdata.ts`
- Test: `src/lib/arende/tjanst.test.ts`

- [ ] **Step 1: Skriv testerna**

Lägg till sist i `src/lib/arende/tjanst.test.ts` (och lägg till de nya namnen i importen från `./tjanst`: `betalaToken`, `betalningPa`, `hamtaTjanster`, `lasBetalaToken`, `saljare`, `granskaToken`, `sidaToken`; behåll befintliga importer):

```ts
describe("betalning", () => {
  const SKARP = {
    NODE_ENV: "production",
    RESEND_API_KEY: "re",
    UTSKICK_FRAN: "Halvhyra.se <anmalan@halvhyra.se>",
    SUPABASE_URL: "https://p.supabase.co",
    SUPABASE_SECRET_KEY: "sb",
    SVAR_DOMAN: "halvhyra.se",
    RESEND_WEBHOOK_SECRET: "wh",
    CRON_SECRET: "cr",
    LANK_HEMLIGHET: "lh",
  };
  const STRIPE = {
    STRIPE_SECRET_KEY: "sk_live_x",
    STRIPE_WEBHOOK_SECRET: "whsec_x",
    SALJARE_NAMN: "TK innovations",
    SALJARE_ADRESS: "Eskilstuna",
    GRANSKARE_EPOST: "agare@exempel.se",
  };

  it("är av i skarpt läge utan Stripe-nycklar, säljaruppgifter eller granskare", () => {
    const t = hamtaTjanster(SKARP);
    expect(t.lage === "skarp" && t.betalning).toBeNull();
    expect(betalningPa(SKARP)).toBe(false);
    expect(betalningPa({ ...SKARP, ...STRIPE, SALJARE_ADRESS: "" })).toBe(false);
    expect(betalningPa({ ...SKARP, ...STRIPE, GRANSKARE_EPOST: "" })).toBe(false);
  });
  it("är på i skarpt läge när allt finns", () => {
    const t = hamtaTjanster({ ...SKARP, ...STRIPE });
    expect(t.lage === "skarp" && t.betalning?.saljare).toEqual({ namn: "TK innovations", adress: "Eskilstuna" });
    expect(t.lage === "skarp" && t.betalning?.webhookHemlighet).toBe("whsec_x");
    expect(betalningPa({ ...SKARP, ...STRIPE })).toBe(true);
    expect(saljare({ ...SKARP, ...STRIPE })).toEqual({ namn: "TK innovations", adress: "Eskilstuna" });
  });
  it("testläge: på bara med HALVHYRA_TESTBETALNING=ja, med låtsas-Stripe och testsäljare", () => {
    const av = hamtaTjanster({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production" });
    expect(av.lage === "test" && av.betalning).toBeNull();
    const pa = hamtaTjanster({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production", HALVHYRA_TESTBETALNING: "ja" });
    expect(pa.lage === "test" && pa.betalning?.webhookHemlighet).toBe("whsec_test");
    expect(betalningPa({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production", HALVHYRA_TESTBETALNING: "ja" })).toBe(true);
    expect(saljare({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production", HALVHYRA_TESTBETALNING: "ja" })?.namn).toBe("Testsäljare");
  });
  it("betalningstoken fungerar inte som sid- eller granskningstoken, och tvärtom", () => {
    const b = betalaToken("abcde23456", "hemlis");
    expect(lasBetalaToken(b, "hemlis")).toBe("abcde23456");
    expect(lasBetalaToken(sidaToken("abcde23456", "hemlis"), "hemlis")).toBeNull();
    expect(lasBetalaToken(granskaToken("abcde23456", "hemlis"), "hemlis")).toBeNull();
    expect(lasBetalaToken(b, "annan")).toBeNull();
  });
});
```

(Om `tjanst.test.ts` redan har en `describe` med samma namn, döp den nya till `describe("betalning i inställningarna", …)`.)

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/arende/tjanst.test.ts`
Expected: FAIL – de nya funktionerna finns inte.

- [ ] **Step 3: Skriv koden**

I `src/lib/arende/tjanst.ts`:

Lägg till importer efter `import { resendEpost, … } from "@/lib/epost";`:

```ts
import type { Saljare } from "@/lib/betalning/mejl";
import { falskStripe, stripeKlient, type StripeKlient } from "@/lib/betalning/stripe";
```

Lägg till efter `export type Tjanster = …`-raden (eller före `hamtaTjanster`):

```ts
/** Satt när betalning är på. */
export type Betalning = { stripe: StripeKlient; webhookHemlighet: string; saljare: Saljare };

const TESTSALJARE: Saljare = { namn: "Testsäljare", adress: "Testgatan 1, 123 45 Teststad" };

/**
 * Säljarens namn och adress när betalning är på, annars null.
 * Skarpt läge kräver även GRANSKARE_EPOST: ägaren sätter priset och granskar kravet, så utan granskare går det inte.
 */
export function saljare(env: Env = process.env): Saljare | null {
  const lage = utskickLage(env);
  if (lage === "test") return env.HALVHYRA_TESTBETALNING === "ja" ? TESTSALJARE : null;
  if (lage !== "skarp") return null;
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET || !env.SALJARE_NAMN || !env.SALJARE_ADRESS || !env.GRANSKARE_EPOST) {
    return null;
  }
  return { namn: env.SALJARE_NAMN, adress: env.SALJARE_ADRESS };
}

/** Betalning är på: skarpt läge med Stripe-nycklar, säljaruppgifter och granskare, eller testläge med HALVHYRA_TESTBETALNING=ja. */
export function betalningPa(env: Env = process.env): boolean {
  return saljare(env) !== null;
}

function hamtaBetalning(env: Env, lage: "skarp" | "test"): Betalning | null {
  const s = saljare(env);
  if (!s) return null;
  if (lage === "test") return { stripe: falskStripe(), webhookHemlighet: "whsec_test", saljare: s };
  return { stripe: stripeKlient(env.STRIPE_SECRET_KEY as string), webhookHemlighet: env.STRIPE_WEBHOOK_SECRET as string, saljare: s };
}
```

Lägg till fältet i `AktivaTjanster` (sist i typen):

```ts
  /** Null: betalning är av, tjänsten är gratis som före 2026-11-30. */
  betalning: Betalning | null;
```

I `hamtaTjanster`, lägg till `betalning: hamtaBetalning(env, "skarp"),` sist i objektet som returneras i skarpt läge, och `betalning: hamtaBetalning(env, "test"),` sist i objektet för testläget.

Lägg till efter `lasGranskaToken`:

```ts
/** Token till betalningssidan. Kunden får den i mejlet. Fungerar inte som sid- eller granskningstoken. */
export function betalaToken(kortId: string, hemlighet: string): string {
  return `${kortId}.${createHmac("sha256", hemlighet).update(`betala:${kortId}`).digest("base64url").slice(0, 32)}`;
}

export function lasBetalaToken(token: string, hemlighet: string): string | null {
  return lasToken(token, (kortId) => betalaToken(kortId, hemlighet));
}
```

I `src/lib/arende/testdata.ts`, lägg till `betalning: null,` i `testTjanster` före `...over,`, och lägg till en hjälpare sist i filen:

```ts
/** Betalning på, med låtsas-Stripe som loggar anropen. */
export function testBetalning(
  logg: StripeAnrop[] = [],
  felPa?: (a: StripeAnrop) => boolean,
  redanGjorda?: Map<string, string>,
): Betalning {
  return {
    stripe: falskStripe(logg, felPa, redanGjorda),
    webhookHemlighet: "whsec_test",
    saljare: { namn: "TK innovations", adress: "Eskilstuna" },
  };
}
```

med importerna:

```ts
import { falskStripe, type StripeAnrop } from "@/lib/betalning/stripe";
import type { AktivaTjanster, Betalning } from "./tjanst";
```

(Ersätt den befintliga raden `import type { AktivaTjanster } from "./tjanst";`.)

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/lib/arende/tjanst.test.ts && npm run typecheck`
Expected: PASS, inga typfel.

- [ ] **Step 5: Commit**

```bash
git add src/lib/arende/tjanst.ts src/lib/arende/tjanst.test.ts src/lib/arende/testdata.ts
git commit -m "feat(halvhyra): betalning på eller av, betalningstoken och säljaruppgifter" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 10: Återbetalningar, mottagna betalningar och motorn

**Files:**
- Create: `src/lib/betalning/aterbetalning.ts`
- Create: `src/lib/betalning/betalning.ts`
- Modify: `src/lib/arende/motor.ts` (hela filen ersätts)
- Test: `src/lib/betalning/aterbetalning.test.ts`, `src/lib/betalning/betalning.test.ts`, `src/lib/arende/motor.test.ts`

- [ ] **Step 1: Skriv testerna för återbetalningar**

Skapa `src/lib/betalning/aterbetalning.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { Mejl } from "@/lib/epost";
import type { Betalningsrad } from "@/lib/arende/lagring";
import { exempelArende, falskEpost, testBetalning, testTjanster } from "@/lib/arende/testdata";
import { aterbetala, kvarAttAterbetala, skickaAterbetalning } from "./aterbetalning";
import type { StripeAnrop } from "./stripe";

const BAS = "https://halvhyra.se";
const a = exempelArende({ status: "skickad", pris: 900, betald: "2026-12-02T10:00:00.000Z" });
const rad = (over: Partial<Betalningsrad>): Betalningsrad => ({
  id: "x", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 900, orsak: null, stripeId: "cs_1",
  // Tidigare än "nu", så att nya återbetalningsrader sorteras efter betalningen.
  stripeBetalning: "pi_1", status: "klar", skapad: "2026-11-01T10:00:00.000Z", uppdaterad: "2026-11-01T10:00:00.000Z", ...over,
});

describe("kvarAttAterbetala", () => {
  it("är betalt minus det som redan betalats tillbaka, utan dubbelbetalningar", () => {
    expect(kvarAttAterbetala([rad({})])).toBe(900);
    expect(kvarAttAterbetala([rad({}), rad({ id: "r", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: null })])).toBe(600);
    expect(kvarAttAterbetala([rad({}), rad({ id: "d", orsak: "dubbel", stripeId: "cs_2" }), rad({ id: "rd", typ: "aterbetalning", orsak: "dubbel", stripeId: null })])).toBe(900);
    expect(kvarAttAterbetala([rad({}), rad({ id: "r", typ: "aterbetalning", belopp: 900, orsak: "nej", stripeId: null, status: "misslyckad" })])).toBe(0);
  });
});

async function med(rader: Betalningsrad[], felPa?: (x: StripeAnrop) => boolean, redanGjorda?: Map<string, string>) {
  const logg: StripeAnrop[] = [];
  const skickat: Mejl[] = [];
  const t = testTjanster({ epost: falskEpost(skickat), betalning: testBetalning(logg, felPa, redanGjorda), granskareEpost: "agare@exempel.se" });
  await t.lagring.skapa(a);
  for (const r of rader) await t.lagring.laggTillBetalning(r);
  return { t, logg, skickat };
}

describe("aterbetala", () => {
  it("betalar tillbaka resten, loggar raden och mejlar kunden", async () => {
    const { t, logg, skickat } = await med([rad({})]);
    const r = await aterbetala(t, a, { orsak: "nej", belopp: "resten" }, BAS);
    expect(r).toMatchObject({ typ: "aterbetalning", belopp: 900, orsak: "nej", status: "klar", stripeBetalning: "pi_1" });
    expect(logg).toEqual([{ typ: "aterbetalning", in_: { betalning: "pi_1", belopp: 900, nyckel: `aterbetalning-${r!.id}` } }]);
    expect((await t.lagring.betalningar(a.id)).map((b) => [b.typ, b.status])).toEqual([["betalning", "klar"], ["aterbetalning", "klar"]]);
    expect(skickat).toHaveLength(1);
    expect(skickat[0]).toMatchObject({ till: [a.kundEpost], amne: "Vi betalar tillbaka 900 kr" });
  });
  it("betalar aldrig tillbaka mer än det som finns kvar", async () => {
    const { t, logg } = await med([rad({}), rad({ id: "r1", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: "re_1" })]);
    expect((await aterbetala(t, a, { orsak: "manuell", belopp: 5000 }, BAS))?.belopp).toBe(600);
    expect(await aterbetala(t, a, { orsak: "utgatt", belopp: "resten" }, BAS)).toBeNull();
    expect(logg).toHaveLength(1);
  });
  it("gör ingenting utan betalning eller när betalning är av", async () => {
    const { t, logg } = await med([]);
    expect(await aterbetala(t, a, { orsak: "nej", belopp: "resten" }, BAS)).toBeNull();
    expect(await aterbetala({ ...t, betalning: null }, a, { orsak: "nej", belopp: "resten" }, BAS)).toBeNull();
    expect(logg).toEqual([]);
  });
  it("misslyckas Stripe: raden blir misslyckad och ägaren får ett mejl", async () => {
    const { t, skickat } = await med([rad({})], (x) => x.typ === "aterbetalning");
    const r = await aterbetala(t, a, { orsak: "nej", belopp: "resten" }, BAS);
    expect(r?.status).toBe("misslyckad");
    expect((await t.lagring.misslyckadeAterbetalningar()).map((b) => b.id)).toEqual([r!.id]);
    expect(skickat.map((m) => m.till[0])).toEqual(["agare@exempel.se"]);
    expect(skickat[0].text).toContain(`${BAS}/granska#`);
  });
  it("ett nytt försök använder radens nyckel och en ny försöksnyckel", async () => {
    const { t, logg } = await med([rad({}), rad({ id: "r9", typ: "aterbetalning", belopp: 900, orsak: "nej", stripeId: null, status: "misslyckad" })]);
    const [misslyckad] = await t.lagring.misslyckadeAterbetalningar();
    expect((await skickaAterbetalning(t, a, misslyckad, BAS, true)).status).toBe("klar");
    expect(logg[0]).toMatchObject({ in_: { nyckel: "aterbetalning-r9", forsok: misslyckad.uppdaterad } });
    expect(await t.lagring.misslyckadeAterbetalningar()).toEqual([]);
  });
  it("ett nytt försök som hittar återbetalningen hos Stripe skapar ingen ny", async () => {
    const { t, logg } = await med(
      [rad({}), rad({ id: "r9", typ: "aterbetalning", belopp: 900, orsak: "nej", stripeId: null, status: "misslyckad" })],
      undefined,
      new Map([["aterbetalning-r9", "re_gammal"]]),
    );
    const [misslyckad] = await t.lagring.misslyckadeAterbetalningar();
    expect(await skickaAterbetalning(t, a, misslyckad, BAS, true)).toMatchObject({ status: "klar", stripeId: "re_gammal" });
    expect(logg).toEqual([]);
  });
  it("en dubblett vars rad inte är klar skickas nu, utan att en ny rad skapas", async () => {
    const { t, logg } = await med([
      rad({}),
      rad({ id: "r7", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: null, status: "vantar" }),
    ]);
    const r = await aterbetala(t, a, { orsak: "mellanskillnad", belopp: 300 }, BAS);
    expect(r).toMatchObject({ id: "r7", status: "klar" });
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { nyckel: "aterbetalning-r7", belopp: 300 } }]);
    expect((await t.lagring.betalningar(a.id)).filter((b) => b.typ === "aterbetalning")).toHaveLength(1);
  });
  it("dubbelbetalning: betalar tillbaka just den betalningen", async () => {
    const { t, logg } = await med([rad({})]);
    const r = await aterbetala(t, a, { orsak: "dubbel", belopp: 900, betalningsId: "pi_2" }, BAS);
    expect(r).toMatchObject({ orsak: "dubbel", belopp: 900, stripeBetalning: "pi_2" });
    expect(logg[0]).toMatchObject({ in_: { betalning: "pi_2", belopp: 900 } });
  });
});
```

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/betalning/aterbetalning.test.ts`
Expected: FAIL – modulen `./aterbetalning` finns inte.

- [ ] **Step 3: Skriv återbetalningarna**

Skapa `src/lib/betalning/aterbetalning.ts`:

```ts
/**
 * Återbetalningar: beloppet räknas alltid här på servern, raden sparas först och skickas sedan till Stripe.
 * Misslyckas Stripe blir raden "misslyckad", ägaren får ett mejl och den dagliga körningen försöker igen
 * med samma idempotensnyckel. Se docs/superpowers/specs/2026-11-30-betalning-design.md
 */
import { randomUUID } from "node:crypto";
import type { Betalningsrad } from "@/lib/arende/lagring";
import type { Arende, Orsak } from "@/lib/arende/status";
import { granskaToken, sidaToken, type AktivaTjanster } from "@/lib/arende/tjanst";
import { mejlAterbetalning, mejlAterbetalningMisslyckades } from "./mejl";

/** Kvar att betala tillbaka av ärendets egen betalning. Dubbelbetalningar räknas för sig. */
export function kvarAttAterbetala(rader: Betalningsrad[]): number {
  const betalt = rader
    .filter((r) => r.typ === "betalning" && r.orsak === null && r.status === "klar")
    .reduce((summa, r) => summa + r.belopp, 0);
  const tillbaka = rader.filter((r) => r.typ === "aterbetalning" && r.orsak !== "dubbel").reduce((summa, r) => summa + r.belopp, 0);
  return Math.max(0, betalt - tillbaka);
}

export type Begaran =
  | { orsak: Exclude<Orsak, "dubbel">; belopp: number | "resten" }
  | { orsak: "dubbel"; belopp: number; betalningsId: string };

export async function aterbetala(t: AktivaTjanster, a: Arende, begaran: Begaran, bas: string): Promise<Betalningsrad | null> {
  if (!t.betalning) return null;
  let belopp: number;
  let betalningsId: string | null;
  if (begaran.orsak === "dubbel") {
    belopp = begaran.belopp;
    betalningsId = begaran.betalningsId;
  } else {
    const rader = await t.lagring.betalningar(a.id);
    const kvar = kvarAttAterbetala(rader);
    belopp = begaran.belopp === "resten" ? kvar : Math.min(begaran.belopp, kvar);
    betalningsId = rader.find((r) => r.typ === "betalning" && r.orsak === null && r.status === "klar")?.stripeBetalning ?? null;
  }
  if (belopp <= 0 || !betalningsId) return null;
  const nu = new Date().toISOString();
  const rad: Betalningsrad = {
    id: randomUUID(),
    arendeId: a.id,
    kortId: a.kortId,
    typ: "aterbetalning",
    belopp,
    orsak: begaran.orsak,
    stripeId: null,
    stripeBetalning: betalningsId,
    status: "vantar",
    skapad: nu,
    uppdaterad: nu,
  };
  if ((await t.lagring.laggTillBetalning(rad)) === "dubblett") {
    // Samma sorts återbetalning finns redan (dubbelklick, eller ett tidigare försök där ärendet inte hann sparas).
    // Är den inte klar skickar vi den befintliga raden – efter att ha kontrollerat att Stripe inte redan har den.
    const befintlig = (await t.lagring.betalningar(a.id)).find((r) => r.typ === "aterbetalning" && r.orsak === begaran.orsak);
    return befintlig && befintlig.status !== "klar" ? skickaAterbetalning(t, a, befintlig, bas, true) : null;
  }
  return skickaAterbetalning(t, a, rad, bas);
}

/**
 * Skickar en sparad återbetalning till Stripe. Används också när den dagliga körningen försöker igen.
 * kontrolleraForst: titta först om Stripe redan har en återbetalning med radens nyckel (Stripe minns
 * idempotensnycklar bara i ungefär 24 timmar, och ett tidigare svar kan ha gått förlorat).
 */
export async function skickaAterbetalning(
  t: AktivaTjanster,
  a: Arende,
  rad: Betalningsrad,
  bas: string,
  kontrolleraForst = false,
): Promise<Betalningsrad> {
  if (!t.betalning || !rad.stripeBetalning) return rad;
  const nyckel = `aterbetalning-${rad.id}`;
  try {
    const tidigare = kontrolleraForst ? await t.betalning.stripe.hittaAterbetalning(rad.stripeBetalning, nyckel) : null;
    // Vid nya försök: egen idempotensnyckel (radens senaste uppdatering), så att Stripe inte spelar upp ett gammalt
    // svar – till exempel "pending" för en återbetalning som sedan misslyckades. Dubbletter stoppas av sökningen ovan.
    const svar =
      tidigare ??
      (await t.betalning.stripe.aterbetala({
        betalning: rad.stripeBetalning,
        belopp: rad.belopp,
        nyckel,
        forsok: kontrolleraForst ? rad.uppdaterad : undefined,
      }));
    const uppdaterad = new Date().toISOString();
    await t.lagring.uppdateraBetalning(rad.id, { status: "klar", stripeId: svar.id, uppdaterad });
    const lank = `${bas}/arende#${sidaToken(a.kortId, t.lankHemlighet)}`;
    await mejla(t, a.kundEpost, mejlAterbetalning(a, rad.belopp, rad.orsak ?? "manuell", lank), `kund-aterbetalning-${rad.id}`);
    return { ...rad, status: "klar", stripeId: svar.id, uppdaterad };
  } catch (e) {
    console.error(`Återbetalning misslyckades (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
    const uppdaterad = new Date().toISOString();
    await t.lagring.uppdateraBetalning(rad.id, { status: "misslyckad", uppdaterad });
    if (t.granskareEpost) {
      const lank = `${bas}/granska#${granskaToken(a.kortId, t.lankHemlighet)}`;
      await mejla(t, t.granskareEpost, mejlAterbetalningMisslyckades(a, rad.belopp, lank), `aterbetalning-fel-${rad.id}-${uppdaterad.slice(0, 10)}`);
    }
    return { ...rad, status: "misslyckad", uppdaterad };
  }
}

async function mejla(t: AktivaTjanster, till: string, m: { amne: string; text: string }, nyckel: string) {
  if (!t.epost) return; // testläge: inga mejl
  try {
    await t.epost.skicka({ fran: t.fran, till: [till], amne: m.amne, text: m.text, idempotensnyckel: nyckel });
  } catch (e) {
    console.error("Mejl om återbetalning misslyckades:", e instanceof Error ? e.message : "okänt fel");
  }
}
```

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/lib/betalning/aterbetalning.test.ts`
Expected: PASS.

- [ ] **Step 5: Ersätt motorn**

Ersätt hela innehållet i `src/lib/arende/motor.ts` med:

```ts
/**
 * Motorn: kör statusmaskinen och utför åtgärderna.
 * Utskick till hyresvärden, mejlet till granskaren och återbetalningar görs innan ärendet sparas (se MASTE_LYCKAS).
 * Mejl till kunden och ägaren görs efter att ärendet sparats och får misslyckas utan att stoppa ärendet.
 * Återbetalningar som Stripe avvisar sparas som misslyckade och försöks igen av den dagliga körningen.
 */
import { randomUUID } from "node:crypto";
import { RESERV_TOLKNING } from "@/lib/ai/typer";
import { aterbetala } from "@/lib/betalning/aterbetalning";
import { mejlGranskareKrav, mejlGranskareVarning } from "@/lib/betalning/mejl";
import { avsandare } from "@/lib/epost";
import { skapaKrav, skapaKundsvar, skapaPaminnelse, type Mejltext } from "./brev";
import { kundMejl, mejlGranskare, mejlSvar } from "./kundmejl";
import type { Meddelande } from "./lagring";
import { nastaSteg, type Arende, type Atgard, type Handelse } from "./status";
import { betalaToken, granskaToken, idagSverige, sha256, sidaToken, type AktivaTjanster } from "./tjanst";

export const svarAdress = (t: AktivaTjanster, a: Arende) => `arende-${a.kortId}@${t.svarDoman}`;
export const sidaLank = (t: AktivaTjanster, a: Arende, bas: string) => `${bas}/arende#${sidaToken(a.kortId, t.lankHemlighet)}`;
export const granskaLank = (t: AktivaTjanster, a: Arende, bas: string) =>
  `${bas}/granska#${granskaToken(a.kortId, t.lankHemlighet)}`;
export const betalaLank = (t: AktivaTjanster, a: Arende, bas: string) =>
  `${bas}/betala#${betalaToken(a.kortId, t.lankHemlighet)}`;

/**
 * Måste lyckas innan ärendet sparas. Allt annat får misslyckas utan att stoppa ärendet.
 * "aterbetala" ligger här så att en återbetalning aldrig kan utebli: raden sparas och skickas till Stripe innan
 * beskedet sparas. Misslyckas Stripe blir raden "misslyckad" (inget fel kastas, nattjobbet försöker igen).
 * Misslyckas databasen kastas felet och ingenting sparas – nästa försök gör om allt, och det unika indexet på
 * återbetalningar gör att samma återbetalning aldrig görs två gånger.
 */
const MASTE_LYCKAS: readonly Atgard["typ"][] = [
  "skickaAnmalan",
  "skickaPaminnelse",
  "skickaKundsvar",
  "skickaKrav",
  "mejlaGranskare",
  "aterbetala",
];

export async function hantera(t: AktivaTjanster, a: Arende, h: Handelse, bas: string): Promise<Arende | null> {
  const steg = nastaSteg(a, h);
  if (!steg) return null;
  const maste = steg.atgarder.filter((x) => MASTE_LYCKAS.includes(x.typ));
  const efter = steg.atgarder.filter((x) => !MASTE_LYCKAS.includes(x.typ));

  for (const atgard of maste) {
    if (atgard.typ === "mejlaGranskare") await mejlaGranskaren(t, steg.arende, bas);
    else if (atgard.typ === "aterbetala") await aterbetala(t, steg.arende, { orsak: atgard.orsak, belopp: atgard.belopp }, bas);
    else await skickaTillHyresvard(t, steg.arende, atgard);
  }
  const andring = Object.fromEntries(
    Object.entries(steg.arende).filter(([k, v]) => a[k as keyof Arende] !== v),
  ) as Partial<Arende>;
  if (Object.keys(andring).length > 0) await t.lagring.uppdatera(a.id, andring);

  for (const atgard of efter) {
    try {
      await utforEfter(t, steg.arende, atgard, bas);
    } catch (fel) {
      console.error(`Åtgärden ${atgard.typ} misslyckades (ärende ${a.id}):`, fel instanceof Error ? fel.message : "okänt fel");
    }
  }
  return steg.arende;
}

async function utforEfter(t: AktivaTjanster, a: Arende, atgard: Atgard, bas: string): Promise<void> {
  switch (atgard.typ) {
    case "mejlaKund":
    case "mejlaKundOmSvar":
      return mejlaKund(t, a, atgard, bas);
    case "mejlaGranskareKrav":
    case "mejlaGranskareVarning":
      return mejlaGranskarenOmBetalning(t, a, atgard.typ, bas);
  }
}

async function skickaTillHyresvard(t: AktivaTjanster, a: Arende, atgard: Atgard) {
  let mejl: Mejltext;
  let typ: Meddelande["typ"];
  let nyckel: string;
  let bilagor: { filnamn: string; innehall: Buffer }[] = [];
  if (atgard.typ === "skickaAnmalan") {
    mejl = { amne: a.amne, text: a.brevtext };
    typ = "anmalan";
    nyckel = `anmalan-${a.id}`;
    const foton = (await t.lagring.bilagor(a.id)).filter((b) => b.kalla === "kund");
    bilagor = await Promise.all(foton.map(async (b) => ({ filnamn: b.filnamn, innehall: await t.filer.hamta(b.sokvag) })));
  } else if (atgard.typ === "skickaPaminnelse") {
    mejl = skapaPaminnelse(a, atgard.nummer);
    typ = "paminnelse";
    nyckel = `paminnelse-${atgard.nummer}-${a.id}`;
  } else if (atgard.typ === "skickaKundsvar") {
    mejl = skapaKundsvar(a, atgard.text);
    typ = "kundsvar";
    // Samma text inom 24 timmar (till exempel ett dubbelklick) skickas bara en gång.
    nyckel = `kundsvar-${a.id}-${sha256(atgard.text).slice(0, 16)}`;
  } else if (atgard.typ === "skickaKrav") {
    mejl = skapaKrav(a);
    typ = "krav";
    nyckel = `krav-${a.id}`;
  } else {
    return;
  }

  const fran = avsandare(a.kundNamn, t.fran);
  const leverantorId = t.epost
    ? (
        await t.epost.skicka({
          fran,
          till: [a.hyresvardEpost],
          kopia: [a.kundEpost],
          svarTill: [svarAdress(t, a)],
          amne: mejl.amne,
          text: mejl.text,
          bilagor,
          idempotensnyckel: nyckel,
        })
      ).id
    : `test-${nyckel}`;

  await t.lagring.laggTillMeddelande({
    id: randomUUID(),
    arendeId: a.id,
    riktning: "ut",
    typ,
    fran,
    till: a.hyresvardEpost,
    kopia: a.kundEpost,
    amne: mejl.amne,
    text: mejl.text,
    sha256: sha256(`${mejl.amne}\n\n${mejl.text}`),
    leverantorId,
    aiSammanfattning: null,
    aiKategori: null,
    aiFraga: null,
    skapad: new Date().toISOString(),
  });
}

/** Ägaren får ärendet med foton och en länk till granskningssidan. Svar på mejlet går till kunden. */
async function mejlaGranskaren(t: AktivaTjanster, a: Arende, bas: string) {
  if (!t.granskareEpost || !t.epost) return; // testläge: länken visas på skärmen i stället
  const foton = (await t.lagring.bilagor(a.id)).filter((b) => b.kalla === "kund");
  const bilagor = await Promise.all(foton.map(async (b) => ({ filnamn: b.filnamn, innehall: await t.filer.hamta(b.sokvag) })));
  const mejl = mejlGranskare(a, foton.length, granskaLank(t, a, bas));
  await t.epost.skicka({
    fran: t.fran,
    till: [t.granskareEpost],
    svarTill: [a.kundEpost],
    amne: mejl.amne,
    text: mejl.text,
    bilagor,
    idempotensnyckel: `granska-${a.id}`,
  });
}

/** Till ägaren: ett krav att granska, eller varningen innan garantin går ut. */
async function mejlaGranskarenOmBetalning(
  t: AktivaTjanster,
  a: Arende,
  typ: "mejlaGranskareKrav" | "mejlaGranskareVarning",
  bas: string,
) {
  if (!t.granskareEpost || !t.epost) return;
  const lank = granskaLank(t, a, bas);
  const mejl = typ === "mejlaGranskareKrav" ? mejlGranskareKrav(a, lank) : mejlGranskareVarning(a, lank);
  await t.epost.skicka({
    fran: t.fran,
    till: [t.granskareEpost],
    svarTill: [a.kundEpost],
    amne: mejl.amne,
    text: mejl.text,
    idempotensnyckel: `${typ}-${a.id}-${idagSverige()}`,
  });
}

async function mejlaKund(t: AktivaTjanster, a: Arende, atgard: Atgard, bas: string) {
  if (!t.epost) return; // testläge: inga mejl
  const lank = sidaLank(t, a, bas);
  let mejl: Mejltext;
  let nyckel: string;
  if (atgard.typ === "mejlaKundOmSvar") {
    const m = (await t.lagring.meddelanden(a.id)).find((x) => x.id === atgard.meddelandeId);
    if (!m) return;
    mejl = mejlSvar(
      a,
      {
        sammanfattning: m.aiSammanfattning ?? RESERV_TOLKNING.sammanfattning,
        kategori: m.aiKategori ?? "ovrigt",
        fraga: m.aiFraga ?? "",
      },
      lank,
      m.text,
    );
    nyckel = `kund-svar-${m.id}`;
  } else if (atgard.typ === "mejlaKund") {
    mejl = kundMejl(atgard.mejl, a, lank, idagSverige(), { betalaLank: betalaLank(t, a, bas), saljare: t.betalning?.saljare ?? null });
    nyckel = `kund-${atgard.mejl}-${a.id}-${a.kundfragor}`;
  } else {
    return;
  }
  await t.epost.skicka({ fran: t.fran, till: [a.kundEpost], amne: mejl.amne, text: mejl.text, idempotensnyckel: nyckel });
}

export type Inkommande = {
  leverantorId: string;
  fran: string;
  amne: string;
  text: string;
  bilagor: { filnamn: string; typ: string; data: Buffer }[];
  franHyresvard: boolean;
};

const saktFilnamn = (namn: string) => namn.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-80) || "fil";

/** Ett mejl till ärendets adress. Bara mejl från hyresvärden tolkas, sparas med bilagor och skickas vidare. */
export async function taEmotSvar(
  t: AktivaTjanster,
  a: Arende,
  in_: Inkommande,
  bas: string,
): Promise<"ny" | "dubblett" | "okand"> {
  const tolkning = in_.franHyresvard ? await t.ai.tolkaSvar({ anmalan: a.brevtext, svar: in_.text }) : null;
  const id = randomUUID();
  const resultat = await t.lagring.laggTillMeddelande({
    id,
    arendeId: a.id,
    riktning: "in",
    typ: in_.franHyresvard ? "hyresvardssvar" : "okand_avsandare",
    fran: in_.fran,
    till: svarAdress(t, a),
    kopia: null,
    amne: in_.amne,
    text: in_.text,
    sha256: sha256(`${in_.amne}\n\n${in_.text}`),
    leverantorId: in_.leverantorId,
    aiSammanfattning: tolkning?.sammanfattning ?? null,
    aiKategori: tolkning?.kategori ?? null,
    aiFraga: tolkning?.fraga ?? null,
    skapad: new Date().toISOString(),
  });
  if (resultat === "dubblett") return "dubblett";
  if (!in_.franHyresvard) return "okand";

  for (const [i, b] of in_.bilagor.entries()) {
    const sokvag = `${a.id}/hv-${id}-${i + 1}-${saktFilnamn(b.filnamn)}`;
    await t.filer.spara(sokvag, b.data, b.typ);
    await t.lagring.laggTillBilaga({
      id: randomUUID(),
      arendeId: a.id,
      meddelandeId: id,
      kalla: "hyresvard",
      filnamn: b.filnamn.slice(0, 200),
      mime: b.typ,
      storlek: b.data.length,
      sha256: sha256(b.data),
      sokvag,
      skapad: new Date().toISOString(),
    });
  }
  await hantera(t, a, { typ: "hyresvardSvarade", meddelandeId: id }, bas);
  return "ny";
}
```

(Skillnaden mot den gamla filen: `betalaLank`, `skickaKrav` och `aterbetala` i `MASTE_LYCKAS`, `skickaKrav` i `skickaTillHyresvard`, `utforEfter`, `mejlaGranskarenOmBetalning` och extra-argumentet till `kundMejl`.)

- [ ] **Step 6: Skriv motortester för betalda ärenden**

Lägg till sist i `src/lib/arende/motor.test.ts` (och lägg till `testBetalning` i importen från `./testdata`, samt `import type { StripeAnrop } from "@/lib/betalning/stripe";`):

```ts
describe("betalning, krav och återbetalning", () => {
  const AGARE = "agare@exempel.se";
  const betaltSkickat = () =>
    exempelArende({
      status: "atgardad",
      brist: "buller",
      temperatur: null,
      manadshyra: 9000,
      pris: 900,
      betald: "2026-12-01T08:00:00.000Z",
      skickad: "2026-12-01T09:00:00.000Z",
      skickadDatum: "2026-12-01",
      atgardad: "2026-12-31",
      kravStatus: "vantar_granskning",
      kravBegart: "2027-01-02",
      kravFran: "2026-12-01",
      kravTill: "2026-12-31",
      kravMin: 900,
      kravMax: 3150,
    });
  async function tjanster(felPa?: (x: StripeAnrop) => boolean) {
    const skickat: Mejl[] = [];
    const logg: StripeAnrop[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE, betalning: testBetalning(logg, felPa) });
    const a = betaltSkickat();
    await t.lagring.skapa(a);
    await t.lagring.laggTillBetalning({
      id: "b1", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 900, orsak: null, stripeId: "cs_1",
      stripeBetalning: "pi_1", status: "klar", skapad: "2026-12-01T08:00:00.000Z", uppdaterad: "2026-12-01T08:00:00.000Z",
    });
    return { t, a, skickat, logg };
  }

  it("skickar kravet till hyresvärden med kopia, sparar det och mejlar kunden", async () => {
    const { t, a, skickat } = await tjanster();
    const efter = await hantera(t, a, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-03" }, BAS);
    expect(efter?.kravStatus).toBe("skickat");
    const [krav, tillKund] = skickat;
    expect(krav).toMatchObject({ till: [a.hyresvardEpost], kopia: [a.kundEpost], idempotensnyckel: `krav-${a.id}` });
    expect(krav.amne).toMatch(/^Krav på hyresnedsättning: /);
    expect(krav.text).toContain("12 kap. 11 § jordabalken");
    expect(tillKund.till).toEqual([a.kundEpost]);
    expect(tillKund.amne).toMatch(/^Vi har skickat ett krav/);
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "krav", riktning: "ut" }]);
  });
  it("sparar inte kravet om utskicket misslyckas", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat, (m) => m.idempotensnyckel.startsWith("krav-")), granskareEpost: AGARE, betalning: testBetalning() });
    const a = betaltSkickat();
    await t.lagring.skapa(a);
    await expect(hantera(t, a, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-03" }, BAS)).rejects.toThrow();
    expect((await t.lagring.hamtaViaId(a.id))?.kravStatus).toBe("vantar_granskning");
  });
  it("nej: sparar utfallet, betalar tillbaka hela beloppet och mejlar kunden två gånger", async () => {
    const { t, a, skickat, logg } = await tjanster();
    const efter = await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    expect(efter?.utfall).toBe("nej");
    expect((await t.lagring.hamtaViaId(a.id))?.utfall).toBe("nej");
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_1", belopp: 900 } }]);
    // Återbetalningen görs före sparandet, så dess mejl kommer först.
    expect(skickat.map((m) => m.amne)).toEqual(["Vi betalar tillbaka 900 kr", "Hyresvärden har inte gått med på sänkt hyra"]);
  });
  it("utfallet sparas även när återbetalningen misslyckas, och ägaren får veta", async () => {
    const { t, a, skickat } = await tjanster((x) => x.typ === "aterbetalning");
    await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    expect((await t.lagring.hamtaViaId(a.id))?.utfall).toBe("nej");
    expect((await t.lagring.misslyckadeAterbetalningar())).toHaveLength(1);
    expect(skickat.some((m) => m.till[0] === AGARE && m.amne.startsWith("Återbetalning misslyckades"))).toBe(true);
  });
  it("samma besked två gånger samtidigt (gammal kopia av ärendet) betalar bara tillbaka en gång", async () => {
    const { t, a, logg } = await tjanster();
    await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    // Andra anropet har läst ärendet innan det första sparades.
    await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    expect(logg.filter((x) => x.typ === "aterbetalning")).toHaveLength(1);
    expect((await t.lagring.betalningar(a.id)).filter((b) => b.typ === "aterbetalning")).toHaveLength(1);
  });
  it("sparar inte beskedet om återbetalningen inte kan sparas i databasen", async () => {
    const { t, a, logg } = await tjanster();
    const trasig = { ...t, lagring: { ...t.lagring, laggTillBetalning: async () => { throw new Error("Supabase svarade 503"); } } };
    await expect(hantera(trasig, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS)).rejects.toThrow();
    expect((await t.lagring.hamtaViaId(a.id))?.utfall).toBeNull();
    expect(logg).toEqual([]);
  });
  it("kravet att granska mejlas till ägaren med länk till granskningssidan", async () => {
    const { t, skickat } = await tjanster();
    const a = exempelArende({ id: "22222222-2222-4222-8222-222222222222", kortId: "fghjk23456", status: "besvarad", pris: 900, betald: "x", skickadDatum: "2026-12-01", skickad: "2026-12-01T09:00:00.000Z", manadshyra: 9000, brist: "buller", temperatur: null });
    await t.lagring.skapa(a);
    await hantera(t, a, { typ: "kravBegart", idag: "2026-12-31" }, BAS);
    expect(skickat[0]).toMatchObject({ till: [AGARE] });
    expect(skickat[0].amne).toMatch(/^Krav att granska: /);
    expect(skickat[0].text).toContain(`${BAS}/granska#fghjk23456.`);
  });
  it("betalningslänken i mejlet leder till /betala", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE, betalning: testBetalning() });
    const a = exempelArende({ status: "vantar_granskning" });
    await t.lagring.skapa(a);
    await hantera(t, a, { typ: "prisSatt", pris: 600, idag: "2026-12-01" }, BAS);
    expect(skickat[0].text).toContain(`${BAS}/betala#abcde23456.`);
    expect(skickat[0].amne).toBe("Din anmälan är granskad – pris 600 kr");
  });
});
```

- [ ] **Step 7: Skriv testerna för mottagna betalningar**

Skapa `src/lib/betalning/betalning.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { Mejl } from "@/lib/epost";
import { exempelArende, falskEpost, testBetalning, testTjanster } from "@/lib/arende/testdata";
import { taEmotBetalning } from "./betalning";
import type { StripeAnrop } from "./stripe";

const BAS = "https://halvhyra.se";
const vantar = () => exempelArende({ status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2026-12-15" });
const BETALNING = { sessionId: "cs_1", betalningsId: "pi_1", belopp: 600 };

async function med(a = vantar(), felPa?: (m: Mejl) => boolean) {
  const skickat: Mejl[] = [];
  const logg: StripeAnrop[] = [];
  const t = testTjanster({ epost: falskEpost(skickat, felPa), betalning: testBetalning(logg) });
  await t.lagring.skapa(a);
  return { t, a, skickat, logg };
}

describe("taEmotBetalning", () => {
  it("registrerar betalningen och skickar anmälan med kvitto till kunden", async () => {
    const { t, a, skickat } = await med();
    expect(await taEmotBetalning(t, a, BETALNING, BAS)).toBe("ny");
    const efter = await t.lagring.hamtaViaId(a.id);
    expect(efter?.status).toBe("skickad");
    expect(efter?.betald).toBeTruthy();
    expect(await t.lagring.betalningar(a.id)).toMatchObject([{ typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_1", stripeBetalning: "pi_1", status: "klar" }]);
    expect(skickat[0]).toMatchObject({ till: [a.hyresvardEpost], idempotensnyckel: `anmalan-${a.id}` });
    expect(skickat[1].text).toContain("Kvitto");
    expect(skickat[1].text).toContain("TK innovations, Eskilstuna");
  });
  it("samma händelse två gånger gör ingenting andra gången", async () => {
    const { t, a, skickat } = await med();
    await taEmotBetalning(t, a, BETALNING, BAS);
    const efter = (await t.lagring.hamtaViaId(a.id))!;
    expect(await taEmotBetalning(t, efter, BETALNING, BAS)).toBe("redan");
    expect(skickat).toHaveLength(2);
  });
  it("en andra betalning för samma ärende betalas tillbaka direkt", async () => {
    const { t, a, logg } = await med();
    await taEmotBetalning(t, a, BETALNING, BAS);
    const efter = (await t.lagring.hamtaViaId(a.id))!;
    expect(await taEmotBetalning(t, efter, { sessionId: "cs_2", betalningsId: "pi_2", belopp: 600 }, BAS)).toBe("dubbel");
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_2", belopp: 600 } }]);
    const rader = await t.lagring.betalningar(a.id);
    expect(rader.map((r) => [r.typ, r.orsak])).toEqual([["betalning", null], ["betalning", "dubbel"], ["aterbetalning", "dubbel"]]);
  });
  it("betalningen sparas även om anmälan inte går iväg, och nästa försök skickar den", async () => {
    let fel = true;
    const { t, a, skickat } = await med(vantar(), (m) => fel && m.idempotensnyckel.startsWith("anmalan"));
    await expect(taEmotBetalning(t, a, BETALNING, BAS)).rejects.toThrow();
    const mellan = (await t.lagring.hamtaViaId(a.id))!;
    expect(mellan.status).toBe("vantar_betalning");
    expect(mellan.betald).toBeTruthy();
    fel = false;
    expect(await taEmotBetalning(t, mellan, BETALNING, BAS)).toBe("redan");
    expect((await t.lagring.hamtaViaId(a.id))?.status).toBe("skickad");
    expect(skickat.some((m) => m.idempotensnyckel === `anmalan-${a.id}`)).toBe(true);
  });
  it("godtar en betalning som kommer efter att ärendet stängts", async () => {
    const { t, a } = await med({ ...vantar(), status: "obetald" });
    expect(await taEmotBetalning(t, a, BETALNING, BAS)).toBe("ny");
    expect((await t.lagring.hamtaViaId(a.id))?.status).toBe("skickad");
  });
});
```

- [ ] **Step 8: Kör testerna och se de nya misslyckas**

Run: `npx vitest run src/lib/betalning/betalning.test.ts src/lib/arende/motor.test.ts`
Expected: `betalning.test.ts` FAIL (modulen finns inte). `motor.test.ts`: de nya testerna PASS om steg 5 är gjort, annars FAIL.

- [ ] **Step 9: Skriv mottagningen av betalningar**

Skapa `src/lib/betalning/betalning.ts`:

```ts
/**
 * En betalning har kommit in (Stripes webhook, eller simulering i testläget).
 * Betalningen registreras alltid först. Sedan skickas anmälan. Misslyckas det kastas felet, så att
 * webhooken svarar 500 och Stripe försöker igen. Den dagliga körningen försöker också.
 */
import { randomUUID } from "node:crypto";
import type { Betalningsrad } from "@/lib/arende/lagring";
import { hantera } from "@/lib/arende/motor";
import type { Arende } from "@/lib/arende/status";
import { idagSverige, type AktivaTjanster } from "@/lib/arende/tjanst";
import { aterbetala } from "./aterbetalning";

export type InBetalning = { sessionId: string; betalningsId: string; belopp: number };

export async function taEmotBetalning(t: AktivaTjanster, a: Arende, b: InBetalning, bas: string): Promise<"ny" | "redan" | "dubbel"> {
  const rader = await t.lagring.betalningar(a.id);
  const tidigare = rader.find((r) => r.typ === "betalning" && r.stripeId === b.sessionId);
  if (tidigare) {
    // Stripe skickade samma händelse igen. Gick anmälan inte iväg förra gången försöker vi nu.
    if (tidigare.orsak === null && a.betald && (a.status === "vantar_betalning" || a.status === "obetald")) {
      await hantera(t, a, { typ: "betald", nu: new Date().toISOString(), idag: idagSverige() }, bas);
    }
    return "redan";
  }

  const nu = new Date().toISOString();
  const kanTaEmot = !a.betald && (a.status === "vantar_betalning" || a.status === "obetald");
  const rad: Betalningsrad = {
    id: randomUUID(),
    arendeId: a.id,
    kortId: a.kortId,
    typ: "betalning",
    belopp: b.belopp,
    orsak: kanTaEmot ? null : "dubbel",
    stripeId: b.sessionId,
    stripeBetalning: b.betalningsId,
    status: "klar",
    skapad: nu,
    uppdaterad: nu,
  };
  if ((await t.lagring.laggTillBetalning(rad)) === "dubblett") return "redan";

  if (!kanTaEmot) {
    await aterbetala(t, a, { orsak: "dubbel", belopp: b.belopp, betalningsId: b.betalningsId }, bas);
    return "dubbel";
  }
  await t.lagring.uppdatera(a.id, { betald: nu });
  await hantera(t, { ...a, betald: nu }, { typ: "betald", nu, idag: idagSverige() }, bas);
  return "ny";
}
```

- [ ] **Step 10: Kör testerna**

Run: `npx vitest run src/lib/betalning src/lib/arende && npm run typecheck`
Expected: PASS, inga typfel.

- [ ] **Step 11: Commit**

```bash
git add src/lib/betalning/aterbetalning.ts src/lib/betalning/aterbetalning.test.ts src/lib/betalning/betalning.ts src/lib/betalning/betalning.test.ts src/lib/arende/motor.ts src/lib/arende/motor.test.ts
git commit -m "feat(halvhyra): motorn skickar krav, tar emot betalningar och betalar tillbaka" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 11: Månadshyra i /anmal och uppdraget med krav

**Files:**
- Modify: `src/lib/arende/validering.ts`
- Modify: `src/lib/arende/testdata.ts:10-24`
- Modify: `src/app/api/arende/route.ts`
- Modify: `src/components/AnmalanFormular.tsx`
- Modify: `src/app/anmal/page.tsx`
- Modify: `e2e/arende.spec.ts`
- Test: `src/lib/arende/validering.test.ts`

- [ ] **Step 1: Skriv testerna**

I `src/lib/arende/validering.test.ts`:

Lägg till `UPPDRAG_MED_KRAV_TEXT` och `valideraBelopp` i importen från `./validering`.

Ersätt de två första testerna i `describe("åtgärdad", …)` (raderna 87–99, "godtar datum mellan anmälan och idag, och månadshyra" och "månadshyran är frivillig") med:

```ts
  it("godtar datum mellan anmälan och idag", () => {
    expect(valideraAtgardad({ datum: "2026-12-10" }, "2026-12-01", "2026-12-20")).toEqual({ ok: true, datum: "2026-12-10" });
  });
```

och ta bort raden `{ skal: "orimlig hyra", body: { datum: "2026-12-10", manadshyra: "12" } },` i `it.each` under den.

Lägg till sist i filen:

```ts
describe("månadshyra i anmälan", () => {
  const med = (manadshyra: unknown) => valideraAnmalan({ ...ANMALAN, manadshyra, uppdrag: true }, "2026-12-20");
  it("godtar hela kronor med mellanslag", () => {
    const r = med("8 500");
    expect(r.ok && !r.spam && r.data.manadshyra).toBe(8500);
  });
  it.each(["", "12", "200000", "åtta tusen"])("stoppar %s", (v) => {
    const r = med(v);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fel.manadshyra).toBe("Skriv din månadshyra i kronor, till exempel 8 500.");
  });
});

it("uppdraget med krav nämner kravet och att vi inte förhandlar", () => {
  expect(UPPDRAG_MED_KRAV_TEXT).toContain("skicka ett krav på hyresnedsättning i mitt namn");
  expect(UPPDRAG_MED_KRAV_TEXT).toContain("förhandlar inte åt mig och företräder mig inte i hyresnämnden");
});

describe("valideraBelopp", () => {
  it("godtar hela kronor inom gränserna", () => {
    expect(valideraBelopp("1 200", 195, 5000, "Priset")).toEqual({ ok: true, belopp: 1200 });
    expect(valideraBelopp(195, 195, 5000, "Priset")).toEqual({ ok: true, belopp: 195 });
  });
  it.each([194, 5001, "12,5", "", null, "abc"])("stoppar %s", (v) => {
    const r = valideraBelopp(v, 195, 5000, "Priset");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fel).toMatch(/^Priset ska vara ett helt antal kronor mellan 195 kr och 5\s000 kr\.$/);
  });
});
```

Kontrollera att `ANMALAN` importeras i testfilen (lägg annars till `import { ANMALAN } from "./testdata";`).

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/lib/arende/validering.test.ts`
Expected: FAIL.

- [ ] **Step 3: Skriv valideringen**

I `src/lib/arende/validering.ts`:

Ändra importen från `@/lib/format` till:

```ts
import { kronor, tolkaTal } from "@/lib/format";
```

Lägg till i typen `AnmalanData`, efter `lagenhetsnummer: string;`:

```ts
  /** Hela kronor. Används för prisförslaget och kravet. */
  manadshyra: number;
```

Lägg till i `valideraAnmalan`, efter raden med `lagenhetsnummer`:

```ts
  const hyraText = typeof b.manadshyra === "number" ? String(b.manadshyra) : enRad(b.manadshyra);
  const hyra = tolkaTal(hyraText);
  if (hyra === null || !Number.isFinite(hyra) || hyra < 500 || hyra > 100_000) {
    fel.manadshyra = "Skriv din månadshyra i kronor, till exempel 8 500.";
  }
```

och i objektet `data` som returneras, efter `lagenhetsnummer,`:

```ts
      manadshyra: Math.round(hyra as number),
```

Lägg till efter `UPPDRAG_TEXT`:

```ts
/** Uppdraget när betalning är på: vi skickar också ett krav på hyresnedsättning. Utkast – se docs/JURIST-TODO.md. */
export const UPPDRAG_MED_KRAV_VERSION = "2026-11-30-utkast-krav";
export const UPPDRAG_MED_KRAV_TEXT = `Jag ger ${brand.namn} i uppdrag att anmäla bristen i mitt namn, ta emot hyresvärdens svar, hålla mig uppdaterad och skicka ett krav på hyresnedsättning i mitt namn. ${brand.namn} förhandlar inte åt mig och företräder mig inte i hyresnämnden.`;
```

Ersätt funktionen `valideraAtgardad` med:

```ts
export function valideraAtgardad(
  body: { datum?: unknown },
  skickadDatum: string,
  idag: string,
): { ok: true; datum: string } | { ok: false; fel: string } {
  const datum = typeof body.datum === "string" ? body.datum : "";
  if (!arGiltigtDatum(datum)) return { ok: false, fel: "Skriv datumet som ÅÅÅÅ-MM-DD." };
  if (datum < skickadDatum) return { ok: false, fel: "Datumet kan inte vara före dagen anmälan skickades." };
  if (datum > idag) return { ok: false, fel: "Datumet kan inte vara i framtiden." };
  return { ok: true, datum };
}

/** Ett belopp i hela kronor mellan min och max. Godtar "1 200" och 1200. */
export function valideraBelopp(
  varde: unknown,
  min: number,
  max: number,
  vad: string,
): { ok: true; belopp: number } | { ok: false; fel: string } {
  const text = typeof varde === "number" ? String(varde) : typeof varde === "string" ? varde : "";
  const n = tolkaTal(text);
  if (n === null || !Number.isInteger(n) || n < min || n > max) {
    return { ok: false, fel: `${vad} ska vara ett helt antal kronor mellan ${kronor(min)} och ${kronor(max)}.` };
  }
  return { ok: true, belopp: n };
}
```

I `src/lib/arende/testdata.ts`, lägg till `manadshyra: 8000,` i `ANMALAN` efter `lagenhetsnummer: "1102",`.

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/lib/arende/validering.test.ts`
Expected: PASS.

- [ ] **Step 5: Spara månadshyran och rätt uppdragsversion**

I `src/app/api/arende/route.ts`:

Ändra importen från validering till:

```ts
import { UPPDRAG_MED_KRAV_VERSION, UPPDRAG_VERSION, valideraAnmalan } from "@/lib/arende/validering";
```

Ersätt `    uppdragVersion: UPPDRAG_VERSION,` med:

```ts
    uppdragVersion: t.betalning ? UPPDRAG_MED_KRAV_VERSION : UPPDRAG_VERSION,
```

och `    manadshyra: null,` med:

```ts
    manadshyra: d.manadshyra,
```

- [ ] **Step 6: Fältet i formuläret och rätt uppdragstext**

I `src/components/AnmalanFormular.tsx`:

Ändra importen från validering till:

```ts
import {
  FOTO_MAX_ANTAL,
  UPPDRAG_MED_KRAV_TEXT,
  UPPDRAG_TEXT,
  valideraAnmalan,
  type AnmalanData,
  type AnmalanFalt,
} from "@/lib/arende/validering";
```

Lägg till `manadshyra: "",` i `TOMT` direkt efter `lagenhetsnummer: "",` (ordningen styr vilket fält som får fokus vid fel).

Ändra funktionshuvudet till:

```tsx
export function AnmalanFormular({ testlage, betalning = false }: { testlage: boolean; betalning?: boolean }) {
```

Lägg till ett fält efter `lagenhetsnummer`-fältet i delen "Lägenheten" (efter raden `              fel={fel.lagenhetsnummer}` och dess `/>`):

```tsx
            <Falt
              id="manadshyra"
              label="Månadshyra (kr)"
              hjalp="Står på hyresavin. Vi använder den för att uppskatta hur mycket hyran kan sänkas."
              varde={v.manadshyra}
              onChange={satt("manadshyra")}
              fel={fel.manadshyra}
              inputMode="numeric"
            />
```

Ersätt `                {UPPDRAG_TEXT} Uppgifterna stämmer.{" "}` med:

```tsx
                {betalning ? UPPDRAG_MED_KRAV_TEXT : UPPDRAG_TEXT} Uppgifterna stämmer.{" "}
```

- [ ] **Step 7: Pristexten på /anmal**

I `src/app/anmal/page.tsx`:

Ändra importen från tjanst till:

```ts
import { betalningPa, utskickLage } from "@/lib/arende/tjanst";
import { PRIS_MIN } from "@/lib/betalning/pris";
```

Ersätt allt från `  return (` efter `if (lage === "av") { … }` till funktionens slut med:

```tsx
  const betalning = betalningPa();
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 break-words sm:px-6 sm:py-14">
      <p className="text-lg text-dampad">
        {betalning
          ? "Berätta om bristen. Vi skickar en skriftlig anmälan till hyresvärden i ditt namn, tar emot svaret, mejlar dig när något händer och skickar ett krav på hyresnedsättning när bristen är åtgärdad. Du får en kopia av allt. Hyran kan sänkas från den dag hyresvärden får anmälan."
          : "Berätta om bristen. Vi skickar en skriftlig anmälan till hyresvärden i ditt namn, tar emot svaret och mejlar dig när något händer. Du får en kopia av allt. Hyran kan sänkas från den dag hyresvärden får anmälan."}
      </p>
      <div className="mt-6">
        <InfoRuta>
          {betalning
            ? `Det kostar inget att skicka in. Godkänner vi ärendet får du ett pris, från ${PRIS_MIN} kr, med pengarna tillbaka om hyresvärden inte går med på sänkt hyra. Du bestämmer själv om du vill betala.`
            : "Vi skickar anmälan i ditt namn och tar emot hyresvärdens svar. Vi kräver inga pengar och förhandlar inte åt dig."}
        </InfoRuta>
      </div>
      <div className="mt-8">
        <AnmalanFormular testlage={lage === "test"} betalning={betalning} />
      </div>
    </div>
  );
}
```

- [ ] **Step 8: Webbläsartestet fyller i månadshyran**

I `e2e/arende.spec.ts`, lägg till efter raden med `Lägenhetsnummer`:

```ts
  await page.getByLabel("Månadshyra (kr)").fill("8500");
```

- [ ] **Step 9: Kör tester och typkontroll**

Run: `npm run typecheck && npm test`
Expected: grönt. `src/app/api/arende/route.test.ts` skickar `ANMALAN`, som nu har `manadshyra`.

- [ ] **Step 10: Commit**

```bash
git add src/lib/arende/validering.ts src/lib/arende/validering.test.ts src/lib/arende/testdata.ts src/app/api/arende/route.ts src/components/AnmalanFormular.tsx src/app/anmal/page.tsx e2e/arende.spec.ts
git commit -m "feat(halvhyra): månadshyra i anmälan och uppdrag med krav när betalning är på" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Granskningssidans API – pris, krav, utfall och återbetalning

**Files:**
- Modify: `src/app/api/arende/granska/route.ts` (hela filen ersätts)
- Modify: `src/app/api/arende/bekrafta/route.ts:44`
- Test: `src/app/api/arende/route.test.ts`

- [ ] **Step 1: Skriv testerna**

Lägg till sist i `src/app/api/arende/route.test.ts`:

```ts
describe("betalning på (testläge)", () => {
  async function granskasMedBetalning() {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const token = await nyttArende();
    const svar = await (await json(bekrafta, { token, skicka: true })).json();
    expect(svar.granskas).toBe(true);
    return { g: svar.granskaLank.split("#")[1] as string, sid: svar.sidaLank.split("#")[1] as string };
  }

  it("granskas alltid när betalning är på, även utan GRANSKARE_EPOST", async () => {
    const { g } = await granskasMedBetalning();
    const vy = await (await json(granska, { token: g })).json();
    expect(vy).toMatchObject({ status: "vantar_granskning", betalningPa: true, manadshyra: 8000 });
    // Kyla 16,5 °C (5–25 %), hyra 8 000: 8 000 × 15 % × 0,5 = 600.
    expect(vy.prisforslag).toEqual({ pris: 600, manad: { min: 400, max: 2000 } });
  });
  it("Skicka till hyresvärden går inte när betalning är på", async () => {
    const { g } = await granskasMedBetalning();
    expect((await json(granska, { token: g, handling: "godkann" })).status).toBe(409);
  });
  it("ett ärende från före betalningen (gratisuppdraget) skickas gratis och kan inte prissättas", async () => {
    // Skapat utan betalning, granskas sedan när betalning har slagits på.
    vi.stubEnv("GRANSKARE_EPOST", "agare@exempel.se");
    const token = await nyttArende();
    const svar = await (await json(bekrafta, { token, skicka: true })).json();
    const g = svar.granskaLank.split("#")[1] as string;
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    expect((await (await json(granska, { token: g })).json()).betalningPa).toBe(false);
    expect((await json(granska, { token: g, handling: "pris", pris: "600" })).status).toBe(409);
    expect((await (await json(granska, { token: g, handling: "godkann" })).json()).status).toBe("skickad");
  });
  it("priset måste ligga mellan 195 och 5 000 kr", async () => {
    const { g } = await granskasMedBetalning();
    expect((await json(granska, { token: g, handling: "pris", pris: "194" })).status).toBe(400);
    expect((await json(granska, { token: g, handling: "pris", pris: "5001" })).status).toBe(400);
  });
  it("med ett pris väntar ärendet på betalning, och länken visas i testläge", async () => {
    const { g, sid } = await granskasMedBetalning();
    const vy = await (await json(granska, { token: g, handling: "pris", pris: "600" })).json();
    expect(vy).toMatchObject({ status: "vantar_betalning", pris: 600, betald: null });
    expect(vy.betalaLank).toMatch(/^http:\/\/localhost:3000\/betala#[a-z0-9]{10}\./);
    expect((await json(granska, { token: g, handling: "pris", pris: "700" })).status).toBe(409);
    const kund = await (await json(sida, { token: sid })).json();
    expect(kund).toMatchObject({ status: "vantar_betalning", pris: 600, betald: false });
    expect(kund.betalaLank).toBe(vy.betalaLank);
  });
  it("krav, utfall och återbetalning kräver ett betalt ärende", async () => {
    const { g } = await granskasMedBetalning();
    expect((await json(granska, { token: g, handling: "utfall", utfall: "nej" })).status).toBe(409);
    expect((await json(granska, { token: g, handling: "allt_tillbaka" })).status).toBe(409);
    expect((await json(granska, { token: g, handling: "utfall", utfall: "kanske" })).status).toBe(400);
  });
});
```

(`sida` returnerar `pris`, `betald` och `betalaLank` från Task 13. Kör därför testet "med ett pris …" igen efter Task 13 om det misslyckas på `kund`-raderna nu. Övriga tester ska vara gröna efter det här steget.)

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/app/api/arende/route.test.ts`
Expected: FAIL på de nya testerna.

- [ ] **Step 3: Granskning när betalning är på**

I `src/app/api/arende/bekrafta/route.ts`, ersätt:

```ts
    const granskning = Boolean(t.granskareEpost);
```

med:

```ts
    // Med betalning granskar ägaren alltid: det är där priset sätts.
    const granskning = Boolean(t.granskareEpost) || t.betalning !== null;
```

- [ ] **Step 4: Ersätt granskningens API**

Ersätt hela innehållet i `src/app/api/arende/granska/route.ts` med:

```ts
/**
 * Ägarens granskningssida. Betalning av: skicka till hyresvärden eller avvisa (som före 2026-11-30).
 * Betalning på: sätt pris och skicka betalningslänk, skicka kravet, markera utfallet och betala tillbaka allt.
 * Länken i mejlet gör ingenting själv – bara knapptrycken.
 */
import { avstangd, basAdress, fel, forManga, ipFran, lasJson, olasligt } from "@/lib/arende/http";
import { betalaLank, hantera } from "@/lib/arende/motor";
import type { Handelse } from "@/lib/arende/status";
import { hamtaTjanster, idagSverige, lasGranskaToken, type AktivaTjanster } from "@/lib/arende/tjanst";
import { UPPDRAG_MED_KRAV_VERSION, valideraAvvisning, valideraBelopp } from "@/lib/arende/validering";
import { PRIS_MAX, PRIS_MIN, kravGranser, prisforslag } from "@/lib/betalning/pris";
import { skapaBegransare } from "@/lib/vantelista/begransning";

const tillat = skapaBegransare({ max: 30, fonsterMs: 10 * 60 * 1000 });

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av") return avstangd();
  if (!tillat(ipFran(request))) return forManga();
  const body = await lasJson(request, 10_000);
  if (!body || typeof body.token !== "string") return olasligt();
  const kortId = lasGranskaToken(body.token, t.lankHemlighet);
  const a = kortId ? await t.lagring.hamtaViaKortId(kortId) : null;
  if (!kortId || !a) return fel("Ärendet hittades inte.", 404);

  const handling = body.handling ?? "visa";
  const bas = basAdress(t, request);
  const idag = idagSverige();
  let h: Handelse | null = null;

  if (handling === "godkann") {
    // Ärenden där kunden godkände uppdraget med krav (betalning) prissätts. Äldre ärenden (gratisuppdraget)
    // skickas gratis som tidigare – kunden har inte gått med på att betala.
    if (t.betalning && a.uppdragVersion === UPPDRAG_MED_KRAV_VERSION) {
      return fel("Sätt ett pris och skicka betalningslänken i stället.", 409);
    }
    h = { typ: "godkand", nu: new Date().toISOString(), idag };
  } else if (handling === "avvisa") {
    const v = valideraAvvisning(body.orsak);
    if (!v.ok) return fel(v.fel, 400);
    h = { typ: "avvisad", orsak: v.text };
  } else if (handling === "pris") {
    if (!t.betalning) return fel("Betalning är inte påslagen.", 409);
    if (a.uppdragVersion !== UPPDRAG_MED_KRAV_VERSION) {
      return fel("Kunden skickade in ärendet innan betalning fanns. Skicka det gratis i stället.", 409);
    }
    const v = valideraBelopp(body.pris, PRIS_MIN, PRIS_MAX, "Priset");
    if (!v.ok) return fel(v.fel, 400);
    h = { typ: "prisSatt", pris: v.belopp, idag };
  } else if (handling === "krav") {
    const g = kravGranser(a);
    if (g.max < g.min) return fel("Perioden är för kort för ett krav. Markera utfallet i stället.", 409);
    const v = valideraBelopp(body.belopp, g.min, g.max, "Beloppet");
    if (!v.ok) return fel(v.fel, 400);
    h = { typ: "kravGodkant", belopp: v.belopp, idag };
  } else if (handling === "utfall") {
    if (body.utfall === "nej") {
      h = { typ: "utfallMarkerat", ja: false, belopp: null, idag };
    } else if (body.utfall === "ja") {
      const v = valideraBelopp(body.belopp, 1, 1_000_000, "Beloppet");
      if (!v.ok) return fel(v.fel, 400);
      h = { typ: "utfallMarkerat", ja: true, belopp: v.belopp, idag };
    } else {
      return olasligt();
    }
  } else if (handling === "allt_tillbaka") {
    h = { typ: "allaPengarTillbaka" };
  } else if (handling !== "visa") {
    return olasligt();
  }

  if (h) {
    try {
      if (!(await hantera(t, a, h, bas))) return fel("Ärendet är redan hanterat.", 409);
    } catch (e) {
      console.error(`Granskningen misslyckades (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
      return fel("Det gick inte att skicka just nu. Försök igen om en stund.", 502);
    }
  }
  return Response.json(await vy(t, kortId, bas));
}

async function vy(t: AktivaTjanster, kortId: string, bas: string) {
  const a = await t.lagring.hamtaViaKortId(kortId);
  if (!a) throw new Error("Ärendet försvann");
  const foton = (await t.lagring.bilagor(a.id)).filter((b) => b.kalla === "kund");
  const betalningar = await t.lagring.betalningar(a.id);
  return {
    status: a.status,
    kundNamn: a.kundNamn,
    kundEpost: a.kundEpost,
    kundTelefon: a.kundTelefon,
    hyresvardNamn: a.hyresvardNamn,
    hyresvardEpost: a.hyresvardEpost,
    brist: a.brist,
    temperatur: a.temperatur,
    sedan: a.sedan,
    skapad: a.skapad,
    skickad: a.skickad,
    avvisadOrsak: a.avvisadOrsak,
    amne: a.amne,
    brevtext: a.brevtext,
    foton: await Promise.all(foton.map(async (b) => ({ id: b.id, filnamn: b.filnamn, lank: await t.filer.lank(b.sokvag) }))),
    // Prissätts bara om betalning är på OCH kunden godkände uppdraget med krav.
    betalningPa: t.betalning !== null && a.uppdragVersion === UPPDRAG_MED_KRAV_VERSION,
    manadshyra: a.manadshyra,
    prisforslag: prisforslag(a),
    pris: a.pris,
    betalaSenast: a.betalaSenast,
    betald: a.betald,
    atgardad: a.atgardad,
    kravStatus: a.kravStatus,
    kravFran: a.kravFran,
    kravTill: a.kravTill,
    kravSpannFinns: a.kravMin !== null && a.kravMax !== null,
    kravGranser: a.kravStatus ? kravGranser(a) : null,
    kravBelopp: a.kravBelopp,
    kravSkickad: a.kravSkickad,
    garantiSlut: a.garantiSlut,
    utfall: a.utfall,
    utfallBelopp: a.utfallBelopp,
    utfallDatum: a.utfallDatum,
    betalningar: betalningar.map(({ id, typ, belopp, orsak, status, skapad }) => ({ id, typ, belopp, orsak, status, skapad })),
    // I testläge visas betalningslänken här, eftersom inget mejl skickas till kunden.
    ...(t.lage === "test" && a.status === "vantar_betalning" ? { betalaLank: betalaLank(t, a, bas) } : {}),
    testlage: t.lage === "test",
  };
}
```

- [ ] **Step 5: Kör testerna**

Run: `npx vitest run src/app/api/arende/route.test.ts`
Expected: PASS för allt utom eventuellt `kund`-raderna i "med ett pris …" (se notisen i steg 1). Dagens tester för granskning utan betalning ska vara gröna.

- [ ] **Step 6: Commit**

```bash
git add src/app/api/arende/granska/route.ts src/app/api/arende/bekrafta/route.ts src/app/api/arende/route.test.ts
git commit -m "feat(halvhyra): granskningens API sätter pris, skickar krav och markerar utfall" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: Ärendesidans API – betalstatus och krav för tiden hittills

**Files:**
- Modify: `src/app/api/arende/sida/route.ts` (hela filen ersätts)

- [ ] **Step 1: Ersätt ärendesidans API**

Ersätt hela innehållet i `src/app/api/arende/sida/route.ts` med:

```ts
/** Kundens ärendesida: visa ärendet, svara hyresvärden, markera bristen som åtgärdad eller begära krav. */
import { avstangd, basAdress, fel, forManga, ipFran, lasJson, olasligt } from "@/lib/arende/http";
import { uppskattningText } from "@/lib/arende/kundmejl";
import { betalaLank, hantera } from "@/lib/arende/motor";
import { kanBegaraKravIdag, kanSvara } from "@/lib/arende/status";
import { hamtaTjanster, idagSverige, lasSidaToken, type AktivaTjanster } from "@/lib/arende/tjanst";
import { valideraAtgardad, valideraKundsvar } from "@/lib/arende/validering";
import { skapaBegransare } from "@/lib/vantelista/begransning";

const tillat = skapaBegransare({ max: 30, fonsterMs: 10 * 60 * 1000 });

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av") return avstangd();
  if (!tillat(ipFran(request))) return forManga();
  const body = await lasJson(request, 10_000);
  if (!body || typeof body.token !== "string") return olasligt();
  const kortId = lasSidaToken(body.token, t.lankHemlighet);
  const a = kortId ? await t.lagring.hamtaViaKortId(kortId) : null;
  if (!kortId || !a) return fel("Ärendet hittades inte. Öppna länken från mejlet igen.", 404);

  const handling = body.handling ?? "visa";
  const bas = basAdress(t, request);
  try {
    if (handling === "svara") {
      const v = valideraKundsvar(body.text);
      if (!v.ok) return fel(v.fel, 400);
      if (!(await hantera(t, a, { typ: "kundenSvarade", text: v.text }, bas))) return fel("Ärendet är avslutat.", 409);
    } else if (handling === "atgardad") {
      const idag = idagSverige();
      const v = valideraAtgardad(body, a.skickadDatum ?? idag, idag);
      if (!v.ok) return fel(v.fel, 400);
      const efter = await hantera(t, a, { typ: "kundenAtgardad", datum: v.datum, idag }, bas);
      if (!efter) return fel("Ärendet är redan avslutat.", 409);
    } else if (handling === "krav") {
      const efter = await hantera(t, a, { typ: "kravBegart", idag: idagSverige() }, bas);
      if (!efter) return fel("Kravet är redan på väg, eller kan inte begäras just nu.", 409);
    } else if (handling !== "visa") {
      return olasligt();
    }
  } catch (e) {
    console.error(`Ärendesidan misslyckades (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
    return fel("Det gick inte att skicka just nu. Försök igen om en stund.", 502);
  }
  return Response.json(await vy(t, kortId, bas));
}

async function vy(t: AktivaTjanster, kortId: string, bas: string) {
  const a = await t.lagring.hamtaViaKortId(kortId);
  if (!a) throw new Error("Ärendet försvann");
  const meddelanden = await t.lagring.meddelanden(a.id);
  const bilagor = await t.lagring.bilagor(a.id);
  const betald = a.betald !== null;
  return {
    status: a.status,
    hyresvardNamn: a.hyresvardNamn,
    hyresvardEpost: a.hyresvardEpost,
    kundNamn: a.kundNamn,
    amne: a.amne,
    skickad: a.skickad,
    skickadDatum: a.skickadDatum,
    atgardad: a.atgardad,
    avvisadOrsak: a.avvisadOrsak,
    paminnelser: a.paminnelser,
    uppskattning: a.status === "atgardad" && !betald ? uppskattningText(a, idagSverige()) : null,
    betald,
    pris: a.pris,
    betalaSenast: a.betalaSenast,
    betalaLank: a.status === "vantar_betalning" && !betald ? betalaLank(t, a, bas) : null,
    kravStatus: a.kravStatus,
    kravFran: a.kravFran,
    kravTill: a.kravTill,
    kravBelopp: a.kravBelopp,
    kravSkickad: a.kravSkickad,
    garantiSlut: a.garantiSlut,
    utfall: a.utfall,
    utfallBelopp: a.utfallBelopp,
    kanSvara: kanSvara(a),
    // Knappen "Kräv nedsättning för tiden hittills": bara när bristen finns kvar och minst en dag har gått.
    kanBegaraKrav: kanBegaraKravIdag(a, idagSverige()) && (a.status === "skickad" || a.status === "besvarad"),
    testlage: t.lage === "test",
    meddelanden: meddelanden.map((m) => ({
      id: m.id,
      riktning: m.riktning,
      typ: m.typ,
      fran: m.fran,
      amne: m.amne,
      text: m.text,
      aiSammanfattning: m.aiSammanfattning,
      aiKategori: m.aiKategori,
      aiFraga: m.aiFraga,
      skapad: m.skapad,
    })),
    bilagor: await Promise.all(
      bilagor.map(async (b) => ({ id: b.id, meddelandeId: b.meddelandeId, kalla: b.kalla, filnamn: b.filnamn, mime: b.mime, lank: await t.filer.lank(b.sokvag) })),
    ),
  };
}
```

- [ ] **Step 2: Kör testerna**

Run: `npx vitest run src/app/api/arende/route.test.ts && npm run typecheck`
Expected: PASS, även testet "med ett pris …" från Task 12.

- [ ] **Step 3: Commit**

```bash
git add src/app/api/arende/sida/route.ts
git commit -m "feat(halvhyra): ärendesidan visar betalning och kan begära krav" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: Betalningssidans API och simulerad betalning

**Files:**
- Create: `src/app/api/betala/route.ts`
- Create: `src/app/api/betala/simulera/route.ts`
- Test: `src/app/api/betala/route.test.ts`

- [ ] **Step 1: Skriv testerna (hela flödet i testläge)**

Skapa `src/app/api/betala/route.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as bekrafta } from "@/app/api/arende/bekrafta/route";
import { POST as granska } from "@/app/api/arende/granska/route";
import { POST as skapa } from "@/app/api/arende/route";
import { POST as sida } from "@/app/api/arende/sida/route";
import { ANMALAN } from "@/lib/arende/testdata";
import { UPPDRAG_MED_KRAV_VERSION } from "@/lib/arende/validering";
import { POST as betala } from "./route";
import { POST as simulera } from "./simulera/route";

let ip = 0;
const nastaIp = () => `10.7.${Math.floor(++ip / 250)}.${ip % 250}`;
const json = (handler: (r: Request) => Promise<Response>, body: unknown) =>
  handler(new Request("http://localhost:3000/api/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": nastaIp() }, body: JSON.stringify(body) }));

async function vantarBetalning() {
  vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
  const form = new FormData();
  form.set(
    "data",
    JSON.stringify({ ...ANMALAN, brist: "buller", temperatur: null, manadshyra: 9000, uppdrag: true, uppdragVersion: UPPDRAG_MED_KRAV_VERSION }),
  );
  const skapad = await (await skapa(new Request("http://localhost:3000/api/arende", { method: "POST", headers: { "x-forwarded-for": nastaIp() }, body: form }))).json();
  const token = (skapad.testlank as string).split("#")[1];
  const svar = await (await json(bekrafta, { token, skicka: true })).json();
  const g = svar.granskaLank.split("#")[1] as string;
  const sid = svar.sidaLank.split("#")[1] as string;
  const vy = await (await json(granska, { token: g, handling: "pris", pris: "900" })).json();
  return { g, sid, b: (vy.betalaLank as string).split("#")[1] };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("betalningssidan", () => {
  it("visar pris, säljare och om det går att betala", async () => {
    const { b } = await vantarBetalning();
    const vy = await (await json(betala, { token: b })).json();
    expect(vy).toMatchObject({ status: "vantar_betalning", kanBetala: true, betald: false, pris: 900, saljare: { namn: "Testsäljare" }, testlage: true });
    expect(vy.manad).toEqual({ min: 900, max: 3150 });
  });
  it("sid- och granskningstoken fungerar inte på betalningssidan", async () => {
    const { g, sid } = await vantarBetalning();
    expect((await json(betala, { token: g })).status).toBe(404);
    expect((await json(betala, { token: sid })).status).toBe(404);
  });
  it("kräver rutan, och testläget använder simuleringen i stället för Stripe", async () => {
    const { b } = await vantarBetalning();
    expect((await json(betala, { token: b, handling: "betala" })).status).toBe(400);
    expect((await json(betala, { token: b, handling: "betala", direkt: true })).status).toBe(400);
    expect((await json(simulera, { token: b })).status).toBe(400);
  });
  it("simulerad betalning skickar anmälan, och sedan går det inte att betala igen", async () => {
    const { b, sid } = await vantarBetalning();
    const svar = await (await json(simulera, { token: b, direkt: true })).json();
    expect(svar.ok).toBe(true);
    const vy = await (await json(betala, { token: b })).json();
    expect(vy).toMatchObject({ betald: true, kanBetala: false });
    expect(vy.sidaLank).toMatch(/\/arende#/);
    expect((await (await json(sida, { token: sid })).json()).status).toBe("skickad");
    expect((await json(betala, { token: b, handling: "betala", direkt: true })).status).toBe(409);
  });
  it("länken har gått ut efter sista betalningsdag", async () => {
    const { b } = await vantarBetalning();
    vi.useFakeTimers({ now: Date.now() + 16 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    expect(await (await json(betala, { token: b })).json()).toMatchObject({ kanBetala: false, betald: false });
    expect((await json(simulera, { token: b, direkt: true })).status).toBe(410);
  });
  it("hela vägen: betalt, åtgärdat, krav, ja med lägre belopp och återbetalning av mellanskillnaden", async () => {
    const { b, g, sid } = await vantarBetalning();
    await json(simulera, { token: b, direkt: true });
    // Tio dagar senare är bristen åtgärdad.
    vi.useFakeTimers({ now: Date.now() + 10 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    const idag = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
    const kund = await (await json(sida, { token: sid, handling: "atgardad", datum: idag })).json();
    expect(kund).toMatchObject({ status: "atgardad", kravStatus: "vantar_granskning", kanBegaraKrav: false });
    let vy = await (await json(granska, { token: g })).json();
    // Buller 10–35 %, 9 000 kr, 10 dagar: 300–1 050 kr.
    expect(vy.kravGranser).toEqual({ min: 300, max: 1050 });
    expect((await json(granska, { token: g, handling: "krav", belopp: "1051" })).status).toBe(400);
    vy = await (await json(granska, { token: g, handling: "krav", belopp: "1050" })).json();
    expect(vy).toMatchObject({ kravStatus: "skickat", kravBelopp: 1050 });
    vy = await (await json(granska, { token: g, handling: "utfall", utfall: "ja", belopp: "600" })).json();
    expect(vy).toMatchObject({ utfall: "ja", utfallBelopp: 600 });
    expect(vy.betalningar.map((r: { typ: string; belopp: number; orsak: string | null; status: string }) => [r.typ, r.belopp, r.orsak, r.status])).toEqual([
      ["betalning", 900, null, "klar"],
      ["aterbetalning", 300, "mellanskillnad", "klar"],
    ]);
    const meddelanden = (await (await json(sida, { token: sid })).json()).meddelanden.map((m: { typ: string }) => m.typ);
    expect(meddelanden).toEqual(["anmalan", "krav"]);
  });
  it("kunden kan begära krav för tiden hittills när bristen finns kvar", async () => {
    const { b, sid } = await vantarBetalning();
    await json(simulera, { token: b, direkt: true });
    // Samma dag som anmälan: inget att kräva än.
    expect((await (await json(sida, { token: sid })).json()).kanBegaraKrav).toBe(false);
    expect((await json(sida, { token: sid, handling: "krav" })).status).toBe(409);
    vi.useFakeTimers({ now: Date.now() + 5 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    expect((await (await json(sida, { token: sid })).json()).kanBegaraKrav).toBe(true);
    const efter = await (await json(sida, { token: sid, handling: "krav" })).json();
    expect(efter).toMatchObject({ kravStatus: "vantar_granskning", kanBegaraKrav: false });
    expect((await json(sida, { token: sid, handling: "krav" })).status).toBe(409);
  });
  it("åtgärdat samma dag som anmälan: ägaren avgör, och kan betala tillbaka allt", async () => {
    const { b, g, sid } = await vantarBetalning();
    await json(simulera, { token: b, direkt: true });
    const idag = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
    const kund = await (await json(sida, { token: sid, handling: "atgardad", datum: idag })).json();
    expect(kund).toMatchObject({ status: "atgardad", kravStatus: "vantar_granskning" });
    let vy = await (await json(granska, { token: g })).json();
    // 0 dagar: inget krav kan skickas, ingen automatisk återbetalning.
    expect(vy.kravGranser).toEqual({ min: 1, max: 0 });
    expect(vy.betalningar.map((r: { typ: string }) => r.typ)).toEqual(["betalning"]);
    expect((await json(granska, { token: g, handling: "krav", belopp: "1" })).status).toBe(409);
    vy = await (await json(granska, { token: g, handling: "allt_tillbaka" })).json();
    expect(vy.status).toBe("avbruten");
    expect(vy.betalningar.map((r: { typ: string; belopp: number; orsak: string | null }) => [r.typ, r.belopp, r.orsak])).toEqual([
      ["betalning", 900, null],
      ["aterbetalning", 900, "manuell"],
    ]);
  });
});
```

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/app/api/betala/route.test.ts`
Expected: FAIL – vägarna finns inte.

- [ ] **Step 3: Skriv betalningssidans API**

Lägg först till en hjälpfunktion sist i `src/lib/betalning/betalning.ts`. Den ska inte ligga i en `route.ts`, eftersom Next.js bara tillåter vissa namn som export från API-vägar:

```ts
/** Länken gäller till och med sista betalningsdag, och bara om ärendet inte redan är betalt. */
export const kanBetala = (a: Arende, idag: string) =>
  a.status === "vantar_betalning" && !a.betald && a.pris !== null && a.betalaSenast !== null && idag <= a.betalaSenast;
```

Skapa `src/app/api/betala/route.ts`:

```ts
/**
 * Betalningssidan (/betala#token). Visa pris och villkor, och starta Stripe Checkout när kunden har
 * kryssat i rutan. Priset kommer alltid från databasen – webbläsaren skickar aldrig ett belopp.
 */
import { avstangd, basAdress, fel, forManga, ipFran, lasJson, olasligt } from "@/lib/arende/http";
import { betalaLank, sidaLank } from "@/lib/arende/motor";
import { hamtaTjanster, idagSverige, lasBetalaToken } from "@/lib/arende/tjanst";
import { kanBetala } from "@/lib/betalning/betalning";
import { prisforslag } from "@/lib/betalning/pris";
import { skapaBegransare } from "@/lib/vantelista/begransning";

const tillat = skapaBegransare({ max: 30, fonsterMs: 10 * 60 * 1000 });

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av" || !t.betalning) return avstangd();
  if (!tillat(ipFran(request))) return forManga();
  const body = await lasJson(request, 2000);
  if (!body || typeof body.token !== "string") return olasligt();
  const kortId = lasBetalaToken(body.token, t.lankHemlighet);
  const a = kortId ? await t.lagring.hamtaViaKortId(kortId) : null;
  if (!kortId || !a) return fel("Ärendet hittades inte. Öppna länken från mejlet igen.", 404);
  const bas = basAdress(t, request);
  const idag = idagSverige();

  if (body.handling === "betala") {
    if (body.direkt !== true) return fel("Kryssa i rutan om att vi får skicka anmälan direkt.", 400);
    if (a.betald) return fel("Ärendet är redan betalt.", 409);
    if (!kanBetala(a, idag)) return fel("Länken har gått ut och ärendet är stängt.", 410);
    if (t.lage === "test") return fel("I testläget används knappen Simulera betalning.", 400);
    try {
      const session = await t.betalning.stripe.skapaSession({
        arendeId: a.id,
        kortId: a.kortId,
        belopp: a.pris as number,
        epost: a.kundEpost,
        lyckadUrl: `${bas}/betala?betald=1#${body.token}`,
        avbrytUrl: betalaLank(t, a, bas),
      });
      return Response.json({ url: session.url });
    } catch (e) {
      console.error(`Betalningen kunde inte startas (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
      return fel("Betalningen kunde inte startas just nu. Försök igen om en stund.", 502);
    }
  }
  if (body.handling !== undefined && body.handling !== "visa") return olasligt();

  return Response.json({
    status: a.status,
    kanBetala: kanBetala(a, idag),
    betald: a.betald !== null,
    pris: a.pris,
    manad: prisforslag(a).manad,
    hyresvardNamn: a.hyresvardNamn,
    betalaSenast: a.betalaSenast,
    saljare: t.betalning.saljare,
    sidaLank: a.betald ? sidaLank(t, a, bas) : null,
    testlage: t.lage === "test",
  });
}
```

Skapa `src/app/api/betala/simulera/route.ts`:

```ts
/** Bara i testläge med HALVHYRA_TESTBETALNING=ja: låtsas att kunden betalar, så att flödet går att prova lokalt. */
import { randomUUID } from "node:crypto";
import { basAdress, fel, lasJson, olasligt } from "@/lib/arende/http";
import { hamtaTjanster, idagSverige, lasBetalaToken } from "@/lib/arende/tjanst";
import { kanBetala, taEmotBetalning } from "@/lib/betalning/betalning";

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage !== "test" || !t.betalning) return new Response(null, { status: 404 });
  const body = await lasJson(request, 2000);
  if (!body || typeof body.token !== "string") return olasligt();
  const kortId = lasBetalaToken(body.token, t.lankHemlighet);
  const a = kortId ? await t.lagring.hamtaViaKortId(kortId) : null;
  if (!a) return fel("Ärendet hittades inte.", 404);
  if (body.direkt !== true) return fel("Kryssa i rutan om att vi får skicka anmälan direkt.", 400);
  if (!a.betald && !kanBetala(a, idagSverige())) return fel("Länken har gått ut och ärendet är stängt.", 410);
  const resultat = await taEmotBetalning(
    t,
    a,
    { sessionId: `cs_test_${randomUUID()}`, betalningsId: `pi_test_${randomUUID()}`, belopp: a.pris ?? 0 },
    basAdress(t, request),
  );
  return Response.json({ ok: true, resultat });
}
```

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/app/api/betala/route.test.ts`
Expected: PASS. Kontroll av siffrorna: buller 9 000 kr, 10 dagar → 9 000 × 10–35 % × 10 ÷ 30 = 300–1 050 kr. Pris 900, ja 600 → 300 tillbaka.

Om testet "hela vägen" får fel datum för `atgardad`: `idagSverige()` på servern och `idag` i testet räknas båda från den falska klockan, så de ska vara samma dag. Kör testet igen nära midnatt bara om det misslyckas på datum.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/betala src/lib/betalning/betalning.ts
git commit -m "feat(halvhyra): betalningssidans API och simulerad betalning i testläge" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Stripes webhook

**Files:**
- Create: `src/app/api/stripe/route.ts`
- Test: `src/app/api/stripe/route.test.ts`

- [ ] **Step 1: Skriv testerna**

Skapa `src/app/api/stripe/route.test.ts`:

```ts
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { minnesLagring } from "@/lib/arende/lagring";
import { exempelArende } from "@/lib/arende/testdata";
import { POST } from "./route";

const HEMLIS = "whsec_test"; // testlägets webhook-hemlighet, se tjanst.ts
function anrop(handelse: unknown, hemlis = HEMLIS) {
  const payload = JSON.stringify(handelse);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", hemlis).update(`${t}.${payload}`).digest("hex");
  return POST(new Request("http://localhost:3000/api/stripe", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}` }, body: payload }));
}
const session = (arendeId: string, over: Record<string, unknown> = {}) => ({
  type: "checkout.session.completed",
  data: { object: { id: `cs_${arendeId.slice(0, 8)}`, payment_status: "paid", payment_intent: "pi_1", amount_total: 60000, client_reference_id: arendeId, metadata: { arende_id: arendeId }, ...over } },
});

let n = 0;
async function nyttVantande() {
  n++;
  const id = `3333333${n}-3333-4333-8333-333333333333`.slice(0, 36);
  const a = exempelArende({ id, kortId: `wbhk${String(n).padStart(6, "2")}`.slice(0, 10), status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2999-12-31" });
  await minnesLagring().skapa(a);
  return a;
}

afterEach(() => vi.unstubAllEnvs());

describe("Stripes webhook (testläge)", () => {
  it("finns inte när betalning är av", async () => {
    expect((await anrop(session("x"))).status).toBe(404);
  });
  it("stoppar fel signatur", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    expect((await anrop(session("x"), "whsec_fel")).status).toBe(400);
  });
  it("registrerar betalningen och skickar anmälan", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    expect((await anrop(session(a.id))).status).toBe(200);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("skickad");
    expect(await minnesLagring().betalningar(a.id)).toMatchObject([{ belopp: 600, stripeBetalning: "pi_1", orsak: null }]);
    // Samma händelse igen gör ingenting.
    expect((await anrop(session(a.id))).status).toBe(200);
    expect(await minnesLagring().betalningar(a.id)).toHaveLength(1);
  });
  it("ignorerar obetalda sessioner, andra händelser och sessioner som inte stämmer med ärendet", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    expect((await anrop(session(a.id, { payment_status: "unpaid" }))).status).toBe(200);
    expect((await anrop({ ...session(a.id), type: "charge.refunded" })).status).toBe(200);
    expect((await anrop(session(a.id, { client_reference_id: "annat" }))).status).toBe(200);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("vantar_betalning");
  });
  it("tar emot en fördröjd betalning som lyckas", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    expect((await anrop({ ...session(a.id), type: "checkout.session.async_payment_succeeded" })).status).toBe(200);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("skickad");
  });
  it("en återbetalning som misslyckas senare (till exempel Klarna) blir misslyckad och görs om av nattjobbet", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    await minnesLagring().laggTillBetalning({
      id: "rad-klarna", arendeId: a.id, kortId: a.kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: "re_klarna",
      stripeBetalning: "pi_1", status: "klar", skapad: "2026-12-01T10:00:00.000Z", uppdaterad: "2026-12-01T10:00:00.000Z",
    });
    const refund = { type: "refund.failed", data: { object: { id: "re_klarna", status: "failed", metadata: { nyckel: "aterbetalning-rad-klarna" } } } };
    expect((await anrop(refund)).status).toBe(200);
    expect((await minnesLagring().betalningar(a.id)).find((b) => b.id === "rad-klarna")?.status).toBe("misslyckad");
    // En återbetalning som inte är vår (ingen nyckel) ignoreras.
    expect((await anrop({ type: "refund.failed", data: { object: { id: "re_x", status: "failed", metadata: {} } } })).status).toBe(200);
  });
});
```

- [ ] **Step 2: Kör testerna och se dem misslyckas**

Run: `npx vitest run src/app/api/stripe/route.test.ts`
Expected: FAIL – vägen finns inte.

- [ ] **Step 3: Skriv webhooken**

Skapa `src/app/api/stripe/route.ts`:

```ts
/**
 * Stripes webhook: checkout.session.completed (betald) och checkout.session.async_payment_succeeded.
 * Signaturen kontrolleras först. Betalningen registreras, sedan skickas anmälan. Går utskicket inte
 * svarar vi 500, så att Stripe försöker igen (dubbletter stoppas av Stripe-id:t).
 * Dessutom refund.failed / refund.updated (status failed): en återbetalning som först var "pending" (till exempel
 * Klarna) misslyckades senare. Raden blir "misslyckad", och nattjobbet försöker igen och mejlar ägaren.
 */
import { brand } from "@/config/brand";
import { basAdress } from "@/lib/arende/http";
import { hamtaTjanster } from "@/lib/arende/tjanst";
import { taEmotBetalning } from "@/lib/betalning/betalning";
import { verifieraStripeSignatur } from "@/lib/betalning/stripe";

type Session = {
  id?: unknown;
  payment_status?: unknown;
  payment_intent?: unknown;
  amount_total?: unknown;
  client_reference_id?: unknown;
  metadata?: { arende_id?: unknown } | null;
};
const HANDELSER = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded"]);

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av" || !t.betalning) return new Response(null, { status: 404 });
  const payload = await request.text();
  if (payload.length > 200_000) return new Response(null, { status: 413 });
  if (!(await verifieraStripeSignatur(payload, request.headers.get("stripe-signature"), t.betalning.webhookHemlighet))) {
    return new Response(null, { status: 400 });
  }

  let handelse: { type?: unknown; data?: { object?: Session } };
  try {
    handelse = JSON.parse(payload);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (handelse.type === "refund.failed" || handelse.type === "refund.updated") {
    const r = handelse.data?.object as { status?: unknown; metadata?: { nyckel?: unknown } | null } | undefined;
    const nyckel = r?.metadata?.nyckel;
    if (r?.status === "failed" && typeof nyckel === "string" && nyckel.startsWith("aterbetalning-")) {
      await t.lagring.uppdateraBetalning(nyckel.slice("aterbetalning-".length), {
        status: "misslyckad",
        uppdaterad: new Date().toISOString(),
      });
    }
    return Response.json({ ok: true });
  }
  if (typeof handelse.type !== "string" || !HANDELSER.has(handelse.type)) return Response.json({ ok: true });
  const s = handelse.data?.object;
  if (!s || s.payment_status !== "paid") return Response.json({ ok: true });

  const arendeId = s.metadata?.arende_id;
  if (
    typeof arendeId !== "string" ||
    s.client_reference_id !== arendeId ||
    typeof s.id !== "string" ||
    typeof s.payment_intent !== "string" ||
    typeof s.amount_total !== "number"
  ) {
    console.error("Stripe-händelse som inte stämmer med något ärende:", typeof s.id === "string" ? s.id : "okänd session");
    return Response.json({ ok: true });
  }
  const a = await t.lagring.hamtaViaId(arendeId);
  if (!a) {
    console.error(`Betalning för okänt ärende ${arendeId}`);
    return Response.json({ ok: true });
  }
  try {
    await taEmotBetalning(t, a, { sessionId: s.id, betalningsId: s.payment_intent, belopp: Math.round(s.amount_total / 100) }, t.lage === "test" ? basAdress(t, request) : brand.url);
  } catch (e) {
    console.error(`Betalningen kunde inte hanteras klart (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
    return new Response(null, { status: 500 });
  }
  return Response.json({ ok: true });
}
```

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/app/api/stripe/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/stripe
git commit -m "feat(halvhyra): webhook för Stripe-betalningar" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 16: Nattjobbet – fler ärenden och nya försök med återbetalningar

**Files:**
- Modify: `src/app/api/cron/dagligen/route.ts`
- Test: `src/app/api/cron/dagligen/route.test.ts`

- [ ] **Step 1: Skriv testerna**

Skapa `src/app/api/cron/dagligen/route.test.ts`:

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { minnesLagring } from "@/lib/arende/lagring";
import { exempelArende } from "@/lib/arende/testdata";
import { GET } from "./route";

const kor = () => GET(new Request("http://localhost:3000/api/cron/dagligen"));
afterEach(() => vi.unstubAllEnvs());

describe("dagligen (testläge)", () => {
  it("stänger ärenden som inte betalats i tid", async () => {
    const a = exempelArende({ id: "44444444-4444-4444-8444-444444444441", kortId: "cron222221", status: "vantar_betalning", pris: 600, prisSatt: "2026-01-01", betalaSenast: "2026-01-15", betalPaminnelse: true });
    await minnesLagring().skapa(a);
    const svar = await (await kor()).json();
    expect(svar.fel).toBe(0);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("obetald");
  });
  it("försöker igen med misslyckade återbetalningar när betalning är på", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = exempelArende({ id: "44444444-4444-4444-8444-444444444442", kortId: "cron222222", status: "atgardad", pris: 600, betald: "2026-01-02T10:00:00.000Z", utfall: "nej" });
    const l = minnesLagring();
    await l.skapa(a);
    await l.laggTillBetalning({ id: "cron-b", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_cron", stripeBetalning: "pi_cron", status: "klar", skapad: "2026-01-02T10:00:00.000Z", uppdaterad: "2026-01-02T10:00:00.000Z" });
    await l.laggTillBetalning({ id: "cron-r", arendeId: a.id, kortId: a.kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: null, stripeBetalning: "pi_cron", status: "misslyckad", skapad: "2026-01-20T10:00:00.000Z", uppdaterad: "2026-01-20T10:00:00.000Z" });
    const svar = await (await kor()).json();
    expect(svar.aterbetalningar).toBeGreaterThanOrEqual(1);
    expect((await l.betalningar(a.id)).find((b) => b.id === "cron-r")?.status).toBe("klar");
  });
});
```

- [ ] **Step 2: Kör testerna och se det andra misslyckas**

Run: `npx vitest run src/app/api/cron/dagligen/route.test.ts`
Expected: det första testet PASS (Task 4 och 8 gav redan det), det andra FAIL (`aterbetalningar` saknas).

- [ ] **Step 3: Skriv koden**

I `src/app/api/cron/dagligen/route.ts`:

Ändra kommentaren överst till:

```ts
/**
 * Körs en gång per dag (Cloudflare Cron Trigger i worker.ts). CRON_SECRET skickas som Bearer-token.
 * Raderar obekräftade ärenden vars länk har gått ut, kör den dagliga kontrollen (påminnelser, frågor,
 * betalningstid, krav och garanti) och försöker igen med misslyckade återbetalningar.
 */
```

Lägg till importen:

```ts
import { skickaAterbetalning } from "@/lib/betalning/aterbetalning";
```

Lägg också till importen `import { taEmotBetalning } from "@/lib/betalning/betalning";`.

I loopen över `t.lagring.aktiva()`, lägg till först i `try`-blocket (före `hantera(... dagligKontroll ...)`) ett skyddsnät för betalningar som registrerats men där ärendet aldrig hann markeras som betalt (till exempel om Stripe gav upp sina nya försök):

```ts
      if (t.betalning && a.status === "vantar_betalning" && !a.betald) {
        const egen = (await t.lagring.betalningar(a.id)).find((r) => r.typ === "betalning" && r.orsak === null);
        if (egen?.stripeId && egen.stripeBetalning) {
          // Samma räddning som när Stripe skickar händelsen igen: betald sparas och anmälan skickas.
          await taEmotBetalning(t, a, { sessionId: egen.stripeId, betalningsId: egen.stripeBetalning, belopp: egen.belopp }, brand.url);
          behandlade++;
          continue;
        }
      }
```

Ersätt raden `  return Response.json({ raderade, behandlade, fel });` med:

```ts
  let aterbetalningar = 0;
  if (t.betalning) {
    // Misslyckade, plus väntande som fastnat i mer än en timme. Stripe kontrolleras först (kontrolleraForst).
    // Det här är enda vägen för återbetalningar som fastnat – därför felhantering per rad, så att ett fel inte
    // stoppar resten.
    const fastnadeFore = new Date(nu.getTime() - 60 * 60 * 1000).toISOString();
    for (const rad of await t.lagring.misslyckadeAterbetalningar(fastnadeFore)) {
      try {
        const a = rad.arendeId ? await t.lagring.hamtaViaId(rad.arendeId) : null;
        if (!a) {
          console.error(`Återbetalning ${rad.id} saknar ärende – kontrollera i Stripe.`);
          fel++;
          continue;
        }
        if ((await skickaAterbetalning(t, a, rad, brand.url, true)).status === "klar") aterbetalningar++;
        else fel++;
      } catch (e) {
        fel++;
        console.error(`Nytt försök med återbetalning ${rad.id} misslyckades:`, e instanceof Error ? e.message : "okänt fel");
      }
    }
  }
  return Response.json({ raderade, behandlade, aterbetalningar, fel });
```

**Återbetalningar som aldrig kan lyckas.** Lägg till status `stoppad` för återbetalningsrader som Stripe avvisar för gott (felkoderna `charge_already_refunded` och `amount_too_large`), så att de inte försöks igen varje natt med ett nytt mejl till ägaren varje gång:

- `src/lib/arende/lagring.ts`: `status: "klar" | "vantar" | "misslyckad" | "stoppad";` i `Betalningsrad`.
- `supabase/2026-11-30-betalning.sql` (inom `begin;` … `commit;`) och `supabase/schema.sql`: ändra statuskontrollen i `halvhyra_betalning` till `check (status in ('klar', 'vantar', 'misslyckad', 'stoppad'))`. Tabellen kan redan finnas, så lägg dessutom till (i båda filerna, efter `create table`): `alter table public.halvhyra_betalning drop constraint if exists halvhyra_betalning_status_check;` och `alter table public.halvhyra_betalning add constraint halvhyra_betalning_status_check check (status in ('klar', 'vantar', 'misslyckad', 'stoppad'));`.
- `src/lib/betalning/aterbetalning.ts`, i `catch` i `skickaAterbetalning`: om felmeddelandet innehåller `(charge_already_refunded)` eller `(amount_too_large)` sätts status `stoppad` i stället för `misslyckad`. Ägaren får då mejlet en gång, med tillägget "Stripe avvisar återbetalningen för gott – kontrollera i Stripe. Vi försöker inte igen." (lägg till en valfri parameter `slutgiltigt?: boolean` till `mejlAterbetalningMisslyckades` som byter ut meningen "Vi försöker igen i morgon." mot den texten).
- `misslyckadeAterbetalningar` påverkas inte (den hämtar bara `misslyckad` och fastnade `vantar`).

Lägg till tester:
- `route.test.ts`: ett ärende i `vantar_betalning` utan `betald` men med en egen betalningsrad → efter körningen är ärendet `skickad` och `betald` är satt.
- `route.test.ts`: två misslyckade återbetalningsrader där den första ärendet saknas (`arendeId: null`) och den andra är giltig → körningen fortsätter, den andra blir `klar`, svaret har `fel: 1` och `aterbetalningar: 1`.
- `aterbetalning.test.ts`: en låtsas-Stripe som kastar `Error("Stripe svarade 400 (charge_already_refunded)")` → raden blir `stoppad`, ägaren får ett mejl med "Vi försöker inte igen", och `misslyckadeAterbetalningar()` tar inte med raden.
- `mejl.test.ts`: `mejlAterbetalningMisslyckades(a, 300, "x", true)` innehåller "Vi försöker inte igen" och inte "Vi försöker igen i morgon".

- [ ] **Step 4: Kör testerna**

Run: `npx vitest run src/app/api/cron/dagligen/route.test.ts && npm test && npm run typecheck`
Expected: PASS och grönt.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/cron/dagligen src/lib/arende/lagring.ts src/lib/betalning/aterbetalning.ts src/lib/betalning/aterbetalning.test.ts src/lib/betalning/mejl.ts src/lib/betalning/mejl.test.ts supabase/2026-11-30-betalning.sql supabase/schema.sql
git commit -m "feat(halvhyra): nattjobbet sköter betalningstid, krav, garanti och nya återbetalningsförsök" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 17: Granskningssidan – pris, krav, besked och återbetalning

**Files:**
- Modify: `src/components/GranskaSida.tsx` (hela filen ersätts)

UI testas i webbläsartestet i Task 21. Här: skriv komponenten, kör typkontroll och lint.

- [ ] **Step 1: Ersätt komponenten**

Ersätt hela innehållet i `src/components/GranskaSida.tsx` med:

```tsx
"use client";

import { useEffect, useState, type FormEvent } from "react";
import { knappPrimar, knappSekundar } from "@/components/knappar";
import { BRISTTYPER } from "@/data/procentsatser";
import { datumText, kronor, kronorSpann, tidText } from "@/lib/format";

type Status =
  | "vantar_bekraftelse"
  | "vantar_granskning"
  | "avvisad"
  | "vantar_betalning"
  | "obetald"
  | "skickad"
  | "besvarad"
  | "atgardad"
  | "avbruten";
type Spann = { min: number; max: number };
type Betalningsrad = {
  id: string;
  typ: "betalning" | "aterbetalning";
  belopp: number;
  orsak: string | null;
  status: "klar" | "vantar" | "misslyckad";
  skapad: string;
};
type Vy = {
  status: Status;
  kundNamn: string;
  kundEpost: string;
  kundTelefon: string | null;
  hyresvardNamn: string;
  hyresvardEpost: string;
  brist: string;
  temperatur: number | null;
  sedan: string;
  skapad: string;
  skickad: string | null;
  avvisadOrsak: string | null;
  amne: string;
  brevtext: string;
  foton: { id: string; filnamn: string; lank: string }[];
  testlage: boolean;
  betalningPa: boolean;
  /** Kunden godkände uppdraget med betalning. Kan aldrig skickas gratis. */
  uppdragMedKrav: boolean;
  manadshyra: number | null;
  prisforslag: { pris: number; manad: Spann | null };
  pris: number | null;
  betalaSenast: string | null;
  betald: string | null;
  betalaLank?: string;
  atgardad: string | null;
  kravStatus: "vantar_granskning" | "skickat" | null;
  kravFran: string | null;
  kravTill: string | null;
  kravSpannFinns: boolean;
  kravGranser: Spann | null;
  kravBelopp: number | null;
  kravSkickad: string | null;
  garantiSlut: string | null;
  utfall: "ja" | "nej" | "utgatt" | null;
  utfallBelopp: number | null;
  utfallDatum: string | null;
  betalningar: Betalningsrad[];
};
type Arbete = "" | "godkann" | "avvisa" | "pris" | "krav" | "utfall" | "allt";

const inmatning = "block w-full rounded-xl border border-linje bg-yta px-4 py-3 text-lg text-black focus:border-primar";
const lankKnapp = "min-h-11 font-medium text-primar underline";
const ORSAK: Record<string, string> = {
  nej: "hyresvärden sa nej",
  utgatt: "garantin gick ut",
  mellanskillnad: "mellanskillnad",
  manuell: "återbetalt av dig",
  dubbel: "dubbel betalning",
};
const RADSTATUS: Record<Betalningsrad["status"], string> = { klar: "klar", vantar: "pågår", misslyckad: "misslyckades – nytt försök i natt" };
const d = (datum: string | null) => (datum ? datumText(datum) : "");
const lasToken = () => window.location.hash.slice(1);

async function anrop(body: Record<string, unknown>) {
  const svar = await fetch("/api/arende/granska", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: lasToken(), ...body }),
  });
  return { ok: svar.ok, json: await svar.json().catch(() => ({})) };
}

function statusRubrik(vy: Vy): string {
  switch (vy.status) {
    case "vantar_bekraftelse":
      return "Väntar på kundens bekräftelse";
    case "vantar_granskning":
      return "Väntar på din granskning";
    case "avvisad":
      return "Avvisat – kunden har fått din förklaring";
    case "vantar_betalning":
      return vy.betald ? "Betalt – anmälan skickas" : `Väntar på betalning till och med ${d(vy.betalaSenast)}`;
    case "obetald":
      return "Stängt – kunden betalade inte";
    case "avbruten":
      return "Avbrutet – pengarna är återbetalade";
    default:
      return `Skickat till hyresvärden${vy.skickad ? ` ${tidText(vy.skickad)}` : ""}`;
  }
}

/** Det som är kvar att betala tillbaka (samma uträkning som på servern). Bara för visning. */
function kvarAttAterbetala(rader: Betalningsrad[]): number {
  const betalt = rader.filter((r) => r.typ === "betalning" && r.orsak === null && r.status === "klar").reduce((s, r) => s + r.belopp, 0);
  const tillbaka = rader.filter((r) => r.typ === "aterbetalning" && r.orsak !== "dubbel").reduce((s, r) => s + r.belopp, 0);
  return Math.max(0, betalt - tillbaka);
}

/** Ägarens sida: granska ärendet, sätt pris eller skicka, skicka kravet, markera beskedet och betala tillbaka. */
export function GranskaSida() {
  const [vy, setVy] = useState<Vy | null>(null);
  const [laddar, setLaddar] = useState(true);
  const [fel, setFel] = useState("");
  const [visaAvvisa, setVisaAvvisa] = useState(false);
  const [orsak, setOrsak] = useState("");
  const [arbetar, setArbetar] = useState<Arbete>("");
  const [pris, setPris] = useState("");
  const [kravBelopp, setKravBelopp] = useState("");
  const [utfallBelopp, setUtfallBelopp] = useState("");
  const [bekrafta, setBekrafta] = useState<"" | "nej" | "allt">("");

  function visa(json: Vy) {
    setVy(json);
    setPris(String(json.prisforslag.pris));
    setKravBelopp(json.kravGranser ? String(json.kravGranser.max) : "");
  }

  useEffect(() => {
    let avbruten = false;
    (async () => {
      if (!lasToken()) {
        setFel("Länken saknar en kod. Öppna länken från mejlet igen.");
        setLaddar(false);
        return;
      }
      const { ok, json } = await anrop({});
      if (avbruten) return;
      if (ok) visa(json);
      else setFel(json.meddelande ?? "Ärendet hittades inte.");
      setLaddar(false);
    })();
    return () => {
      avbruten = true;
    };
  }, []);

  async function utfor(arbete: Arbete, body: Record<string, unknown>) {
    setArbetar(arbete);
    setFel("");
    try {
      const { ok, json } = await anrop(body);
      if (ok) {
        visa(json);
        setBekrafta("");
      } else setFel(json.meddelande ?? "Något gick fel. Försök igen.");
    } catch {
      setFel("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      setArbetar("");
    }
  }

  const skicka = (arbete: Arbete, body: Record<string, unknown>) => (e: FormEvent) => {
    e.preventDefault();
    void utfor(arbete, body);
  };

  if (laddar) return <p aria-live="polite">Hämtar ärendet …</p>;
  if (!vy) {
    return (
      <div className="rounded-2xl border-2 border-glod bg-glod-ljus p-5" role="alert">
        <p className="font-semibold">{fel}</p>
      </div>
    );
  }

  const brist = BRISTTYPER.find((b) => b.id === vy.brist)?.namn ?? vy.brist;
  const vantar = vy.status === "vantar_granskning";
  const skickat = vy.status === "skickad" || vy.status === "besvarad" || vy.status === "atgardad";
  const betaltOppet = vy.betald !== null && vy.status !== "avbruten";
  const kvar = kvarAttAterbetala(vy.betalningar);
  const forKortPeriod = vy.kravGranser !== null && vy.kravGranser.max < vy.kravGranser.min;

  return (
    <div className="space-y-6">
      {vy.testlage && (
        <p className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus px-4 py-3 text-[0.95rem]">
          <strong>Testläge.</strong> Inga mejl skickas och inga riktiga betalningar görs när du trycker på knapparna.
        </p>
      )}

      <section className="rounded-xl bg-gra p-5 sm:p-6" aria-labelledby="status-rubrik" role="status">
        <p className="text-sm font-medium text-primar">Status</p>
        <h2 id="status-rubrik" className="mt-1 text-2xl">
          {statusRubrik(vy)}
        </h2>
        {vy.status === "avvisad" && vy.avvisadOrsak && <p className="mt-2 text-dampad">{vy.avvisadOrsak}</p>}
        <p className="mt-2 text-dampad">Inkom {tidText(vy.skapad)}. Hyran kan sänkas först från den dag hyresvärden får anmälan.</p>
      </section>

      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-xl border border-linje bg-yta p-5 text-[0.95rem] sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-dampad">Kund</dt>
        <dd className="font-semibold break-words">
          {vy.kundNamn} &lt;{vy.kundEpost}&gt;{vy.kundTelefon ? `, ${vy.kundTelefon}` : ""}
        </dd>
        <dt className="text-dampad">Hyresvärd</dt>
        <dd className="font-semibold break-words">
          {vy.hyresvardNamn} &lt;{vy.hyresvardEpost}&gt;
        </dd>
        <dt className="text-dampad">Brist</dt>
        <dd className="font-semibold">
          {brist}
          {vy.temperatur !== null ? `, ${String(vy.temperatur).replace(".", ",")} °C` : ""}
        </dd>
        <dt className="text-dampad">Sedan</dt>
        <dd className="font-semibold">{datumText(vy.sedan)}</dd>
        {vy.manadshyra !== null && (
          <>
            <dt className="text-dampad">Månadshyra</dt>
            <dd className="font-semibold">{kronor(vy.manadshyra)}</dd>
          </>
        )}
      </dl>

      {vy.foton.length > 0 && (
        <section aria-labelledby="foton-rubrik">
          <h2 id="foton-rubrik" className="text-xl">
            Foton
          </h2>
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {vy.foton.map((f, i) => (
              <li key={f.id}>
                <a href={f.lank} download={f.filnamn} className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- privat bild via tillfällig länk, inte via Next */}
                  <img src={f.lank} alt={`Foto ${i + 1} från kunden`} className="aspect-square w-full rounded-lg object-cover" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="brev-rubrik" className="overflow-hidden rounded-2xl border border-linje bg-yta">
        <h2 id="brev-rubrik" className="border-b border-linje bg-frost px-5 py-4 text-lg break-words">
          {vy.amne}
        </h2>
        <p className="px-5 py-5 leading-relaxed break-words whitespace-pre-wrap">{vy.brevtext}</p>
      </section>

      {fel && (
        <p className="rounded-xl border-2 border-glod bg-glod-ljus p-3 font-semibold" role="alert">
          {fel}
        </p>
      )}

      {vantar && !vy.betalningPa && vy.uppdragMedKrav && (
        <div className="space-y-3 rounded-xl border-2 border-glod bg-glod-ljus p-5">
          <p>
            Kunden har godkänt ett uppdrag med betalning, men betalning är inte påslagen just nu. Ärendet kan inte
            skickas gratis. Avvisa det, eller vänta tills betalning är på igen.
          </p>
          <button type="button" onClick={() => setVisaAvvisa((v) => !v)} disabled={arbetar !== ""} className={knappSekundar}>
            Avvisa
          </button>
        </div>
      )}

      {vantar && !vy.betalningPa && !vy.uppdragMedKrav && (
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => utfor("godkann", { handling: "godkann" })}
            disabled={arbetar !== ""}
            className={`${knappPrimar} disabled:opacity-70`}
          >
            {arbetar === "godkann" ? "Skickar …" : "Skicka till hyresvärden"}
          </button>
          <button type="button" onClick={() => setVisaAvvisa((v) => !v)} disabled={arbetar !== ""} className={knappSekundar}>
            Avvisa
          </button>
        </div>
      )}

      {vantar && vy.betalningPa && (
        <form
          onSubmit={skicka("pris", { handling: "pris", pris })}
          className="space-y-3 rounded-xl border border-linje bg-yta p-5 sm:p-6"
          aria-labelledby="pris-rubrik"
        >
          <h2 id="pris-rubrik" className="text-xl">
            Pris
          </h2>
          <p className="text-dampad">
            {vy.prisforslag.manad
              ? `Uppskattad nedsättning ${kronorSpann(vy.prisforslag.manad)} per månad. Förslaget är 50 % av mitten, avrundat nedåt.`
              : "Inget förslag – sätt priset själv."}
          </p>
          <label htmlFor="pris" className="block font-semibold">
            Pris i kronor, 195–5 000
          </label>
          <input id="pris" inputMode="numeric" value={pris} onChange={(e) => setPris(e.target.value)} className={inmatning} />
          <div className="flex flex-col gap-3 sm:flex-row">
            <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
              {arbetar === "pris" ? "Skickar …" : "Skicka betalningslänk"}
            </button>
            <button type="button" onClick={() => setVisaAvvisa((v) => !v)} disabled={arbetar !== ""} className={knappSekundar}>
              Avvisa
            </button>
          </div>
        </form>
      )}

      {vantar && visaAvvisa && (
        <form onSubmit={skicka("avvisa", { handling: "avvisa", orsak })} className="space-y-3 rounded-xl bg-gra p-5">
          <label htmlFor="orsak" className="block font-semibold">
            Förklaring till kunden
          </label>
          <p id="orsak-hjalp" className="text-[0.95rem] text-dampad">
            Mejlas till kunden. Skriv kort varför anmälan inte skickas och vad kunden kan göra i stället.
          </p>
          <textarea
            id="orsak"
            rows={4}
            maxLength={2000}
            value={orsak}
            onChange={(e) => setOrsak(e.target.value)}
            aria-describedby="orsak-hjalp"
            className={inmatning}
          />
          <button type="submit" disabled={arbetar !== "" || orsak.trim().length < 5} className={`${knappSekundar} disabled:opacity-70`}>
            {arbetar === "avvisa" ? "Skickar …" : "Avvisa och meddela kunden"}
          </button>
        </form>
      )}

      {vy.testlage && vy.betalaLank && (
        <p className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus p-4">
          <strong>Testläge:</strong> inget mejl skickades till kunden.{" "}
          <a href={vy.betalaLank} className="font-semibold text-primar underline">
            Öppna betalningssidan
          </a>
        </p>
      )}

      {vy.betalningar.length > 0 && (
        <section aria-labelledby="betalningar-rubrik">
          <h2 id="betalningar-rubrik" className="text-xl">
            Betalningar
          </h2>
          <ul className="mt-3 space-y-2">
            {vy.betalningar.map((b) => (
              <li key={b.id} className="rounded-lg border border-linje bg-yta px-4 py-3">
                {b.typ === "betalning" ? (b.orsak === "dubbel" ? "Dubbel betalning" : "Betalt") : "Återbetalt"} {kronor(b.belopp)}
                {b.typ === "aterbetalning" && b.orsak ? ` – ${ORSAK[b.orsak] ?? b.orsak}` : ""} · {RADSTATUS[b.status]} · {tidText(b.skapad)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {betaltOppet && vy.kravStatus === "vantar_granskning" && !vy.utfall && (
        <section aria-labelledby="krav-rubrik" className="space-y-3 rounded-xl border border-linje bg-yta p-5 sm:p-6">
          <h2 id="krav-rubrik" className="text-xl">
            Krav att granska
          </h2>
          <p>
            Period: {d(vy.kravFran)} till och med {d(vy.kravTill)}.
          </p>
          {forKortPeriod || !vy.kravGranser ? (
            <p className="text-dampad">
              Perioden är för kort för ett krav – bristen åtgärdades samma dag som anmälan skickades. Du avgör: tryck
              Betala tillbaka allt längre ner om kunden ska få pengarna tillbaka, eller markera hyresvärdens besked om
              hyresvärden ändå har gått med på sänkt hyra.
            </p>
          ) : (
            <form onSubmit={skicka("krav", { handling: "krav", belopp: kravBelopp })} className="space-y-3">
              <p className="text-dampad">
                {vy.kravSpannFinns
                  ? `Spann från kalkylatorn: ${kronorSpann(vy.kravGranser)}.`
                  : `Spann saknas – skriv beloppet själv, högst ${kronor(vy.kravGranser.max)}.`}
              </p>
              <label htmlFor="kravbelopp" className="block font-semibold">
                Belopp i kravet (kr)
              </label>
              <input id="kravbelopp" inputMode="numeric" value={kravBelopp} onChange={(e) => setKravBelopp(e.target.value)} className={inmatning} />
              <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
                {arbetar === "krav" ? "Skickar …" : "Skicka krav"}
              </button>
            </form>
          )}
        </section>
      )}

      {vy.kravStatus === "skickat" && (
        <p className="rounded-xl bg-frost p-4">
          Krav på {kronor(vy.kravBelopp ?? 0)} skickat {d(vy.kravSkickad)}. Garantin går ut {d(vy.garantiSlut)}.
        </p>
      )}

      {vy.utfall && (
        <p className="rounded-xl bg-frost p-4 font-semibold" role="status">
          {vy.utfall === "ja"
            ? `Besked: ja, ${kronor(vy.utfallBelopp ?? 0)} (${d(vy.utfallDatum)}).`
            : vy.utfall === "nej"
              ? `Besked: nej (${d(vy.utfallDatum)}). Hela beloppet betalas tillbaka.`
              : `Inget besked inom garantitiden. Hela beloppet betalades tillbaka ${d(vy.utfallDatum)}.`}
        </p>
      )}

      {betaltOppet && !vy.utfall && skickat && (
        <section aria-labelledby="utfall-rubrik" className="space-y-4 rounded-xl bg-gra p-5 sm:p-6">
          <h2 id="utfall-rubrik" className="text-xl">
            Hyresvärdens besked
          </h2>
          <p className="text-dampad">
            Betalt: {kronor(vy.pris ?? 0)}.{vy.garantiSlut ? ` Utan besked betalas allt tillbaka ${d(vy.garantiSlut)}.` : ""}
          </p>
          <form onSubmit={skicka("utfall", { handling: "utfall", utfall: "ja", belopp: utfallBelopp })} className="space-y-3">
            <label htmlFor="utfallbelopp" className="block font-semibold">
              Beviljad nedsättning (kr)
            </label>
            <input id="utfallbelopp" inputMode="numeric" value={utfallBelopp} onChange={(e) => setUtfallBelopp(e.target.value)} className={inmatning} />
            <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
              {arbetar === "utfall" ? "Sparar …" : "Hyresvärden sa ja"}
            </button>
          </form>
          {bekrafta === "nej" ? (
            <div className="space-y-2">
              <p className="font-semibold">{kronor(kvar)} betalas tillbaka till kunden.</p>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={() => utfor("utfall", { handling: "utfall", utfall: "nej" })}
                  disabled={arbetar !== ""}
                  className={knappSekundar}
                >
                  Bekräfta: hyresvärden sa nej
                </button>
                <button type="button" onClick={() => setBekrafta("")} className={lankKnapp}>
                  Avbryt
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setBekrafta("nej")} disabled={arbetar !== ""} className={knappSekundar}>
              Hyresvärden sa nej
            </button>
          )}
        </section>
      )}

      {betaltOppet && (
        <section aria-labelledby="allt-rubrik" className="space-y-3 rounded-xl border border-linje bg-yta p-5 sm:p-6">
          <h2 id="allt-rubrik" className="text-xl">
            Ånger eller misstag
          </h2>
          <p className="text-dampad">Betalar tillbaka det som är kvar ({kronor(kvar)}) och avslutar ärendet. Inget mer skickas.</p>
          {bekrafta === "allt" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button type="button" onClick={() => utfor("allt", { handling: "allt_tillbaka" })} disabled={arbetar !== ""} className={knappSekundar}>
                {arbetar === "allt" ? "Betalar tillbaka …" : `Bekräfta: betala tillbaka ${kronor(kvar)}`}
              </button>
              <button type="button" onClick={() => setBekrafta("")} className={lankKnapp}>
                Avbryt
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setBekrafta("allt")} disabled={arbetar !== ""} className={knappSekundar}>
              Betala tillbaka allt
            </button>
          )}
        </section>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Typkontroll och lint**

Run: `npm run typecheck && npm run lint`
Expected: inga fel.

- [ ] **Step 3: Commit**

```bash
git add src/components/GranskaSida.tsx
git commit -m "feat(halvhyra): granskningssidan sätter pris, skickar krav och markerar besked" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 18: Betalningssidan /betala

**Files:**
- Create: `src/components/BetalaSida.tsx`
- Create: `src/app/betala/page.tsx`

- [ ] **Step 1: Skriv komponenten**

Skapa `src/components/BetalaSida.tsx`:

```tsx
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { knappPrimar } from "@/components/knappar";
import { datumText, kronor, kronorSpann } from "@/lib/format";

type Vy = {
  status: string;
  kanBetala: boolean;
  betald: boolean;
  pris: number | null;
  manad: { min: number; max: number } | null;
  hyresvardNamn: string;
  betalaSenast: string | null;
  saljare: { namn: string; adress: string };
  sidaLank: string | null;
  testlage: boolean;
};

const lasToken = () => window.location.hash.slice(1);

async function anrop(url: string, body: Record<string, unknown>) {
  const svar = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: lasToken(), ...body }),
  });
  return { ok: svar.ok, json: await svar.json().catch(() => ({})) };
}

/** Kundens betalningssida. Inga förkryssade rutor, priset kommer från servern. */
export function BetalaSida() {
  const [vy, setVy] = useState<Vy | null>(null);
  const [laddar, setLaddar] = useState(true);
  const [fel, setFel] = useState("");
  const [direkt, setDirekt] = useState(false);
  const [arbetar, setArbetar] = useState(false);
  const [vantarPaStripe, setVantarPaStripe] = useState(false);

  useEffect(() => {
    let avbruten = false;
    (async () => {
      if (!lasToken()) {
        setFel("Länken saknar en kod. Öppna länken från mejlet igen.");
        setLaddar(false);
        return;
      }
      // Tillbaka från Stripe: vänta en stund på att Stripes bekräftelse hinner fram.
      const franStripe = new URLSearchParams(window.location.search).get("betald") === "1";
      for (let forsok = 0; !avbruten; forsok++) {
        const { ok, json } = await anrop("/api/betala", {});
        if (avbruten) return;
        if (!ok) {
          setFel(json.meddelande ?? "Ärendet hittades inte.");
          break;
        }
        setVy(json);
        setLaddar(false);
        if (json.betald || !franStripe || forsok >= 9) break;
        setVantarPaStripe(true);
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!avbruten) {
        setVantarPaStripe(false);
        setLaddar(false);
      }
    })();
    return () => {
      avbruten = true;
    };
  }, []);

  async function betala() {
    if (!direkt) {
      setFel("Kryssa i rutan om att vi får skicka anmälan direkt.");
      document.getElementById("direkt")?.focus();
      return;
    }
    setArbetar(true);
    setFel("");
    // Knappen förblir låst medan webbläsaren går till Stripe, så att ett dubbelklick inte skapar två betalningar.
    let tillStripe = false;
    try {
      if (vy?.testlage) {
        const { ok, json } = await anrop("/api/betala/simulera", { direkt: true });
        if (!ok) {
          setFel(json.meddelande ?? "Något gick fel. Försök igen.");
          return;
        }
        const ny = await anrop("/api/betala", {});
        if (ny.ok) setVy(ny.json);
        return;
      }
      const { ok, json } = await anrop("/api/betala", { handling: "betala", direkt: true });
      if (ok && typeof json.url === "string") {
        tillStripe = true;
        window.location.assign(json.url);
        return;
      }
      setFel(json.meddelande ?? "Betalningen kunde inte startas. Försök igen.");
    } catch {
      setFel("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      if (!tillStripe) setArbetar(false);
    }
  }

  if (laddar) return <p aria-live="polite">Hämtar betalningen …</p>;
  if (!vy) {
    return (
      <div className="rounded-2xl border-2 border-glod bg-glod-ljus p-5" role="alert">
        <p className="font-semibold">{fel}</p>
      </div>
    );
  }

  if (vy.betald) {
    return (
      <section className="space-y-3 rounded-2xl border border-primar/25 bg-frost p-5 sm:p-7" role="status" aria-labelledby="klar-rubrik">
        <h2 id="klar-rubrik" className="text-2xl font-semibold">
          Tack! Betalningen är klar.
        </h2>
        <p>Vi skickar anmälan till {vy.hyresvardNamn} nu. Du får ett mejl med kvitto när den är skickad.</p>
        {vy.sidaLank && (
          <a href={vy.sidaLank} className="font-semibold text-primar underline">
            Följ ditt ärende
          </a>
        )}
      </section>
    );
  }
  if (vantarPaStripe) return <p aria-live="polite">Vi väntar på bekräftelse från Stripe …</p>;
  if (!vy.kanBetala) {
    return (
      <section className="space-y-3 rounded-2xl border-2 border-glod bg-glod-ljus p-5 sm:p-7" aria-labelledby="stangd-rubrik">
        <h2 id="stangd-rubrik" className="text-2xl font-semibold">
          Länken har gått ut
        </h2>
        <p>
          Ärendet är stängt och ingenting har skickats till hyresvärden. Du kan{" "}
          <Link href="/anmal" className="font-semibold text-primar underline">
            fylla i en ny anmälan
          </Link>
          .
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {vy.testlage && (
        <p className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus px-4 py-3 text-[0.95rem]">
          <strong>Testläge.</strong> Ingen riktig betalning görs.
        </p>
      )}

      <section className="rounded-2xl border border-linje bg-yta p-5 sm:p-7" aria-labelledby="pris-rubrik">
        <h2 id="pris-rubrik" className="text-2xl font-semibold">
          Pris: {kronor(vy.pris ?? 0)}
        </h2>
        <p className="mt-1 text-dampad">
          Ingen moms tillkommer. Länken gäller till och med {vy.betalaSenast ? datumText(vy.betalaSenast) : ""}.
        </p>
        <p className="mt-4">
          Priset bygger på ungefär hur mycket hyran kan sänkas under en månad med den här bristen
          {vy.manad ? ` (${kronorSpann(vy.manad)})` : ""}. Det är en uppskattning, ingen garanti.
        </p>

        <h3 className="mt-6 text-lg font-semibold">Det här ingår</h3>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>Vi skickar anmälan till {vy.hyresvardNamn} i ditt namn och påminner om svaret dröjer.</li>
          <li>Vi tar emot hyresvärdens svar och mejlar dig när något händer.</li>
          <li>Vi skickar ett krav på hyresnedsättning i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan.</li>
        </ul>

        <h3 className="mt-6 text-lg font-semibold">Pengarna tillbaka</h3>
        <p className="mt-2">
          Säger hyresvärden nej, eller har hyresvärden inte gått med på sänkt hyra inom 60 dagar efter kravet, får du
          tillbaka hela beloppet. Blir nedsättningen lägre än priset får du tillbaka mellanskillnaden. Vi kan inte lova att
          hyresvärden går med på kravet.
        </p>

        <h3 className="mt-6 text-lg font-semibold">Säljare</h3>
        <p className="mt-2">
          {vy.saljare.namn}, {vy.saljare.adress}. På ditt kontoutdrag syns betalningen med säljarens namn och ordet HALVHYRA.
          Betalningen sköts av Stripe – vi ser aldrig dina kortuppgifter.
        </p>
      </section>

      <div className="rounded-2xl border border-linje bg-yta p-5 sm:p-6">
        {fel && (
          <p id="direkt-fel" className="mb-3 font-semibold text-glod" role="alert">
            {fel}
          </p>
        )}
        <div className="flex items-start gap-3">
          <input
            id="direkt"
            type="checkbox"
            checked={direkt}
            onChange={(e) => setDirekt(e.target.checked)}
            aria-describedby={fel ? "direkt-fel" : undefined}
            className="mt-1 h-6 w-6 shrink-0"
          />
          <label htmlFor="direkt">
            Skicka anmälan direkt. Jag vet att jag kan ångra köpet inom 14 dagar och då får tillbaka hela beloppet.{" "}
            <Link href="/villkor" className="font-semibold text-primar underline">
              Villkor
            </Link>
          </label>
        </div>
        <button type="button" onClick={betala} disabled={arbetar} className={`${knappPrimar} mt-5 w-full disabled:opacity-70 sm:w-auto`}>
          {arbetar ? "Skickar …" : vy.testlage ? "Simulera betalning" : `Betala ${kronor(vy.pris ?? 0)}`}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Skriv sidan**

Skapa `src/app/betala/page.tsx`:

```tsx
import type { Metadata } from "next";
import { BetalaSida } from "@/components/BetalaSida";
import { SidHero } from "@/components/SidHero";

export const metadata: Metadata = {
  title: "Betala",
  robots: { index: false, follow: false },
};

/** Kundens betalningssida. Länken (med kod efter #) kommer bara i mejlet. */
export default function Betala() {
  return (
    <>
      <SidHero rubrik="Betala för ditt ärende" band={null} />
      <div className="mx-auto max-w-2xl px-4 py-10 break-words sm:px-6 sm:py-14">
        <BetalaSida />
      </div>
    </>
  );
}
```

- [ ] **Step 3: Typkontroll och lint**

Run: `npm run typecheck && npm run lint`
Expected: inga fel.

- [ ] **Step 4: Commit**

```bash
git add src/components/BetalaSida.tsx src/app/betala/page.tsx
git commit -m "feat(halvhyra): betalningssidan med pris, garanti och ångerrätt" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 19: Ärendesidan – betalning, krav och besked

**Files:**
- Modify: `src/components/ArendeSida.tsx`

- [ ] **Step 1: Typer och texter**

I `src/components/ArendeSida.tsx`:

Ändra importen från `@/lib/format` till:

```ts
import { datumText, idagIso, kronor, tidText } from "@/lib/format";
```

Ändra `typ` i `Meddelande` till:

```ts
  typ: "anmalan" | "paminnelse" | "kundsvar" | "krav" | "hyresvardssvar" | "okand_avsandare";
```

Ersätt typen `Vy` med:

```ts
type Vy = {
  status:
    | "vantar_bekraftelse"
    | "vantar_granskning"
    | "avvisad"
    | "vantar_betalning"
    | "obetald"
    | "skickad"
    | "besvarad"
    | "atgardad"
    | "avbruten";
  hyresvardNamn: string;
  hyresvardEpost: string;
  amne: string;
  skickad: string | null;
  skickadDatum: string | null;
  atgardad: string | null;
  avvisadOrsak: string | null;
  uppskattning: string | null;
  betald: boolean;
  pris: number | null;
  betalaSenast: string | null;
  betalaLank: string | null;
  kravStatus: "vantar_granskning" | "skickat" | null;
  kravFran: string | null;
  kravTill: string | null;
  kravBelopp: number | null;
  kravSkickad: string | null;
  garantiSlut: string | null;
  utfall: "ja" | "nej" | "utgatt" | null;
  utfallBelopp: number | null;
  kanSvara: boolean;
  kanBegaraKrav: boolean;
  testlage: boolean;
  meddelanden: Meddelande[];
  bilagor: Bilaga[];
};
```

Lägg till i `RUBRIK`: `  krav: "Krav på hyresnedsättning skickat",` (efter `kundsvar`).

Ersätt `STATUS` med:

```ts
const STATUS: Record<Vy["status"], string> = {
  vantar_bekraftelse: "Inte skickad än",
  vantar_granskning: "Vi går igenom din anmälan",
  avvisad: "Anmälan skickades inte",
  vantar_betalning: "Väntar på betalning",
  obetald: "Stängt – ingen betalning",
  skickad: "Skickad – väntar på svar",
  besvarad: "Hyresvärden har svarat",
  atgardad: "Avslutat – bristen är åtgärdad",
  avbruten: "Avslutat – pengarna är återbetalade",
};
const d = (datum: string | null) => (datum ? datumText(datum) : "");
```

- [ ] **Step 2: Åtgärdat utan månadshyra, och kravknappen**

Ta bort raden `  const [hyra, setHyra] = useState("");`.

Ändra typen på `arbetar` till:

```ts
  const [arbetar, setArbetar] = useState<"" | "svara" | "atgardad" | "simulera" | "krav">("");
```

och första parametern i `utfor` till `typ: "svara" | "atgardad" | "simulera" | "krav"`.

Ersätt i `atgardad`-funktionen:

```ts
    await utfor("atgardad", { handling: "atgardad", datum, manadshyra: hyra }, "Ärendet är avslutat.");
```

med:

```ts
    await utfor(
      "atgardad",
      { handling: "atgardad", datum },
      vy?.betald ? "Tack! Vi tar fram kravet och mejlar dig när det är skickat." : "Ärendet är avslutat.",
    );
```

Ersätt raden `  const oppen = vy.status === "skickad" || vy.status === "besvarad";` med:

```ts
  const oppen = vy.status === "skickad" || vy.status === "besvarad";
  const kanSvara = vy.kanSvara;
```

Ersätt `{STATUS[vy.status]}` i statusrubriken med:

```tsx
          {vy.betald && vy.status === "atgardad" ? "Bristen är åtgärdad" : STATUS[vy.status]}
```

Ersätt `{oppen && (` på knappen "Simulera svar från hyresvärden" och på sektionen "Svara hyresvärden" med `{kanSvara && (` (två ställen). Sektionen "Är bristen åtgärdad?" behåller `{oppen && (`.

I formuläret "Är bristen åtgärdad?", ta bort hela `<div>` med fältet `hyra` (från `<div>` med `<label htmlFor="hyra"` till och med dess avslutande `</div>`), och ändra formulärets klass från `"mt-4 grid gap-4 sm:grid-cols-2"` till `"mt-4 grid gap-4"`. Ta också bort `sm:col-span-2` från knappens omslutande `<div className="sm:col-span-2">` (blir `<div>`).

- [ ] **Step 3: Nya sektioner**

Lägg till direkt före sektionen `{vy.status === "avvisad" && (`:

```tsx
      {vy.status === "vantar_betalning" && vy.betalaLank && (
        <section aria-labelledby="betala-rubrik" className="rounded-xl border-2 border-primar bg-frost p-5 sm:p-6">
          <h2 id="betala-rubrik" className="text-2xl">
            Betala för att vi ska skicka anmälan
          </h2>
          <p className="mt-2">
            Pris: {kronor(vy.pris ?? 0)}. Ingen moms tillkommer. Länken gäller till och med {d(vy.betalaSenast)}. Ingenting
            skickas till hyresvärden förrän du har betalat.
          </p>
          <a href={vy.betalaLank} className={`${knappPrimar} mt-4`}>
            Till betalningen
          </a>
        </section>
      )}

      {vy.status === "obetald" && (
        <section aria-labelledby="obetald-rubrik" className="rounded-xl border-2 border-glod bg-glod-ljus p-5 sm:p-6">
          <h2 id="obetald-rubrik" className="text-2xl">
            Ärendet är stängt
          </h2>
          <p className="mt-2">
            Vi fick ingen betalning, så ingenting skickades till hyresvärden. Du kan{" "}
            <Link href="/anmal" className="font-semibold text-primar underline">
              fylla i en ny anmälan
            </Link>{" "}
            eller själv skicka en skriftlig anmälan.{" "}
            <Link href="/artiklar/sa-anmaler-du-en-brist" className="font-semibold text-primar underline">
              Så gör du
            </Link>
            .
          </p>
        </section>
      )}

      {vy.status === "avbruten" && (
        <section aria-labelledby="avbruten-rubrik" className="rounded-xl bg-frost p-5 sm:p-6">
          <h2 id="avbruten-rubrik" className="text-2xl">
            Ärendet är avslutat
          </h2>
          <p className="mt-2">Vi har betalat tillbaka pengarna. Vi skickar inget mer till hyresvärden i det här ärendet.</p>
        </section>
      )}

      {vy.betald && vy.status !== "avbruten" && (
        <section aria-labelledby="krav-rubrik" className="rounded-xl bg-gra p-5 sm:p-6">
          <h2 id="krav-rubrik" className="text-2xl">
            Krav på hyresnedsättning
          </h2>
          {vy.utfall === "ja" && (
            <p className="mt-2">Hyresvärden har gått med på att sänka hyran med {kronor(vy.utfallBelopp ?? 0)}. Kontrollera att nedsättningen syns på din hyresavi.</p>
          )}
          {vy.utfall === "nej" && (
            <p className="mt-2">Hyresvärden har inte gått med på kravet. Enligt garantin betalar vi tillbaka hela beloppet du betalade.</p>
          )}
          {vy.utfall === "utgatt" && (
            <p className="mt-2">
              Hyresvärden gick inte med på sänkt hyra inom 60 dagar efter kravet. Enligt garantin betalar vi tillbaka hela beloppet du betalade.
            </p>
          )}
          {!vy.utfall && vy.kravStatus === "skickat" && (
            <p className="mt-2">
              Vi skickade ett krav på {kronor(vy.kravBelopp ?? 0)} för tiden {d(vy.kravFran)} till och med {d(vy.kravTill)}
              {vy.kravSkickad ? `, den ${d(vy.kravSkickad)}` : ""}. Har hyresvärden inte gått med på sänkt hyra före {d(vy.garantiSlut)} får du tillbaka pengarna.
            </p>
          )}
          {!vy.utfall && vy.kravStatus === "vantar_granskning" && (
            <p className="mt-2">Vi går igenom kravet och mejlar dig när det är skickat till hyresvärden.</p>
          )}
          {!vy.utfall && vy.kravStatus === null && (
            <>
              <p className="mt-2">Vi skickar ett krav i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan.</p>
              {vy.kanBegaraKrav && (
                <>
                  <p className="mt-2">Finns bristen kvar och vill du kräva nedsättning redan nu? Då gäller kravet tiden fram till i dag.</p>
                  <button
                    type="button"
                    onClick={() => utfor("krav", { handling: "krav" }, "Vi tar fram kravet och mejlar dig när det är skickat.")}
                    disabled={arbetar !== ""}
                    className={`${knappSekundar} mt-3`}
                  >
                    {arbetar === "krav" ? "Skickar …" : "Kräv nedsättning för tiden hittills"}
                  </button>
                </>
              )}
            </>
          )}
        </section>
      )}
```

Ändra villkoret för den befintliga sektionen "Ärendet är avslutat" från `{vy.status === "atgardad" && (` till `{vy.status === "atgardad" && !vy.betald && (`.

- [ ] **Step 4: Typkontroll och lint**

Run: `npm run typecheck && npm run lint`
Expected: inga fel. (`useState` för `hyra` är borttagen – kontrollera att inget annat använder `hyra`.)

- [ ] **Step 5: Commit**

```bash
git add src/components/ArendeSida.tsx
git commit -m "feat(halvhyra): ärendesidan visar betalning, krav och hyresvärdens besked" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Task 20: Texterna – villkor, integritet, frågor, startsidan och dokumentation

**Files:**
- Modify: `src/content/sidor/villkor.mdx`, `src/app/villkor/page.tsx`
- Modify: `src/content/sidor/integritet.mdx`, `src/app/integritet/page.tsx`, `src/config/brand.ts`
- Modify: `src/components/VanligaFragor.tsx`, `src/content/sidor/om.mdx`
- Modify: `src/components/SaFunkarDet.tsx`, `src/app/page.tsx`
- Modify: `docs/JURIST-TODO.md`, `README.md`, `.env.example`

Alla texter ska vara sanna både när betalning är på och av ("Om vi tar betalt …"), eftersom MDX-sidorna inte vet vilket läge som gäller.

- [ ] **Step 1: Villkoren**

I `src/content/sidor/villkor.mdx`, under "## När vi sköter ditt ärende":

Lägg till en ny punkt direkt efter den första punkten (den som börjar "Du ger oss i uppdrag att skicka en skriftlig anmälan"):

```mdx
- Om du betalar för ärendet ger du oss också i uppdrag att skicka ett krav på hyresnedsättning i ditt namn. Vi tar fram kravet när bristen är åtgärdad, när du ber om det, eller senast 45 dagar efter anmälan. Vi går alltid igenom kravet innan det skickas.
```

Ersätt sista punkten:

```mdx
- Vi kräver inga pengar, förhandlar inte och företräder dig inte i hyresnämnden eller domstol.
```

med:

```mdx
- Vi förhandlar inte och företräder dig inte i hyresnämnden eller domstol. Utan betalning skickar vi inga krav.
```

Ersätt hela avsnittet "## Kostnad" (rubriken och stycket under) med:

```mdx
## Pris, garanti och ångerrätt

Kalkylatorn, artiklarna och väntelistan är gratis. Det kostar inget att skicka in ett ärende.

Om vi tar betalt för att sköta ditt ärende gäller följande:

- **Pris.** Vi går igenom ärendet och mejlar dig ett pris innan något skickas till hyresvärden. Priset bygger på ungefär hur mycket hyran kan sänkas under en månad med bristen och är lägst 195 kr. Ingen moms tillkommer. Du betalar via Stripe. Betalar du inte inom 14 dagar stänger vi ärendet utan att skicka något.
- **Garanti.** Säger hyresvärden nej till kravet, eller har hyresvärden inte gått med på sänkt hyra inom 60 dagar efter att vi skickat kravet, betalar vi tillbaka hela beloppet. Blir nedsättningen hyresvärden går med på lägre än priset betalar vi tillbaka mellanskillnaden. Garantin gäller pengarna du betalar. Vi kan inte lova att hyresvärden går med på kravet.
- **Ångerrätt.** Du kan ångra köpet inom 14 dagar från betalningen och få tillbaka hela beloppet, även om vi redan har skickat anmälan. Svara på något av våra mejl eller skriv till oss. När du betalar ber du oss att skicka anmälan direkt, så att hyran kan sänkas så tidigt som möjligt.
- **Återbetalning.** Pengarna betalas tillbaka till samma kort eller konto som du betalade med.
- **Säljare.** När vi tar betalt står säljarens namn och adress längst ner på den här sidan och på betalningssidan.
```

I `src/app/villkor/page.tsx`, ersätt hela filen med:

```tsx
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Textsida } from "@/components/Textsida";
import { brand } from "@/config/brand";
import Innehall from "@/content/sidor/villkor.mdx";
import { saljare } from "@/lib/arende/tjanst";

export const metadata: Metadata = {
  title: "Villkor",
  description: "Villkor för att använda tjänsten.",
  alternates: { canonical: "/villkor" },
};

/** Säljarens namn och adress visas bara när betalning är på (läses vid varje visning). */
async function Saljaruppgifter() {
  await connection();
  const s = saljare();
  if (!s) return null;
  return (
    <>
      <h2>Säljare</h2>
      <p>
        {s.namn}, {s.adress}. E-post: {brand.kontaktEpost}.
      </p>
    </>
  );
}

export default function Villkor() {
  return (
    <Textsida titel="Villkor" uppdaterad="2026-11-30">
      <Innehall />
      <Suspense fallback={null}>
        <Saljaruppgifter />
      </Suspense>
    </Textsida>
  );
}
```

- [ ] **Step 2: Integritetspolicyn**

I `src/content/sidor/integritet.mdx`:

Ersätt `- månadshyran, om du anger den när ärendet avslutas.` med `- månadshyran.`

Lägg till direkt före rubriken `### Kalkylatorn`:

```mdx
### När du betalar

Om du betalar för ett ärende behandlar vi också priset, när du betalade, eventuella återbetalningar och Stripes id för betalningen. Vi ser aldrig dina kortuppgifter – det är Stripe som tar emot dem.

**Varför:** För att ta betalt, skicka kvitto och betala tillbaka enligt garantin och ångerrätten, och för att följa bokföringsreglerna.

**Rättslig grund:** Avtal (artikel 6.1 b GDPR) och rättslig förpliktelse enligt bokföringsreglerna (artikel 6.1 c GDPR).

```

Lägg till ett stycke sist i avsnittet "## Hur länge vi sparar uppgifterna" (efter stycket som slutar "raderas automatiskt efter 24 timmar."):

```mdx

Uppgifter om betalningar och återbetalningar (belopp, datum, ärendenummer och Stripes id) sparar vi i 7 år, eftersom bokföringsreglerna kräver det. De sparas även om ärendet raderas.
```

Lägg till direkt före raden som börjar `Din **hyresvärd** får anmälan`:

```mdx
**Stripe** tar emot betalningen och sköter återbetalningar. Det är Stripe som tar emot dina kortuppgifter, inte vi. Stripe är ett amerikanskt företag, så uppgifter kan föras över till USA med samma skydd som för Cloudflare.

```

I `src/app/integritet/page.tsx`: kontrollera att `uppdaterad="2026-11-30"` (ändra annars till det). I `src/config/brand.ts`, ändra `integritetVersion: "2026-11-30-utkast",` till `integritetVersion: "2026-11-30-betalning-utkast",`.

- [ ] **Step 3: Vanliga frågor och Om**

I `src/components/VanligaFragor.tsx`, lägg till ett nytt objekt direkt efter objektet med `fraga: "Vem kan använda tjänsten?"` (efter dess avslutande `},`):

```tsx
  {
    fraga: "Vad kostar det?",
    svar: (
      <p>
        Kalkylatorn och artiklarna är gratis, och det kostar inget att skicka in ett ärende. Om vi tar betalt för att sköta
        ärendet ser du priset innan något skickas till hyresvärden. Säger hyresvärden nej, eller går hyresvärden inte med på
        sänkt hyra inom 60 dagar efter vårt krav, får du tillbaka pengarna.
      </p>
    ),
  },
```

I `src/content/sidor/om.mdx`, ersätt:

```mdx
Kalkylatorn och artiklarna är gratis. Längre fram kan vissa tjänster kosta pengar, till exempel hjälp med ett kravbrev. Då ser du alltid priset innan du köper.
```

med:

```mdx
Kalkylatorn och artiklarna är gratis, och det kostar inget att skicka in ett ärende. Om vi tar betalt för att sköta ärendet ser du alltid priset innan något skickas, och du får pengarna tillbaka om hyresvärden inte går med på sänkt hyra.
```

- [ ] **Step 4: "Så funkar det" med krav**

I `src/components/SaFunkarDet.tsx`, lägg till efter `STEG_TJANST`:

```tsx
/** Tredje steget när betalning är på: vi skickar också kravet. */
const STEG_KRAV = {
  rubrik: "Vi kräver nedsättning åt dig",
  text: "När bristen är åtgärdad skickar vi ett krav på sänkt hyra i ditt namn. Går hyresvärden inte med på det får du tillbaka pengarna.",
  bild: stegKrav,
};
```

Ändra funktionen till:

```tsx
/**
 * viSkoter: tjänsten är påslagen och vi sköter anmälan åt kunden. Annars visas stegen för att göra det själv.
 * medKrav: betalning är på – tredje steget handlar om kravet.
 */
export function SaFunkarDet({ viSkoter = false, medKrav = false }: { viSkoter?: boolean; medKrav?: boolean }) {
  const steg = viSkoter ? (medKrav ? [STEG_TJANST[0], STEG_TJANST[1], STEG_KRAV] : STEG_TJANST) : STEG_SJALV;
```

(resten av funktionen är oförändrad).

I `src/app/page.tsx`, ändra importen från tjanst till `import { betalningPa, utskickLage } from "@/lib/arende/tjanst";` och `<SaFunkarDet viSkoter={aktiv} />` till `<SaFunkarDet viSkoter={aktiv} medKrav={aktiv && betalningPa()} />`.

- [ ] **Step 5: Juristens lista**

Lägg till sist i `docs/JURIST-TODO.md`:

```markdown

## 8. Betalning med garanti (byggd 2026-11-30, inte påslagen)

Spec: `docs/superpowers/specs/2026-11-30-betalning-design.md`. Betalningen slås på först när punkterna nedan är klara.

- [ ] **Krav i kundens namn:** kräver det tillstånd för inkassoverksamhet att vi skickar ett krav på hyresnedsättning i
      kundens namn (ett krav per ärende, ingen förhandling, ingen indrivning)? Mall: `skapaKrav` i `src/lib/arende/brev.ts`.
- [ ] **Kravbrevet:** är texten korrekt? Enda lagrummet är 12 kap. 11 § jordabalken. Svar begärs inom 14 dagar.
- [ ] **Uppdraget med krav** (`UPPDRAG_MED_KRAV_TEXT` i `src/lib/arende/validering.ts`).
- [ ] **Ångerrätt:** kunden kryssar i "Skicka anmälan direkt. Jag vet att jag kan ångra köpet inom 14 dagar och då får
      tillbaka hela beloppet." Räcker det, och stämmer villkorstexten "Pris, garanti och ångerrätt"?
- [ ] **Garantin:** formuleringarna på /betala, i mejlen (`src/lib/betalning/mejl.ts`) och i villkoren. Lovar vi något
      utfall någonstans?
- [ ] **Säljaruppgifter:** måste enskild firmas organisationsnummer (ägarens personnummer) visas? Ägaren vill inte visa
      det. Räcker namn och ort som adress?
- [ ] **Stripe i integritetspolicyn:** är Stripe biträde eller självständigt personuppgiftsansvarig?
- [ ] **Sparande i 7 år** av betalningsuppgifter även när ärendet raderas.
- [ ] **Nej-beskedet** hänvisar till hyresnämnden som nästa steg utan att beskriva vad nämnden kan göra. Räcker det?
- [ ] **Kravbrevets sidfot** säger "Anmälan skickas via Halvhyra.se …" även i kravet (samma sidfot som anmälan). Ska
      den formuleras om för kravet?
- [ ] **Bristen finns kvar:** kravet gäller till dagen kravet togs fram, men skickas när ägaren har granskat (kan vara
      senare). Brevet förbehåller inte rätten till nedsättning för tiden efter det. Behövs ett sådant förbehåll?
```

- [ ] **Step 6: README och .env.example**

Lägg till sist i `.env.example`:

```bash

# Betalning (2026-11-30). Alla fyra måste vara satta, plus GRANSKARE_EPOST, annars är tjänsten gratis.
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
SALJARE_NAMN=
SALJARE_ADRESS=
# Bara för webbläsartesterna: låtsas-Stripe i testläget.
HALVHYRA_TESTBETALNING=
```

I `README.md`, lägg till direkt före rubriken `## Supabase`:

```markdown
### Betalning med garanti

Betalning är på när `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SALJARE_NAMN`, `SALJARE_ADRESS` och
`GRANSKARE_EPOST` är satta (skarpt läge). Annars är tjänsten gratis som tidigare. Spec:
`docs/superpowers/specs/2026-11-30-betalning-design.md`.

- Ägaren sätter priset på /granska och kunden betalar på /betala via Stripe Checkout.
- Stripes webhook: `https://halvhyra.se/api/stripe`, händelserna `checkout.session.completed`,
  `checkout.session.async_payment_succeeded`, `refund.failed` och `refund.updated`, API-version `2026-05-27.dahlia`.
- Nattjobbet sköter betalningstid, krav, garanti och nya försök med misslyckade återbetalningar.
- Testläge: `HALVHYRA_TESTBETALNING=ja` ger låtsas-Stripe och knappen "Simulera betalning".
- Databasen: kör `supabase/2026-11-30-betalning.sql` innan koden driftsätts.

```

- [ ] **Step 7: Bygg och testa**

Run: `npm run typecheck && npm run lint && npm test`
Expected: grönt.

- [ ] **Step 8: Commit**

```bash
git add src/content/sidor/villkor.mdx src/app/villkor/page.tsx src/content/sidor/integritet.mdx src/app/integritet/page.tsx src/config/brand.ts src/components/VanligaFragor.tsx src/content/sidor/om.mdx src/components/SaFunkarDet.tsx src/app/page.tsx docs/JURIST-TODO.md README.md .env.example
git commit -m "docs(halvhyra): villkor, integritet och texter för betalning med garanti" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 21: Webbläsartest av betalflödet

**Files:**
- Modify: `playwright.config.ts`, `playwright.cloudflare.config.ts`
- Create: `e2e/betalning.spec.ts`

- [ ] **Step 1: En tredje testserver med betalning**

I `playwright.config.ts`, lägg till `const PORT_BETALNING = 3102;` efter `PORT_TEST`, och en tredje server sist i `webServer`:

```ts
    {
      command: `npx next start -p ${PORT_BETALNING}`,
      url: `http://localhost:${PORT_BETALNING}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      // Testläge med låtsas-Stripe (betalning på).
      env: { HALVHYRA_TESTLAGE: "ja", GRANSKARE_EPOST: "granskare@exempel.se", HALVHYRA_TESTBETALNING: "ja" },
    },
```

Ändra kommentaren ovanför `webServer` så att den även nämner `3102 = testläge med betalning`.

I `playwright.cloudflare.config.ts`, ändra `webServer` till:

```ts
  webServer: [
    server(3100),
    server(3101, "--var HALVHYRA_TESTLAGE:ja --var GRANSKARE_EPOST:granskare@exempel.se"),
    server(3102, "--var HALVHYRA_TESTLAGE:ja --var GRANSKARE_EPOST:granskare@exempel.se --var HALVHYRA_TESTBETALNING:ja"),
  ],
```

- [ ] **Step 2: Skriv testet**

Skapa `e2e/betalning.spec.ts`:

```ts
import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://localhost:3102" });

test("betalning i testläge: pris, betalning, ja med lägre belopp och återbetalning", async ({ page }) => {
  await page.goto("/anmal");
  await expect(page.getByText("Det kostar inget att skicka in.")).toBeVisible();
  await page.getByLabel("Ditt namn").fill("Anna Andersson");
  await page.getByLabel("Din e-postadress").fill("anna@exempel.se");
  await page.getByLabel("Gatuadress").fill("Storgatan 12");
  await page.getByLabel("Postnummer").fill("12345");
  await page.getByLabel("Ort").fill("Exempelstad");
  await page.getByLabel("Lägenhetsnummer").fill("1102");
  await page.getByLabel("Månadshyra (kr)").fill("8000");
  await page.getByLabel("Hyresvärdens namn").fill("Exempelbostäder AB");
  await page.getByLabel("Hyresvärdens e-postadress för felanmälan").fill("felanmalan@exempelbostader.se");
  await page.getByLabel("Vilken typ av brist?").selectOption("kyla");
  await page.getByLabel(/Uppmätt temperatur/).fill("16,5");
  await page.getByLabel("Sedan när finns bristen?").fill("2026-11-01");
  await page.getByLabel("Beskriv bristen").fill("Elementen i vardagsrummet är kalla sedan början av november.");

  await page.getByRole("button", { name: "Granska anmälan" }).click();
  await expect(page.getByLabel("Beskrivning i anmälan")).toBeEnabled();
  const uppdrag = page.getByLabel(/skicka ett krav på hyresnedsättning i mitt namn/);
  await expect(uppdrag).not.toBeChecked();
  await uppdrag.check();
  await page.getByRole("button", { name: "Skicka bekräftelselänk till min e-post" }).click();
  await expect(page.getByText(/Ingenting går till hyresvärden förrän du har betalat/)).toBeVisible();
  await page.getByRole("link", { name: "Öppna bekräftelselänken" }).click();
  // Med betalning heter knappen "Bekräfta anmälan" – inget skickas till hyresvärden förrän kunden har betalat.
  await page.getByRole("button", { name: "Bekräfta anmälan" }).click();
  await expect(page.getByRole("heading", { name: "Tack! Vi går igenom din anmälan" })).toBeVisible();
  const sidaLank = (await page.getByRole("link", { name: "Följ ditt ärende" }).getAttribute("href")) as string;

  // Ägaren sätter priset (förslag: 8 000 × 15 % × 0,5 = 600 kr).
  await page.getByRole("link", { name: "Öppna granskningssidan" }).click();
  const granskaUrl = page.url();
  await expect(page.getByLabel(/Pris i kronor/)).toHaveValue("600");
  await expect(page.getByRole("button", { name: "Skicka till hyresvärden" })).toHaveCount(0);
  await page.getByRole("button", { name: "Skicka betalningslänk" }).click();
  await expect(page.getByRole("heading", { name: /Väntar på betalning/ })).toBeVisible();

  // Kunden betalar.
  await page.getByRole("link", { name: "Öppna betalningssidan" }).click();
  await expect(page.getByRole("heading", { name: "Pris: 600 kr" })).toBeVisible();
  const ruta = page.getByLabel(/Skicka anmälan direkt/);
  await expect(ruta).not.toBeChecked();
  await page.getByRole("button", { name: "Simulera betalning" }).click();
  // Inte getByRole("alert"): Next.js har en egen dold alert (route announcer) på sidan.
  await expect(page.getByText("Kryssa i rutan om att vi får skicka anmälan direkt.")).toBeVisible();
  await ruta.check();
  await page.getByRole("button", { name: "Simulera betalning" }).click();
  await expect(page.getByRole("heading", { name: "Tack! Betalningen är klar." })).toBeVisible();
  let bredd = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(bredd).toBeLessThanOrEqual(0);

  // Ärendesidan: anmälan skickad. Samma dag finns inget krav att begära än (kravet testas i API-testerna med falsk klocka).
  await page.goto(sidaLank);
  await expect(page.getByRole("heading", { name: "Skickad – väntar på svar" })).toBeVisible();
  await expect(page.getByText("Anmälan skickad")).toBeVisible();
  await expect(page.getByText(/Vi tar fram ett krav i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Kräv nedsättning för tiden hittills" })).toHaveCount(0);

  // Ägaren: hyresvärden har redan sagt ja till 100 kr (beskedet kan markeras när som helst efter betalningen).
  await page.goto(granskaUrl);
  await page.getByLabel(/Beviljad nedsättning totalt/).fill("100");
  await page.getByRole("button", { name: "Hyresvärden sa ja" }).click();
  // Bekräftelsesteget visar vad som händer med pengarna innan något sparas.
  await expect(page.getByText(/Kunden får tillbaka 500 kr/)).toBeVisible();
  await page.getByRole("button", { name: "Bekräfta: hyresvärden sa ja" }).click();
  await expect(page.getByText(/Besked: ja, 100 kr/)).toBeVisible();
  await expect(page.getByText(/Återbetalt 500 kr – mellanskillnad · klar/)).toBeVisible();
  bredd = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(bredd).toBeLessThanOrEqual(0);

  // Kunden ser beskedet.
  await page.goto(sidaLank);
  await expect(page.getByText(/Hyresvärden har gått med på att sänka hyran med 100 kr/)).toBeVisible();
  await expect(page.getByText(/betalar vi tillbaka mellanskillnaden/)).toBeVisible();
});
```

- [ ] **Step 3: Bygg och kör webbläsartesterna**

Run: `npm run build && npm run e2e`
Expected: alla tester gröna på `mobil-360` och `dator`, både de gamla och det nya. Stoppa eventuella gamla `next start`-processer på portarna 3100–3102 först (på Windows: `Get-NetTCPConnection -LocalPort 3100,3101,3102` i PowerShell och avsluta processerna).

Om ett test misslyckas på en text: rätta komponenten så att den följer planen (texterna i komponenterna är facit), inte testet – utom när testet uppenbart skriver fel.

- [ ] **Step 4: Kör samma tester i Cloudflares miljö**

Run: `npm run e2e:cf`
Expected: alla gröna (workerd). Bygget varnar på Windows men fungerar.

- [ ] **Step 5: Commit**

```bash
git add playwright.config.ts playwright.cloudflare.config.ts e2e/betalning.spec.ts
git commit -m "test(halvhyra): webbläsartest av betalning med garanti" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 22: Slutkontroll och granskning

- [ ] **Step 1: Allt grönt**

Run: `npm run typecheck && npm run lint && npm test && npm run build && npm run e2e && npm run e2e:cf`
Expected: allt grönt. Notera antalet enhetstester (före planen: 205).

- [ ] **Step 2: Regelkontroll av nya texter**

Kör sökningarna (med Grep-verktyget, inte bash med specialtecken):
- `§` i `src/lib/betalning`, `src/components/BetalaSida.tsx`, `src/components/GranskaSida.tsx`, `src/components/ArendeSida.tsx`: inga träffar. I `src/lib/arende/brev.ts` bara i `skapaKrav` (12 kap. 11 §).
- `garanterar|vi lovar|du får sänkt hyra` (skiftlägesokänsligt) i `src`: inga träffar.
- `Hyresgästföreningen` i de nya filerna: inga träffar.
- `håll inne|hålla inne` i nya texter: bara i den befintliga raden "Håll aldrig inne hyran".

- [ ] **Step 3: Kodgranskning**

Använd skillen superpowers:requesting-code-review på grenens ändringar sedan commiten "docs(halvhyra): implementeringsplan för betalning med garanti" (hitta den med `git log --oneline --grep "implementeringsplan för betalning"`). Rätta det som granskningen hittar och kör steg 1 igen.

- [ ] **Step 4: Commit av eventuella rättelser**

```bash
git add -A src e2e docs supabase README.md .env.example playwright.config.ts playwright.cloudflare.config.ts
git commit -m "fix(halvhyra): rättelser efter granskning av betalningen" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

(Hoppa över om inget ändrades. Lägg aldrig till `next.config.ts` – ägarens `allowedDevOrigins`-rad ska stå kvar ocommittad.)

---

### Task 23: Driftsättning (bara efter ägarens ja)

Betalningen är fortfarande **av** efter det här steget. Koden kan läggas ut eftersom tjänsten är gratis tills Stripe-nycklarna och säljaruppgifterna finns.

- [ ] **Step 1: Fråga ägaren**

Fråga: "Får jag köra databasmigreringen och driftsätta koden? Betalningen förblir avstängd tills du har lämnat säljaruppgifter, juristen har svarat och du säger ja." Vänta på ett uttryckligt ja.

- [ ] **Step 2: Migrera databasen**

Kör `supabase/2026-11-30-betalning.sql` mot projektet `lajeyhhywlujhughcyjm` via Supabase Management API (`POST https://api.supabase.com/v1/projects/lajeyhhywlujhughcyjm/database/query`, token i `C:\Users\Ander\.supabase\access-token`). Skriv ett Node-skript i scratchpad-mappen som läser SQL-filen och token från disk och skickar dem. Skriv aldrig ut token. Pausa aldrig projektet – det är MarkPortfolios produktionsdatabas.

Verifiera med en fråga i samma skript: `select column_name from information_schema.columns where table_name = 'halvhyra_arende' and column_name in ('pris','betald','utfall')` ger tre rader, och `select count(*) from public.halvhyra_betalning` fungerar.

Röktesta också de två PostgREST-filtren mot riktiga databasen (bara läsning, med service role-nyckeln från samma ställe som Cloudflare-hemligheten, utan att skriva ut den): `supabaseLagring(url, nyckel).aktiva()` och `.misslyckadeAterbetalningar(new Date().toISOString())` ska svara utan fel (en 400 här skulle stoppa nattjobbet). Kör dem från ett skript i scratchpad-mappen som importerar `src/lib/arende/lagring.ts` via `npx tsx`.

- [ ] **Step 3: Driftsätt**

Run (i `C:\Users\Ander\bristkollen\bristkollen`, med `NODE_OPTIONS=--use-system-ca`): `npm run cf:deploy`
Expected: "Deployed halvhyra" med `halvhyra.se`, `www.halvhyra.se` och `schedule: 0 7 * * *`.

- [ ] **Step 4: Kontrollera live**

- `https://halvhyra.se/anmal` visar fältet Månadshyra och den gamla gratistexten (betalning av).
- `https://halvhyra.se/betala` svarar med sidan och "Länken saknar en kod" utan token.
- `POST https://halvhyra.se/api/stripe` svarar 404 (betalning av).
- `GET https://halvhyra.se/api/cron/dagligen` utan nyckel svarar 401.
- Plausible: kontrollera att `NEXT_PUBLIC_PLAUSIBLE_DOMAIN` inte är satt i bygget (2026-12-01 fanns den bara i `.env.example`). Slås statistiken på senare måste sidorna `/betala`, `/arende` och `/granska` undantas, eftersom koden i adressen (efter #) annars kan skickas med.
- Slå aldrig av betalningen (ta bort en Stripe-hemlighet eller säljaruppgift) medan det finns betalda ärenden med öppna återbetalningar: då svarar webhooken 404 och nattjobbet hoppar över nya försök. Kontrollera först i databasen att inga rader i `halvhyra_betalning` har status `vantar` eller `misslyckad`, och i Stripe att inga återbetalningar fortfarande står som "pending" (till exempel Klarna) – deras senare felbesked skulle annars gå förlorade.

- [ ] **Step 5: Uppdatera minnet**

Uppdatera `project_bristkollen.md` och raden i `MEMORY.md`: betalningen byggd och driftsatt men avstängd, vad som återstår (säljaruppgifter, jurist, Stripe-namnet utan AB, testnycklar, ägarens ja).

### När ägaren vill slå på betalningen (senare, eget ja)

Först måste detta vara klart: juristens svar på sektion 8 i `docs/JURIST-TODO.md`; platshållaren "[namn på den som driver tjänsten …]" överst i `src/content/sidor/villkor.mdx` (och i integritetspolicyn) ersatt med ägarens val; "AB" borttaget ur Stripe-kontots namn; datumen `uppdaterad` på villkors- och integritetssidan satta till lanseringsdagen.

Kontroller före påslagning (från slutgranskningen 2026-12-02):
- **Check-villkorens namn i riktiga databasen.** Migreringen förutsätter `halvhyra_arende_status_check` och `halvhyra_meddelande_typ_check`. Kör `select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid in ('public.halvhyra_arende'::regclass, 'public.halvhyra_meddelande'::regclass) and contype = 'c'` och kontrollera att de gamla villkoren är borta och de nya finns. Annars misslyckas pris och krav med 23514.
- **Delat Stripe-konto.** MarkPortfolios webhook (`C:\Users\Ander\markportfolio\apps\web\src\app\api\stripe\webhook\route.ts`) tolkar `client_reference_id` som ett användar-id och hoppar bara över Halvhyras sessioner för att `session.customer` är tomt. Sätt aldrig `customer_creation=always` för Halvhyra, och lägg helst till en kontroll av `metadata` i MarkPortfolio (eget repo, eget ja) innan betalningen slås på.
- **Testnycklar → live.** Avsluta eller betala tillbaka alla ärenden som betalats med testnycklar innan live-nycklarna läggs in, annars försöker garantin senare göra en live-återbetalning av en testbetalning.
- **Direkt efter live-webhooken:** gör en riktig live-betalning och betala tillbaka den, för att se att webhook-hemligheten stämmer (en felaktig hemlighet ger betalningar utan rad i databasen, som nattjobbet inte ser).
- **Stäng aldrig av betalningen** om något ärende har stått i `vantar_betalning` under det senaste dygnet – öppna Stripe-sessioner kan fortfarande betalas, och webhooken svarar då 404.

Efter driftsättningen med betalningen avstängd: titta på Workerns CPU-tid i Cloudflares observability (startsidan, kalkylatorn och villkoren renderas nu vid varje besök). Känd liten följd: äldre gratisärenden utan månadshyra visar räknelänken i stället för en uppskattning när kunden markerar bristen som åtgärdad, och ett formulär som legat öppet sedan före driftsättningen får felet "Skriv din månadshyra" (sidan behöver laddas om).

1. Ägaren lämnar `SALJARE_NAMN` och `SALJARE_ADRESS` och kopierar Stripes **testnycklar** (sk_test…).
2. Skapa webhook-endpointen med testnyckeln via `POST https://api.stripe.com/v1/webhook_endpoints` (`url=https://halvhyra.se/api/stripe`, `enabled_events[]=checkout.session.completed`, `enabled_events[]=checkout.session.async_payment_succeeded`, `enabled_events[]=refund.failed`, `enabled_events[]=refund.updated`, `api_version=2026-05-27.dahlia`). Spara `secret` som `STRIPE_WEBHOOK_SECRET`.
3. Lägg in hemligheterna med `wrangler secret bulk` från en JSON-fil i scratchpad (raderas efteråt). Skriv aldrig ut dem.
4. Testa hela vägen på halvhyra.se med Stripes testkort: betalning, webhook, utskick, krav, utfall och återbetalning. Kontrollera särskilt att Stripe godtar `success_url` med `#` (annars: byt till `?betald=1` utan token och låt sidan läsa token från `sessionStorage`).
5. Byt till live-nycklar (ny webhook-endpoint med live-nyckeln) först efter ägarens nästa ja.
