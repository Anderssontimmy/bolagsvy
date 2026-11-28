"use client";

import { useEffect, useState, type FormEvent } from "react";
import { knappPrimar, knappSekundar } from "@/components/knappar";
import { BRISTTYPER } from "@/data/procentsatser";
import { datumText, tidText } from "@/lib/format";

type Vy = {
  status: "vantar_bekraftelse" | "vantar_granskning" | "avvisad" | "skickad" | "besvarad" | "atgardad";
  kundNamn: string;
  kundEpost: string;
  kundTelefon: string | null;
  hyresvardNamn: string;
  hyresvardEpost: string;
  brist: string;
  temperatur: number | null;
  sedan: string;
  skapad: string;
  skickad: string | null;
  avvisadOrsak: string | null;
  amne: string;
  brevtext: string;
  foton: { id: string; filnamn: string; lank: string }[];
  testlage: boolean;
};

const lasToken = () => window.location.hash.slice(1);

async function anrop(body: Record<string, unknown>) {
  const svar = await fetch("/api/arende/granska", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: lasToken(), ...body }),
  });
  return { ok: svar.ok, json: await svar.json().catch(() => ({})) };
}

/** Ägarens sida: gå igenom ett ärende och skicka det till hyresvärden eller avvisa det. */
export function GranskaSida() {
  const [vy, setVy] = useState<Vy | null>(null);
  const [laddar, setLaddar] = useState(true);
  const [fel, setFel] = useState("");
  const [visaAvvisa, setVisaAvvisa] = useState(false);
  const [orsak, setOrsak] = useState("");
  const [arbetar, setArbetar] = useState(false);

  useEffect(() => {
    let avbruten = false;
    (async () => {
      if (!lasToken()) {
        setFel("Länken saknar en kod. Öppna länken från mejlet igen.");
        setLaddar(false);
        return;
      }
      const { ok, json } = await anrop({});
      if (avbruten) return;
      if (ok) setVy(json);
      else setFel(json.meddelande ?? "Ärendet hittades inte.");
      setLaddar(false);
    })();
    return () => {
      avbruten = true;
    };
  }, []);

  async function utfor(body: Record<string, unknown>) {
    setArbetar(true);
    setFel("");
    try {
      const { ok, json } = await anrop(body);
      if (ok) setVy(json);
      else setFel(json.meddelande ?? "Något gick fel. Försök igen.");
    } catch {
      setFel("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      setArbetar(false);
    }
  }

  function avvisa(e: FormEvent) {
    e.preventDefault();
    void utfor({ handling: "avvisa", orsak });
  }

  if (laddar) return <p aria-live="polite">Hämtar ärendet …</p>;
  if (!vy) {
    return (
      <div className="rounded-2xl border-2 border-glod bg-glod-ljus p-5" role="alert">
        <p className="font-semibold">{fel}</p>
      </div>
    );
  }

  const brist = BRISTTYPER.find((b) => b.id === vy.brist)?.namn ?? vy.brist;
  const vantar = vy.status === "vantar_granskning";

  return (
    <div className="space-y-6">
      {vy.testlage && (
        <p className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus px-4 py-3 text-[0.95rem]">
          <strong>Testläge.</strong> Inga mejl skickas när du trycker på knapparna.
        </p>
      )}

      <section className="rounded-xl bg-gra p-5 sm:p-6" aria-labelledby="status-rubrik" role="status">
        <p className="text-sm font-medium text-primar">Status</p>
        <h2 id="status-rubrik" className="mt-1 text-2xl">
          {vantar
            ? "Väntar på din granskning"
            : vy.status === "avvisad"
              ? "Avvisat – kunden har fått din förklaring"
              : `Skickat till hyresvärden${vy.skickad ? ` ${tidText(vy.skickad)}` : ""}`}
        </h2>
        {vy.status === "avvisad" && vy.avvisadOrsak && <p className="mt-2 text-dampad">{vy.avvisadOrsak}</p>}
        <p className="mt-2 text-dampad">Inkom {tidText(vy.skapad)}. Hyran kan sänkas först från den dag hyresvärden får anmälan.</p>
      </section>

      <dl className="grid grid-cols-1 gap-x-4 gap-y-1 rounded-xl border border-linje bg-yta p-5 text-[0.95rem] sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-dampad">Kund</dt>
        <dd className="font-semibold break-words">
          {vy.kundNamn} &lt;{vy.kundEpost}&gt;{vy.kundTelefon ? `, ${vy.kundTelefon}` : ""}
        </dd>
        <dt className="text-dampad">Hyresvärd</dt>
        <dd className="font-semibold break-words">
          {vy.hyresvardNamn} &lt;{vy.hyresvardEpost}&gt;
        </dd>
        <dt className="text-dampad">Brist</dt>
        <dd className="font-semibold">
          {brist}
          {vy.temperatur !== null ? `, ${String(vy.temperatur).replace(".", ",")} °C` : ""}
        </dd>
        <dt className="text-dampad">Sedan</dt>
        <dd className="font-semibold">{datumText(vy.sedan)}</dd>
      </dl>

      {vy.foton.length > 0 && (
        <section aria-labelledby="foton-rubrik">
          <h2 id="foton-rubrik" className="text-xl">
            Foton
          </h2>
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {vy.foton.map((f, i) => (
              <li key={f.id}>
                <a href={f.lank} download={f.filnamn} className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- privat bild via tillfällig länk, inte via Next */}
                  <img src={f.lank} alt={`Foto ${i + 1} från kunden`} className="aspect-square w-full rounded-lg object-cover" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="brev-rubrik" className="overflow-hidden rounded-2xl border border-linje bg-yta">
        <h2 id="brev-rubrik" className="border-b border-linje bg-frost px-5 py-4 text-lg break-words">
          {vy.amne}
        </h2>
        <p className="px-5 py-5 leading-relaxed break-words whitespace-pre-wrap">{vy.brevtext}</p>
      </section>

      {fel && (
        <p className="rounded-xl border-2 border-glod bg-glod-ljus p-3 font-semibold" role="alert">
          {fel}
        </p>
      )}

      {vantar && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => utfor({ handling: "godkann" })}
              disabled={arbetar}
              className={`${knappPrimar} disabled:opacity-70`}
            >
              {arbetar && !visaAvvisa ? "Skickar …" : "Skicka till hyresvärden"}
            </button>
            <button type="button" onClick={() => setVisaAvvisa((v) => !v)} disabled={arbetar} className={knappSekundar}>
              Avvisa
            </button>
          </div>
          {visaAvvisa && (
            <form onSubmit={avvisa} className="space-y-3 rounded-xl bg-gra p-5">
              <label htmlFor="orsak" className="block font-semibold">
                Förklaring till kunden
              </label>
              <p id="orsak-hjalp" className="text-[0.95rem] text-dampad">
                Mejlas till kunden. Skriv kort varför anmälan inte skickas och vad kunden kan göra i stället.
              </p>
              <textarea
                id="orsak"
                rows={4}
                maxLength={2000}
                value={orsak}
                onChange={(e) => setOrsak(e.target.value)}
                aria-describedby="orsak-hjalp"
                className="block w-full rounded-xl border border-linje bg-yta px-4 py-3 text-lg text-black focus:border-primar"
              />
              <button type="submit" disabled={arbetar || orsak.trim().length < 5} className={`${knappSekundar} disabled:opacity-70`}>
                {arbetar ? "Skickar …" : "Avvisa och meddela kunden"}
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
