/** Sammanställningen på adminsidan: från databasens rader (antal per dag, typ, namn, detalj) till siffror och listor. */
import { HANDLINGAR, type Handling } from "./matning";
import type { StatRad } from "./statistik";

export interface Rakning {
  namn: string;
  antal: number;
}

export interface Sammanstallning {
  /** Besök = landningar: sidladdningar utifrån eller direkt. */
  besok: number;
  sidvisningar: number;
  /** Varje dag från den första med data (eller periodens början) till i dag, senaste först. */
  perDag: { dag: string; besok: number; sidvisningar: number }[];
  kallor: Rakning[];
  landningssidor: Rakning[];
  sidor: Rakning[];
  enheter: Rakning[];
  /** Varje handling i fast ordning, med andelen av besöken som gjorde den. */
  handlingar: { namn: Handling; antal: number; andel: number; detaljer: Rakning[] }[];
}

/** AI-tjänsterna bland källorna. */
export const AI_KALLOR = ["ChatGPT", "Perplexity", "Claude", "Gemini", "Copilot"];

function summera(rows: StatRad[], nyckel: (r: StatRad) => string): Rakning[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(nyckel(r), (m.get(nyckel(r)) ?? 0) + r.antal);
  return [...m].map(([namn, antal]) => ({ namn, antal })).sort((a, b) => b.antal - a.antal || a.namn.localeCompare(b.namn, "sv"));
}

/** Alla dagar från `fran` till `idag` ("2026-12-03"), senaste först. */
export function dagar(fran: string, idag: string): string[] {
  const out: string[] = [];
  const d = new Date(`${idag}T12:00:00Z`);
  const stop = new Date(`${fran}T12:00:00Z`);
  while (d >= stop) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return out;
}

export function sammanstall(rows: StatRad[], fran: string, idag: string): Sammanstallning {
  const landningar = rows.filter((r) => r.typ === "landning");
  const sidor = rows.filter((r) => r.typ === "sida");
  const besok = landningar.reduce((s, r) => s + r.antal, 0);
  // Dagarna före den första träffen (före lanseringen) visas inte.
  const forsta = rows.reduce((min, r) => (r.dag < min ? r.dag : min), idag);
  const perDag = dagar(forsta > fran ? forsta : fran, idag).map((dag) => ({
    dag,
    besok: landningar.filter((r) => r.dag === dag).reduce((s, r) => s + r.antal, 0),
    sidvisningar: sidor.filter((r) => r.dag === dag).reduce((s, r) => s + r.antal, 0),
  }));
  const handlingar = HANDLINGAR.map((namn) => {
    const egna = rows.filter((r) => r.typ === "handling" && r.namn === namn);
    const antal = egna.reduce((s, r) => s + r.antal, 0);
    return {
      namn,
      antal,
      andel: besok > 0 ? Math.round((antal / besok) * 100) : 0,
      detaljer: summera(egna.filter((r) => r.detalj !== ""), (r) => r.detalj),
    };
  });
  return {
    besok,
    sidvisningar: sidor.reduce((s, r) => s + r.antal, 0),
    perDag,
    kallor: summera(landningar, (r) => r.namn),
    landningssidor: summera(landningar, (r) => r.detalj),
    sidor: summera(sidor, (r) => r.namn),
    enheter: summera(rows.filter((r) => r.typ === "enhet"), (r) => r.namn),
    handlingar,
  };
}
