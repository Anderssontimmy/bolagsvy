"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { knappPrimar } from "@/components/knappar";
import { BRISTTYPER } from "@/data/procentsatser";
import { AGAR_NYCKEL } from "@/lib/analys";
import type { Handling } from "@/lib/matning";
import type { StatRad } from "@/lib/statistik";
import { AI_KALLOR, sammanstall, type Rakning } from "@/lib/statistik-vy";

const HANDLING_TEXT: Record<Handling, string> = {
  kalkylator_start: "Började fylla i kalkylatorn",
  kalkylator_klar: "Fick ett resultat i kalkylatorn",
  vantelista_anmalan: "Skrev upp sig på väntelistan",
  anmalan_skickad: "Bekräftade en anmälan",
};

const DETALJ_TEXT: Record<string, string> = {
  ...Object.fromEntries(BRISTTYPER.map((b) => [b.id, b.namn])),
  uppskattning: "fick en uppskattning",
  ej_anmald: "inte anmäld skriftligt",
  inget_varde: "inget belopp",
  inte_kallt: "inte kallt nog",
};

const detaljText = (d: string) =>
  d
    .split(".")
    .map((del) => DETALJ_TEXT[del] ?? del)
    .join(", ");

type Svar = { fran: string; idag: string; rader: StatRad[] };

const NYCKEL_EVENT = "halvhyra-statistiknyckel";
const tal = (n: number) => n.toLocaleString("sv-SE");

function sparaNyckel(v: string) {
  try {
    localStorage.setItem(AGAR_NYCKEL, v);
  } catch {
    // Utan lagring gäller nyckeln bara den här gången, se `manuell`.
  }
  window.dispatchEvent(new Event(NYCKEL_EVENT));
}

function prenumerera(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(NYCKEL_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(NYCKEL_EVENT, cb);
  };
}

function lasNyckel(): string | null {
  try {
    return localStorage.getItem(AGAR_NYCKEL);
  } catch {
    return null;
  }
}

