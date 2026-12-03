/**
 * Besöksstatistik med egen räknare (api/h), utan kakor. Skickar bara från halvhyra.se och aldrig från ägarens
 * webbläsare (den som har sparat statistiknyckeln på /admin): lokalt, i tester och i förhandsvisningar räknas inget.
 * Bara sökvägen skickas – aldrig koden efter # i betal- och ärendelänkarna.
 */
import { EGNA_HOST, type Handling, type Traff } from "@/lib/matning";

export type Handelse = Handling;

/** Där /admin sparar statistiknyckeln. */
export const AGAR_NYCKEL = "halvhyra:statistiknyckel";

/** Handlingar som redan räknats i den här sidladdningen: varje handling räknas högst en gång. */
const skickade = new Set<string>();
let forstaSidvisning = true;

function agarensWebblasare(): boolean {
  try {
    return localStorage.getItem(AGAR_NYCKEL) !== null;
  } catch {
    return false;
  }
}

function skicka(t: Traff) {
  if (typeof window === "undefined" || !EGNA_HOST.includes(window.location.hostname) || agarensWebblasare()) return;
  try {
    navigator.sendBeacon("/api/h", new Blob([JSON.stringify(t)], { type: "application/json" }));
  } catch {
    // Räkningen får aldrig störa sidan.
  }
}

/** En sidvisning. Den första i en sidladdning tar med varifrån besökaren kom (värdnamnet, inte adressen) och skärmen. */
export function sidvisning(path: string) {
  if (path.startsWith("/admin")) return;
  const t: Traff = { k: "sida", p: path };
  if (forstaSidvisning) {
    forstaSidvisning = false;
    let r = "";
    try {
      r = document.referrer ? new URL(document.referrer).hostname : "";
    } catch {
      r = "";
    }
    t.r = r;
    t.e = window.matchMedia("(max-width: 767px)").matches ? "mobil" : "dator";
  }
  skicka(t);
}

/** Något besökaren gjorde. Egenskaperna blir en kort detalj, t.ex. "kyla.uppskattning". */
export function sparaHandelse(handelse: Handelse, props?: Record<string, string>): void {
  const detalj = props ? Object.values(props).join(".") : "";
  const nyckel = `${handelse}:${detalj}`;
  if (skickade.has(nyckel)) return;
  skickade.add(nyckel);
  skicka(detalj ? { k: "handling", h: handelse, d: detalj } : { k: "handling", h: handelse });
}
