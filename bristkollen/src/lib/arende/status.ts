/**
 * Ärendets logik: vad som händer när något inträffar. Ren funktion – inga anrop och ingen klocka.
 * Anroparen sparar det nya ärendet och utför åtgärderna (se motor.ts).
 * Betalning: se docs/superpowers/specs/2026-11-30-betalning-design.md
 */
import type { BristId } from "@/data/procentsatser";
import { kravGranser, kravSpann, PRIS_MAX, PRIS_MIN } from "@/lib/betalning/pris";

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
  | "avslutat"
  | "betalningslank"
  | "betalningPaminnelse"
  | "obetaldStangd"
  | "atgardadBetald"
  | "atgardadSammaDag"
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

/**
 * Betalt, men anmälan har inte gått iväg än (väntar på betalning eller har hunnit stängas som obetalt).
 * Tar emot betald som tid (servern, granskningssidan) eller ja/nej (kundens sidor).
 */
export function arBetaldEjSkickad(a: { status: string; betald: string | boolean | null }): boolean {
  const betald = typeof a.betald === "boolean" ? a.betald : a.betald !== null;
  return betald && (a.status === "vantar_betalning" || a.status === "obetald");
}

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
  return a.utfall === null && (OPPEN.includes(a.status) || (a.status === "atgardad" && arBetald(a)));
}

/**
 * Ett krav kan tas fram en gång per betalt ärende, efter att anmälan skickats och innan utfallet är markerat.
 * Kontrollerar inte kravets längd, se kanBegaraKravIdag.
 */
export function kanBegaraKrav(a: Arende): boolean {
  return arBetald(a) && a.kravStatus === null && a.utfall === null && SKICKAD.includes(a.status) && a.skickadDatum !== null;
}

/**
 * Som kanBegaraKrav, men kravet måste gälla minst en dag (från anmälan till åtgärdsdagen, eller till idag).
 * Ett krav för 0 dagar går inte att skicka (gränserna blir 0) och skulle stoppa garantin.
 */
export function kanBegaraKravIdag(a: Arende, idag: string): boolean {
  return kanBegaraKrav(a) && dagarMellan(a.skickadDatum as string, a.atgardad ?? idag) >= 1;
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
      if (!Number.isInteger(h.pris) || h.pris < PRIS_MIN || h.pris > PRIS_MAX) return null;
      // Utan månadshyra går det inte att ta fram ett giltigt krav senare. Ägaren avvisar sådana ärenden i stället.
      if (a.manadshyra === null) return null;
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
      if (a.utfall !== null) return { arende: atgardat, atgarder: [] };
      const krav = kanBegaraKrav(atgardat) ? begarKrav(atgardat, h.idag) : { arende: atgardat, atgarder: [] };
      // Åtgärdat samma dag som anmälan skickades: perioden är 0 dagar och ägaren avgör ärendet (aldrig automatiskt).
      const sammaDag = a.kravStatus === null && dagarMellan(a.skickadDatum as string, h.datum) < 1;
      return {
        arende: krav.arende,
        atgarder: [{ typ: "mejlaKund", mejl: sammaDag ? "atgardadSammaDag" : "atgardadBetald" }, ...krav.atgarder],
      };
    }
    case "kravBegart":
      if (!kanBegaraKravIdag(a, h.idag)) return null;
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
          arende: { ...a, utfall: "nej", utfallDatum: h.idag, nastaPaminnelse: null },
          atgarder: [{ typ: "mejlaKund", mejl: "utfallNej" }, { typ: "aterbetala", orsak: "nej", belopp: "resten" }],
        };
      }
      if (h.belopp === null || !Number.isInteger(h.belopp) || h.belopp < 1) return null;
      const atgarder: Atgard[] = [{ typ: "mejlaKund", mejl: "utfallJa" }];
      if (a.pris !== null && h.belopp < a.pris) {
        atgarder.push({ typ: "aterbetala", orsak: "mellanskillnad", belopp: a.pris - h.belopp });
      }
      return { arende: { ...a, utfall: "ja", utfallBelopp: h.belopp, utfallDatum: h.idag, nastaPaminnelse: null }, atgarder };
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
  if (!OPPEN.includes(a.status) || !skickadDatum || a.utfall !== null) return { arende: a, atgarder: [] };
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