/** Statistiken från räknaren. Nyckeln kan stå efter # i länken och sparas i webbläsaren, som då inte räknas. */
export function AdminStatistik() {
  // undefined = före hydreringen, null = ingen nyckel sparad.
  const sparad = useSyncExternalStore(prenumerera, lasNyckel, () => undefined);
  const [manuell, setManuell] = useState<string | null>(null);
  const nyckel = manuell ?? sparad;
  const [antalDagar, setAntalDagar] = useState(30);
  const [resultat, setResultat] = useState<{ fraga: string; svar?: Svar; fel?: string } | null>(null);

  // Nyckeln i länken (#nyckel) sparas och tas bort ur adressfältet och historiken.
  useEffect(() => {
    const fran = window.location.hash.slice(1);
    if (!fran) return;
    history.replaceState(null, "", window.location.pathname);
    sparaNyckel(fran);
  }, []);

  const fraga = nyckel ? `${antalDagar}|${nyckel}` : null;
  useEffect(() => {
    if (!nyckel || !fraga) return;
    let aktiv = true;
    fetch(`/api/statistik?dagar=${antalDagar}`, { headers: { authorization: `Bearer ${nyckel}` }, cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) throw new Error("Fel nyckel.");
        if (!res.ok) throw new Error(`Statistiken kunde inte hämtas (${res.status}).`);
        const svar = (await res.json()) as Svar;
        if (aktiv) setResultat({ fraga, svar });
      })
      .catch((err: unknown) => {
        if (aktiv) setResultat({ fraga, fel: err instanceof Error ? err.message : "Statistiken kunde inte hämtas." });
      });
    return () => {
      aktiv = false;
    };
  }, [nyckel, antalDagar, fraga]);

  const aktuellt = resultat && resultat.fraga === fraga ? resultat : null;
  const fel = aktuellt?.fel ?? null;
  const svar = aktuellt?.svar ?? null;
  const s = useMemo(() => (svar ? sammanstall(svar.rader, svar.fran, svar.idag) : null), [svar]);

  const spara = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = String(new FormData(e.currentTarget).get("nyckel") ?? "").trim();
    if (!v) return;
    setManuell(v);
    sparaNyckel(v);
  };

  if (sparad === undefined) return null;

  if (!nyckel || fel === "Fel nyckel.") {
    return (
      <form onSubmit={spara} className="max-w-sm space-y-3">
        {fel && <p className="text-glod">{fel}</p>}
        <label className="block font-medium" htmlFor="nyckel">
          Nyckel
        </label>
        <input
          id="nyckel"
          name="nyckel"
          type="password"
          autoComplete="off"
          className="min-h-12 w-full rounded-lg border border-linje bg-yta px-3 text-black"
        />
        <button type="submit" className={knappPrimar}>
          Visa statistiken
        </button>
      </form>
    );
  }

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
        {[7, 30, 90].map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={antalDagar === n}
            onClick={() => setAntalDagar(n)}
            className={`min-h-11 rounded-full px-4 font-medium ${antalDagar === n ? "bg-primar text-white" : "border border-linje bg-yta text-black"}`}
          >
            {n} dagar
          </button>
        ))}
      </div>

      {fel && <p className="text-glod">{fel}</p>}
      {!s && !fel && <p className="text-dampad">Hämtar …</p>}

      {s && (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Siffra etikett="Besök" varde={s.besok} />
            <Siffra etikett="Sidvisningar" varde={s.sidvisningar} />
            <Siffra etikett="Från Google" varde={s.kallor.find((k) => k.namn === "Google")?.antal ?? 0} />
            <Siffra
              etikett="Från AI-tjänster"
              varde={s.kallor.filter((k) => AI_KALLOR.includes(k.namn)).reduce((sum, k) => sum + k.antal, 0)}
            />
          </dl>
          <p className="-mt-6 text-sm text-dampad">
            Ett besök är en sidladdning som kommer utifrån eller direkt. Robotar räknas inte, och en omladdning räknas igen.
            Den här webbläsaren räknas inte, eftersom nyckeln är sparad här.
          </p>

          <Avsnitt titel="Vad besökarna gör">
            <table className="w-full">
              <thead>
                <tr className="text-left text-sm text-dampad">
                  <th className="py-2 font-semibold">Handling</th>
                  <th className="py-2 text-right font-semibold">Antal</th>
                  <th className="py-2 text-right font-semibold">Av besöken</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-linje">
                {s.handlingar.map((h) => (
                  <tr key={h.namn}>
                    <td className="py-2 pr-3 align-top">
                      {HANDLING_TEXT[h.namn]}
                      {h.detaljer.length > 0 && (
                        <span className="block text-sm text-dampad">
                          {h.detaljer.map((d) => `${detaljText(d.namn)}: ${tal(d.antal)}`).join(" · ")}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right align-top tabular-nums">{tal(h.antal)}</td>
                    <td className="py-2 text-right align-top tabular-nums">{h.andel}&nbsp;%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Avsnitt>

          <div className="grid gap-10 lg:grid-cols-2">
            <Avsnitt titel="Varifrån besökarna kommer">
              <Lista rader={s.kallor} tom="Inga besök än." />
            </Avsnitt>
            <Avsnitt titel="Mobil eller dator">
              <Lista rader={s.enheter} tom="Inga besök än." />
            </Avsnitt>
            <Avsnitt titel="Där besökarna landar">
              <Lista rader={s.landningssidor.slice(0, 15)} tom="Inga besök än." />
            </Avsnitt>
            <Avsnitt titel="Mest lästa sidor">
              <Lista rader={s.sidor.slice(0, 20)} tom="Inga sidvisningar än." />
            </Avsnitt>
            <Avsnitt titel="Per dag">
              <table className="w-full">
                <thead>
                  <tr className="text-left text-sm text-dampad">
                    <th className="py-2 font-semibold">Dag</th>
                    <th className="py-2 text-right font-semibold">Besök</th>
                    <th className="py-2 text-right font-semibold">Sidvisningar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-linje">
                  {s.perDag.map((d) => (
                    <tr key={d.dag}>
                      <td className="py-1.5 tabular-nums">{d.dag}</td>
                      <td className="py-1.5 text-right tabular-nums">{tal(d.besok)}</td>
                      <td className="py-1.5 text-right tabular-nums">{tal(d.sidvisningar)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Avsnitt>
          </div>
        </>
      )}
    </div>
  );
}

function Siffra({ etikett, varde }: { etikett: string; varde: number }) {
  return (
    <div className="rounded-xl bg-gra px-4 py-3">
      <dt className="text-sm font-semibold text-dampad">{etikett}</dt>
      <dd className="mt-1 text-3xl font-semibold tabular-nums">{tal(varde)}</dd>
    </div>
  );
}

function Avsnitt({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="border-t border-black pt-4 text-2xl">{titel}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Lista({ rader, tom }: { rader: Rakning[]; tom: string }) {
  if (rader.length === 0) return <p className="text-dampad">{tom}</p>;
  return (
    <ul className="divide-y divide-linje">
      {rader.map((r) => (
        <li key={r.namn} className="flex items-baseline justify-between gap-4 py-1.5">
          <span className="min-w-0 break-words">{r.namn}</span>
          <span className="tabular-nums">{tal(r.antal)}</span>
        </li>
      ))}
    </ul>
  );
}
