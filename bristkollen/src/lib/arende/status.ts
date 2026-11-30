/**
 * Ärendets logik: vad som händer när något inträffar. Ren funktion – inga anrop och ingen klocka.
 * Anroparen sparar det nya ärendet och utför åtgärderna (se motor.ts).
 */
import type { BristId } from "@/data/procentsatser";

export const PAMINNELSE_EFTER_DAGAR = 7;
/** Dagar efter anmälan då vi frågar kunden om bristen är åtgärdad. */
export const KUNDFRAGA_DAGAR = [14, 30] as const;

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
  /** Spannet från kalkylatorn. Null när spann saknas (yta, kyla utan temperatur eller kyla på 20 °C eller mer). */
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
  | "avslutat";

export type Handelse =
  /** granskning: ägaren vill gå igenom ärendet innan det skickas till hyresvärden. */
  | { typ: "bekraftad"; nu: string; idag: string; granskning: boolean }
  | { typ: "godkand"; nu: string; idag: string }
  | { typ: "avvisad"; orsak: string }
  | { typ: "hyresvardSvarade"; meddelandeId: string }
  | { typ: "kundenSvarade"; text: string }
  | { typ: "kundenAtgardad"; datum: string; manadshyra: number | null }
  | { typ: "dagligKontroll"; idag: string };

export type Atgard =
  | { typ: "skickaAnmalan" }
  | { typ: "skickaPaminnelse"; nummer: 1 | 2 }
  | { typ: "skickaKundsvar"; text: string }
  | { typ: "mejlaGranskare" }
  | { typ: "mejlaKund"; mejl: KundMejl }
  | { typ: "mejlaKundOmSvar"; meddelandeId: string };

export type Steg = { arende: Arende; atgarder: Atgard[] };

const OPPEN: readonly ArendeStatus[] = ["skickad", "besvarad"];
/** Anmälan har gått till hyresvärden. */
const SKICKAD: readonly ArendeStatus[] = ["skickad", "besvarad", "atgardad"];

export function plusDagar(datum: string, dagar: number): string {
  const d = new Date(`${datum}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dagar);
  return d.toISOString().slice(0, 10);
}

export function dagarMellan(fran: string, till: string): number {
  return Math.round((Date.parse(`${till}T00:00:00Z`) - Date.parse(`${fran}T00:00:00Z`)) / 86_400_000);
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
    case "hyresvardSvarade":
      if (!SKICKAD.includes(a.status)) return null;
      return {
        arende: a.status === "atgardad" ? a : { ...a, status: "besvarad", nastaPaminnelse: null },
        atgarder: [{ typ: "mejlaKundOmSvar", meddelandeId: h.meddelandeId }],
      };
    case "kundenSvarade":
      if (!OPPEN.includes(a.status)) return null;
      return { arende: a, atgarder: [{ typ: "skickaKundsvar", text: h.text }] };
    case "kundenAtgardad":
      if (!OPPEN.includes(a.status)) return null;
      return {
        arende: { ...a, status: "atgardad", atgardad: h.datum, manadshyra: h.manadshyra, nastaPaminnelse: null },
        atgarder: [{ typ: "mejlaKund", mejl: "avslutat" }],
      };
    case "dagligKontroll":
      return dagligKontroll(a, h.idag);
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

function dagligKontroll(a: Arende, idag: string): Steg {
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
