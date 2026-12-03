/**
 * Lägen och tjänster för ärenden:
 * - "skarp": riktiga mejl och Supabase. Kräver alla variabler i SKARPA.
 * - "test":  lokalt, eller med HALVHYRA_TESTLAGE=ja i webbläsartesterna (sätts aldrig i drift).
 *            Minneslagring, inga mejl, länkar visas på skärmen.
 * - "av":    produktion utan inställningar. Tjänsten är avstängd och sajten visar "kommer snart".
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { brand } from "@/config/brand";
import { skapaAi, type Ai } from "@/lib/ai";
import { resendEpost, resendMottagning, type Epost, type Mottagning } from "@/lib/epost";
import type { Saljare } from "@/lib/betalning/mejl";
import { falskStripe, stripeKlient, type StripeKlient } from "@/lib/betalning/stripe";
import { minnesFiler, supabaseFiler, type FilLagring } from "./filer";
import { minnesLagring, supabaseLagring, type ArendeLagring } from "./lagring";

export type UtskickLage = "skarp" | "test" | "av";
type Env = Record<string, string | undefined>;

const SKARPA = [
  "RESEND_API_KEY",
  "UTSKICK_FRAN",
  "SUPABASE_URL",
  "SUPABASE_SECRET_KEY",
  "SVAR_DOMAN",
  "RESEND_WEBHOOK_SECRET",
  "CRON_SECRET",
  "LANK_HEMLIGHET",
] as const;

export function utskickLage(env: Env = process.env): UtskickLage {
  if (SKARPA.every((nyckel) => env[nyckel])) return "skarp";
  if (env.HALVHYRA_TESTLAGE === "ja") return "test";
  return env.NODE_ENV === "production" ? "av" : "test";
}

/** Satt när betalning är på. Säljaren är null när namn eller adress inte är ifyllda (då visas de inte). */
export type Betalning = { stripe: StripeKlient; webhookHemlighet: string; saljare: Saljare | null };

const TESTSALJARE: Saljare = { namn: "Testsäljare", adress: "Testgatan 1, 123 45 Teststad" };

const BETALNINGSVARIABLER = ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "GRANSKARE_EPOST"] as const;

let halvInstallningVarnad = false;

/**
 * Betalning är på: skarpt läge med Stripe-nycklar och granskare, eller testläge med HALVHYRA_TESTBETALNING=ja.
 * Skarpt läge kräver GRANSKARE_EPOST: ägaren sätter priset och granskar kravet, så utan granskare går det inte.
 * Säljarens namn och adress krävs inte (ägarens val 2026-12-03). Tomma och blanka värden räknas som saknade.
 */
export function betalningPa(env: Env = process.env): boolean {
  const lage = utskickLage(env);
  if (lage === "test") return env.HALVHYRA_TESTBETALNING === "ja";
  if (lage !== "skarp") return false;
  const saknas = BETALNINGSVARIABLER.filter((namn) => !env[namn]?.trim());
  if (saknas.length === 0) return true;
  // Någon har börjat slå på betalning men inte blivit klar. Säg det en gång per process, med bara namnen, aldrig värdena.
  if (!halvInstallningVarnad && (env.STRIPE_SECRET_KEY?.trim() || env.STRIPE_WEBHOOK_SECRET?.trim())) {
    halvInstallningVarnad = true;
    console.warn(`Betalning är avstängd – saknas: ${saknas.join(", ")}`);
  }
  return false;
}

/** Säljarens namn och adress när betalning är på och båda är ifyllda, annars null. */
export function saljare(env: Env = process.env): Saljare | null {
  if (!betalningPa(env)) return null;
  if (utskickLage(env) === "test") return TESTSALJARE;
  const namn = env.SALJARE_NAMN?.trim();
  const adress = env.SALJARE_ADRESS?.trim();
  return namn && adress ? { namn, adress } : null;
}

// Ligger på globalThis så att låtsas-Stripe minns sina återbetalningar mellan förfrågningar, som minnet i lagring.ts.
const globalt = globalThis as unknown as { __falskStripe?: StripeKlient };

function hamtaBetalning(env: Env, lage: "skarp" | "test"): Betalning | null {
  if (!betalningPa(env)) return null;
  const s = saljare(env);
  if (lage === "test") return { stripe: (globalt.__falskStripe ??= falskStripe()), webhookHemlighet: "whsec_test", saljare: s };
  return {
    stripe: stripeKlient((env.STRIPE_SECRET_KEY as string).trim()),
    webhookHemlighet: (env.STRIPE_WEBHOOK_SECRET as string).trim(),
    saljare: s,
  };
}

