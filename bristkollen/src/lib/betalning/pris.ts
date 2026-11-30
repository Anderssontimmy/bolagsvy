/**
 * Pris och krav. Ren logik utan anrop – testas i pris.test.ts.
 * Procentsatserna kommer från kalkylatorns tabell (utkast, se docs/JURIST-TODO.md).
 */
import { KYLA_GRANS, PROCENTSATSER, type ProcentRad, type Spann } from "@/data/procentsatser";
import type { Arende } from "@/lib/arende/status";
import { raknaUt, valjRad } from "@/lib/kalkylator";

/** Samma gränser som check-villkoret på pris i supabase/2026-11-30-betalning.sql. */
export const PRIS_MIN = 195;
export const PRIS_MAX = 5000;

type PrisIndata = Pick<Arende, "brist" | "temperatur" | "manadshyra">;

/**
 * Procent av månadshyran för bristen, eller null när vi inte kan räkna (yta, kyla utan temperatur eller varm kyla).
 * Samma fall som ger inget belopp i kalkylatorn, så att förslaget och kravets spann inte säger emot varandra.
 */
function manadsProcent(a: Pick<Arende, "brist" | "temperatur">): Spann | null {
  if (a.brist === "kyla" && (a.temperatur === null || a.temperatur >= KYLA_GRANS.varmGrans)) return null;
  const rad: ProcentRad = PROCENTSATSER[valjRad(a.brist, a.temperatur)];
  if (rad.berakning === "yta" || !rad.procent) return null;
  return rad.procent;
}

/**
 * Sajtens förslag: 50 % av mitten av en månads uppskattade nedsättning, avrundat nedåt till tiotal kronor,
 * lägst 195 kr och högst 5 000 kr. manad = uppskattad nedsättning per månad (visas för ägaren).
 * Utan spann (yta, kyla utan temperatur, varm kyla eller saknad hyra) blir förslaget 195 kr och manad null.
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
  // Ogiltigt datum ger NaN: räkna som 0 dagar så att inget krav kan skickas.
  const rad = a.kravFran && a.kravTill ? dagarMellan(a.kravFran, a.kravTill) : 0;
  const dagar = Number.isFinite(rad) ? Math.max(0, rad) : 0;
  return { min: 1, max: a.manadshyra ? Math.round((a.manadshyra * dagar) / 30) : 0 };
}
