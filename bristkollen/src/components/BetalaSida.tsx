"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { knappPrimar, knappSekundar } from "@/components/knappar";
import { datumText, kronor, kronorSpann } from "@/lib/format";

type Vy = {
  status: string;
  kanBetala: boolean;
  betald: boolean;
  pris: number | null;
  manad: { min: number; max: number } | null;
  hyresvardNamn: string;
  betalaSenast: string | null;
  saljare: { namn: string; adress: string } | null;
  testlage: boolean;
};

const lasToken = () => window.location.hash.slice(1);

async function anrop(url: string, body: Record<string, unknown>) {
  const svar = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: lasToken(), ...body }),
  });
  return { ok: svar.ok, status: svar.status, json: await svar.json().catch(() => ({})) };
}

/** Kundens betalningssida. Inga förkryssade rutor, priset kommer från servern. */
export function BetalaSida() {
  const [vy, setVy] = useState<Vy | null>(null);
  const [laddar, setLaddar] = useState(true);
  // Fel från servern eller vid inläsning. Felet vid rutan om direkt anmälan ligger för sig i checkFel.
  const [fel, setFel] = useState("");
  const [checkFel, setCheckFel] = useState("");
  const [direkt, setDirekt] = useState(false);
  const [arbetar, setArbetar] = useState(false);
  const [vantarPaStripe, setVantarPaStripe] = useState(false);
  // Tillbaka från Stripe men bekräftelsen har inte kommit. Betalformuläret visas då aldrig.
  const [obekraftad, setObekraftad] = useState(false);
  const [kontrollerar, setKontrollerar] = useState(false);
  const [kontrollSvar, setKontrollSvar] = useState("");

  useEffect(() => {
    let avbruten = false;
    (async () => {
      if (!lasToken()) {
        setFel("Länken saknar en kod. Öppna länken från mejlet igen.");
        setLaddar(false);
        return;
      }
      // Tillbaka från Stripe: vänta en stund på att Stripes bekräftelse hinner fram.
      // Då visas aldrig betalformuläret, ens om en förfrågan misslyckas.
      const franStripe = new URLSearchParams(window.location.search).get("betald") === "1";
      if (franStripe) setVantarPaStripe(true);
      try {
        for (let forsok = 0; !avbruten; forsok++) {
          const { ok, json } = await anrop("/api/betala", {});
          if (avbruten) return;
          if (!ok) {
            if (franStripe) setObekraftad(true);
            else setFel(json.meddelande ?? "Ärendet hittades inte.");
            break;
          }
          setVy(json);
          if (json.betald || !franStripe) break;
          if (forsok >= 9) {
            setObekraftad(true);
            break;
          }
          await new Promise((r) => setTimeout(r, 3000));
        }
      } catch {
        if (avbruten) return;
        if (franStripe) setObekraftad(true);
        else setFel("Vi fick ingen kontakt med servern. Ladda om sidan.");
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

  // Webbläsaren kan återställa sidan från minnet när man går tillbaka från Stripe. Då ska knappen vara användbar igen.
  useEffect(() => {
    const vidVisning = (e: PageTransitionEvent) => {
      if (e.persisted) setArbetar(false);
    };
    window.addEventListener("pageshow", vidVisning);
    return () => window.removeEventListener("pageshow", vidVisning);
  }, []);

  /** Hämtar vyn igen, till exempel när servern säger att ärendet har ändrats. Misslyckas det står det som redan visas kvar. */
  async function laddaOm() {
    try {
      const ny = await anrop("/api/betala", {});
      if (ny.ok) setVy(ny.json);
    } catch {
      // Behåll det som redan visas.
    }
  }

  async function kontrolleraIgen() {
    setKontrollerar(true);
    setKontrollSvar("");
    try {
      const { ok, json } = await anrop("/api/betala", {});
      if (!ok) setKontrollSvar(json.meddelande ?? "Något gick fel. Försök igen.");
      else {
        setVy(json);
        if (!json.betald) setKontrollSvar("Ingen bekräftelse än. Försök igen om en stund.");
      }
    } catch {
      setKontrollSvar("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      setKontrollerar(false);
    }
  }

  async function betala() {
    if (!direkt) {
      setCheckFel("Kryssa i rutan om att vi får skicka anmälan direkt.");
      document.getElementById("direkt")?.focus();
      return;
    }
    setArbetar(true);
    setFel("");
    setCheckFel("");
    // Knappen förblir låst medan webbläsaren går till Stripe, så att ett dubbelklick inte skapar två betalningar.
    let tillStripe = false;
    try {
      if (vy?.testlage) {
        const { ok, status, json } = await anrop("/api/betala/simulera", { direkt: true });
        if (!ok) {
          setFel(json.meddelande ?? "Något gick fel. Försök igen.");
          // 409/410: ärendet har ändrats (redan betalt eller stängt). Visa det som gäller nu.
          if (status === 409 || status === 410) await laddaOm();
          return;
        }
        await laddaOm();
        return;
      }
      const { ok, status, json } = await anrop("/api/betala", { handling: "betala", direkt: true });
      if (ok && typeof json.url === "string") {
        tillStripe = true;
        window.location.assign(json.url);
        return;
      }
      setFel(json.meddelande ?? "Betalningen kunde inte startas. Försök igen.");
      if (status === 409 || status === 410) await laddaOm();
    } catch {
      setFel("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      if (!tillStripe) setArbetar(false);
    }
  }

  if (vantarPaStripe) return <p role="status">Vi väntar på bekräftelse från Stripe …</p>;
  if (laddar) return <p aria-live="polite">Hämtar betalningen …</p>;
  if (obekraftad && !vy?.betald) {
    return (
      <section className="space-y-4 rounded-2xl border-2 border-glod bg-glod-ljus p-5 sm:p-7" aria-labelledby="obekraftad-rubrik">
        <h2 id="obekraftad-rubrik" className="text-2xl font-semibold">
          Betalningen är inte bekräftad än
        </h2>
        <p>Vi har inte fått bekräftelsen från Stripe än. Betala inte igen – det kan ta en stund. Kontrollera igen om en minut.</p>
        <p>Misslyckades betalningen? Öppna länken från mejlet igen, så kan du betala på nytt.</p>
        <button type="button" onClick={kontrolleraIgen} disabled={kontrollerar} className={`${knappSekundar} disabled:opacity-70`}>
          {kontrollerar ? "Kontrollerar …" : "Kontrollera igen"}
        </button>
        <p role="status" className="font-semibold">
          {kontrollSvar}
        </p>
      </section>
    );
  }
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
          {vy.status === "avbruten" ? "Ärendet är avslutat" : "Tack! Betalningen är klar."}
        </h2>
        <p>
          {vy.status === "vantar_betalning" || vy.status === "obetald"
            ? `Vi skickar anmälan till ${vy.hyresvardNamn} nu. Du får ett mejl med kvitto när den är skickad.`
            : vy.status === "avbruten"
              ? "Ärendet är avslutat och pengarna betalas tillbaka."
              : `Betalningen är klar och anmälan är skickad till ${vy.hyresvardNamn}.`}
        </p>
        <p>Följ ditt ärende via länken i mejlet från oss.</p>
      </section>
    );
  }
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
          <li>
            Vi tar fram ett krav på hyresnedsättning i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan,
            och skickar det när vi har gått igenom det.
          </li>
        </ul>

        <h3 className="mt-6 text-lg font-semibold">Pengarna tillbaka</h3>
        <p className="mt-2">
          Säger hyresvärden nej, eller har hyresvärden inte gått med på sänkt hyra inom 60 dagar efter kravet, får du
          tillbaka hela beloppet. Blir nedsättningen lägre än priset får du tillbaka mellanskillnaden. Vi kan inte lova att
          hyresvärden går med på kravet.
        </p>

        <h3 className="mt-6 text-lg font-semibold">{vy.saljare ? "Säljare" : "Betalningen"}</h3>
        <p className="mt-2">
          {vy.saljare
            ? `${vy.saljare.namn}, ${vy.saljare.adress}. På ditt kontoutdrag syns betalningen med säljarens namn och ordet HALVHYRA.`
            : "På ditt kontoutdrag syns betalningen med ordet HALVHYRA."}{" "}
          Betalningen sköts av Stripe – vi ser aldrig dina kortuppgifter.
        </p>
      </section>

      <div className="rounded-2xl border border-linje bg-yta p-5 sm:p-6">
        {fel && (
          <p className="mb-3 font-semibold text-glod" role="alert">
            {fel}
          </p>
        )}
        {checkFel && (
          <p id="direkt-fel" className="mb-3 font-semibold text-glod" role="alert">
            {checkFel}
          </p>
        )}
        <div className="flex items-start gap-3">
          <input
            id="direkt"
            type="checkbox"
            checked={direkt}
            onChange={(e) => {
              setDirekt(e.target.checked);
              if (e.target.checked) setCheckFel("");
            }}
            aria-describedby={checkFel ? "direkt-fel" : undefined}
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
          {arbetar ? "Öppnar betalningen …" : vy.testlage ? "Simulera betalning" : `Betala ${kronor(vy.pris ?? 0)}`}
        </button>
      </div>
    </div>
  );
}
