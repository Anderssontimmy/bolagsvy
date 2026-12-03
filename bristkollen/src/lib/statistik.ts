/**
 * Besöksstatistikens lagring: tabellen halvhyra_traffar i Supabase (antal per dag, typ, namn och detalj).
 * Uppräkningen görs av databasfunktionen halvhyra_rakna, som bara servern (service role) får anropa.
 */
import type { Rad } from "./matning";

export type StatRad = { dag: string; typ: string; namn: string; detalj: string; antal: number };

export interface Statistiklagring {
  /** Räknar upp varje rad med ett för dagen. */
  rakna(dag: string, rader: Rad[]): Promise<void>;
  /** Alla rader från och med dagen `fran`, äldst först. */
  hamta(fran: string): Promise<StatRad[]>;
}

const SIDA = 1000; // PostgREST lämnar högst så många rader per svar.

export function supabaseStatistik(url: string, nyckel: string, fetchFn: typeof fetch = fetch): Statistiklagring {
  const bas = `${url.replace(/\/$/, "")}/rest/v1`;
  const rubriker = { apikey: nyckel, Authorization: `Bearer ${nyckel}`, "Content-Type": "application/json" };
  async function kolla(svar: Response) {
    if (!svar.ok) throw new Error(`Supabase svarade ${svar.status}`);
  }
  return {
    async rakna(dag, rader) {
      await kolla(
        await fetchFn(`${bas}/rpc/halvhyra_rakna`, {
          method: "POST",
          headers: rubriker,
          body: JSON.stringify({ p_dag: dag, p_rader: rader }),
          cache: "no-store",
        }),
      );
    },
    async hamta(fran) {
      const alla: StatRad[] = [];
      for (let start = 0; ; start += SIDA) {
        const svar = await fetchFn(
          `${bas}/halvhyra_traffar?dag=gte.${encodeURIComponent(fran)}&select=dag,typ,namn,detalj,antal` +
            `&order=dag.asc,typ.asc,namn.asc,detalj.asc&limit=${SIDA}&offset=${start}`,
          { headers: rubriker, cache: "no-store" },
        );
        await kolla(svar);
        const del = (await svar.json()) as StatRad[];
        alla.push(...del);
        if (del.length < SIDA) return alla;
      }
    },
  };
}

/** Supabase när det är inställt, annars null: då räknas ingenting (lokalt och i testerna). */
export function hamtaStatistik(env: Record<string, string | undefined> = process.env): Statistiklagring | null {
  const url = env.SUPABASE_URL?.trim();
  const nyckel = env.SUPABASE_SECRET_KEY?.trim();
  return url && nyckel ? supabaseStatistik(url, nyckel) : null;
}