export type AktivaTjanster = {
  lage: "skarp" | "test";
  lagring: ArendeLagring;
  filer: FilLagring;
  /** Null i testläge: inga mejl skickas. */
  epost: Epost | null;
  mottagning: Mottagning | null;
  ai: Ai;
  fran: string;
  svarDoman: string;
  lankHemlighet: string;
  webhookHemlighet: string | null;
  cronHemlighet: string | null;
  /** Satt (GRANSKARE_EPOST): ägaren går igenom varje ärende innan det skickas till hyresvärden. */
  granskareEpost: string | null;
  /** Mejl till andra adresser på svardomänen (t.ex. hej@) skickas vidare hit. KONTAKT_TILL, annars GRANSKARE_EPOST. */
  kontaktTill: string | null;
  /** Null: betalning är av, tjänsten är gratis som före 2026-11-30. */
  betalning: Betalning | null;
};

export type Tjanster = AktivaTjanster | { lage: "av" };

export function hamtaTjanster(env: Env = process.env): Tjanster {
  const lage = utskickLage(env);
  if (lage === "av") return { lage };
  const ai = skapaAi(env);
  if (lage === "skarp") {
    const e = env as Record<(typeof SKARPA)[number], string>;
    return {
      lage,
      lagring: supabaseLagring(e.SUPABASE_URL, e.SUPABASE_SECRET_KEY),
      filer: supabaseFiler(e.SUPABASE_URL, e.SUPABASE_SECRET_KEY),
      epost: resendEpost(e.RESEND_API_KEY),
      mottagning: resendMottagning(e.RESEND_API_KEY),
      ai,
      fran: e.UTSKICK_FRAN,
      svarDoman: e.SVAR_DOMAN,
      lankHemlighet: e.LANK_HEMLIGHET,
      webhookHemlighet: e.RESEND_WEBHOOK_SECRET,
      cronHemlighet: e.CRON_SECRET,
      granskareEpost: env.GRANSKARE_EPOST || null,
      kontaktTill: env.KONTAKT_TILL || env.GRANSKARE_EPOST || null,
      betalning: hamtaBetalning(env, "skarp"),
    };
  }
  return {
    lage,
    lagring: minnesLagring(),
    filer: minnesFiler(),
    epost: null,
    mottagning: null,
    ai,
    fran: env.UTSKICK_FRAN ?? `${brand.namn} <anmalan@${brand.domän}>`,
    svarDoman: env.SVAR_DOMAN ?? `svar.${brand.domän}`,
    lankHemlighet: env.LANK_HEMLIGHET ?? "testlage-hemlighet",
    webhookHemlighet: null,
    cronHemlighet: null,
    granskareEpost: env.GRANSKARE_EPOST || null,
    kontaktTill: env.KONTAKT_TILL || env.GRANSKARE_EPOST || null,
    betalning: hamtaBetalning(env, "test"),
  };
}

/** Slumpad token till bekräftelselänken (256 bitar). */
export function skapaToken(): string {
  return randomBytes(32).toString("base64url");
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

// 32 tecken utan l, o, 0 och 1. 256 är jämnt delbart med 32, så alla tecken är lika vanliga.
const ALFABET = "abcdefghijkmnpqrstuvwxyz23456789";

export function skapaKortId(): string {
  return Array.from(randomBytes(10), (b) => ALFABET[b % 32]).join("");
}

/** Token till ärendesidan: kortId plus en signatur. Sparas inte – servern kan räkna fram den igen till varje mejl. */
export function sidaToken(kortId: string, hemlighet: string): string {
  return `${kortId}.${createHmac("sha256", hemlighet).update(kortId).digest("base64url").slice(0, 32)}`;
}

export function lasSidaToken(token: string, hemlighet: string): string | null {
  return lasToken(token, (kortId) => sidaToken(kortId, hemlighet));
}

/** Token till granskningssidan. Bara ägaren får den, och den fungerar inte som sidtoken. */
export function granskaToken(kortId: string, hemlighet: string): string {
  return `${kortId}.${createHmac("sha256", hemlighet).update(`granska:${kortId}`).digest("base64url").slice(0, 32)}`;
}

export function lasGranskaToken(token: string, hemlighet: string): string | null {
  return lasToken(token, (kortId) => granskaToken(kortId, hemlighet));
}

/** Token till betalningssidan. Kunden får den i mejlet. Fungerar inte som sid- eller granskningstoken. */
export function betalaToken(kortId: string, hemlighet: string): string {
  return `${kortId}.${createHmac("sha256", hemlighet).update(`betala:${kortId}`).digest("base64url").slice(0, 32)}`;
}

export function lasBetalaToken(token: string, hemlighet: string): string | null {
  return lasToken(token, (kortId) => betalaToken(kortId, hemlighet));
}

function lasToken(token: string, skapa: (kortId: string) => string): string | null {
  const [kortId, signatur] = token.split(".");
  if (!kortId || !signatur || !/^[a-z0-9]{10}$/.test(kortId)) return null;
  const vantad = Buffer.from(skapa(kortId).split(".")[1]);
  const given = Buffer.from(signatur);
  return given.length === vantad.length && timingSafeEqual(given, vantad) ? kortId : null;
}

/** Dagens datum i svensk tid, ÅÅÅÅ-MM-DD. */
export function idagSverige(nu: Date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(nu);
}
