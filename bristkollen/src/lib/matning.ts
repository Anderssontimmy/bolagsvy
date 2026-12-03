/**
 * Besöksräkningen, den del som både sidan och räknaren på servern (api/h) använder. Inga kakor och inga
 * personuppgifter: varje träff blir bara ett antal per dag, typ, namn och detalj. Samma upplägg som Livligt.se.
 */

/** Det besökarna gör som räknas (samma namn som sparaHandelse i analys.ts). */
export const HANDLINGAR = ["kalkylator_start", "kalkylator_klar", "vantelista_anmalan", "anmalan_skickad"] as const;
export type Handling = (typeof HANDLINGAR)[number];

/** Skärmen besöket gjordes på: smalare än 768 px är mobil. */
export const ENHETER = ["mobil", "dator"] as const;

/**
 * En träff från sidan. `r` och `e` finns bara på den första sidvisningen i en sidladdning: värdnamnet i
 * `document.referrer` (eller "" när besökaren kom direkt) och skärmen, se `ENHETER`.
 */
export type Traff = { k: "sida"; p: string; r?: string; e?: string } | { k: "handling"; h: Handling; d?: string };

export interface Rad {
  typ: "sida" | "landning" | "enhet" | "handling";
  namn: string;
  detalj: string;
}

/** Sajtens egna värdnamn. En sidladdning härifrån är ingen landning. */
export const EGNA_HOST = ["halvhyra.se", "www.halvhyra.se"];

/** Varifrån en landning kom, grupperat, så att inga godtyckliga adresser sparas. */
const KALLOR: [RegExp, string][] = [
  // gemini.google.com ligger under google.com, så den prövas före Google.
  [/(^|\.)gemini\.google\.com$/, "Gemini"],
  // google.se, google.com, google.co.uk: "google." följt bara av landsdomänen.
  [/(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/, "Google"],
  [/(^|\.)bing\.com$/, "Bing"],
  [/(^|\.)duckduckgo\.com$/, "DuckDuckGo"],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, "ChatGPT"],
  [/(^|\.)perplexity\.ai$/, "Perplexity"],
  [/(^|\.)claude\.ai$/, "Claude"],
  [/(^|\.)copilot\.microsoft\.com$/, "Copilot"],
  [/(^|\.)(facebook\.com|fb\.com|instagram\.com)$/, "Facebook/Instagram"],
  [/(^|\.)reddit\.com$/, "Reddit"],
  [/(^|\.)flashback\.org$/, "Flashback"],
  [/(^|\.)(t\.co|x\.com|twitter\.com)$/, "X"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
];

export function kalla(host: string): string {
  const h = host.trim().toLowerCase();
  if (h === "") return "Direkt";
  return KALLOR.find(([re]) => re.test(h))?.[1] ?? "Annan sajt";
}

/** Sökvägen utan fråga och kod (efter #), utan snedstreck sist. Allt annat än små bokstäver, siffror, - och / avvisas. */
export function normPath(p: unknown): string | null {
  if (typeof p !== "string" || p.length > 80) return null;
  const path = p.split(/[?#]/)[0];
  if (!/^\/[a-z0-9\-/]*$/.test(path) || path.includes("//")) return null;
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** Robotar och förhandsvisningar räknas inte. Googlebot kör JavaScript och skulle annars räknas som besök. */
export function isBot(ua: string): boolean {
  return ua === "" || /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|python|curl|wget/i.test(ua);
}

/** Dagen i svensk tid, "2026-12-03". */
export function stockholmDay(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(d);
}

const DETALJ = /^[a-z0-9_.-]{1,40}$/;

/** Raderna en träff ger i databasen, eller en tom lista om träffen inte är giltig. */
export function rader(t: unknown): Rad[] {
  if (typeof t !== "object" || t === null) return [];
  const x = t as Record<string, unknown>;
  if (x.k === "sida") {
    const path = normPath(x.p);
    if (path === null) return [];
    const out: Rad[] = [{ typ: "sida", namn: path, detalj: "" }];
    if (typeof x.r === "string" && x.r.length <= 120 && !EGNA_HOST.includes(x.r.toLowerCase())) {
      out.push({ typ: "landning", namn: kalla(x.r), detalj: path });
      // Skärmen räknas en gång per besök, som landningen.
      if (typeof x.e === "string" && (ENHETER as readonly string[]).includes(x.e)) out.push({ typ: "enhet", namn: x.e, detalj: "" });
    }
    return out;
  }
  if (x.k === "handling" && typeof x.h === "string" && (HANDLINGAR as readonly string[]).includes(x.h)) {
    const detalj = typeof x.d === "string" && DETALJ.test(x.d) ? x.d : "";
    return [{ typ: "handling", namn: x.h, detalj }];
  }
  return [];
}
