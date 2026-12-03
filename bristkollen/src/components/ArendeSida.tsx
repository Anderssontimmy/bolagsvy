"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { knappPrimar, knappSekundar } from "@/components/knappar";
import { KATEGORI_TEXT, RESERV_TOLKNING, type Kategori } from "@/lib/ai/typer";
import { arBetaldEjSkickad } from "@/lib/arende/status";
import { datumText, idagIso, kronor, tidText } from "@/lib/format";

type Meddelande = {
  id: string;
  riktning: "ut" | "in";
  typ: "anmalan" | "paminnelse" | "kundsvar" | "krav" | "hyresvardssvar" | "okand_avsandare";
  fran: string;
  amne: string;
  text: string;
  aiSammanfattning: string | null;
  aiKategori: Kategori | null;
  aiFraga: string | null;
  skapad: string;
};
type Bilaga = { id: string; meddelandeId: string | null; kalla: "kund" | "hyresvard"; filnamn: string; mime: string; lank: string };
type Vy = {
  status:
    | "vantar_bekraftelse"
    | "vantar_granskning"
    | "avvisad"
    | "vantar_betalning"
    | "obetald"
    | "skickad"
    | "besvarad"
    | "atgardad"
    | "avbruten";
  hyresvardNamn: string;
  hyresvardEpost: string;
  amne: string;
  skickad: string | null;
  skickadDatum: string | null;
  atgardad: string | null;
  avvisadOrsak: string | null;
  uppskattning: string | null;
  betald: boolean;
  pris: number | null;
  betalaSenast: string | null;
  betalaLank: string | null;
  kravStatus: "vantar_granskning" | "skickat" | null;
  kravFran: string | null;
  kravTill: string | null;
  kravBelopp: number | null;
  kravSkickad: string | null;
  garantiSlut: string | null;
  utfall: "ja" | "nej" | "utgatt" | null;
  utfallBelopp: number | null;
  kanSvara: boolean;
  kanBegaraKrav: boolean;
  testlage: boolean;
  meddelanden: Meddelande[];
  bilagor: Bilaga[];
};

const RUBRIK: Record<Meddelande["typ"], string> = {
  anmalan: "Anmälan skickad",
  paminnelse: "Påminnelse skickad",
  kundsvar: "Du svarade",
  krav: "Krav på hyresnedsättning skickat",
  hyresvardssvar: "Hyresvärden svarade",
  okand_avsandare: "Mejl från okänd avsändare",
};
const STATUS: Record<Vy["status"], string> = {
  vantar_bekraftelse: "Inte skickad än",
  vantar_granskning: "Vi går igenom din anmälan",
  avvisad: "Anmälan skickades inte",
  vantar_betalning: "Väntar på betalning",
  obetald: "Stängt – ingen betalning",
  skickad: "Skickad – väntar på svar",
  besvarad: "Hyresvärden har svarat",
  atgardad: "Avslutat – bristen är åtgärdad",
  avbruten: "Avslutat – pengarna betalas tillbaka",
};
const d = (datum: string | null) => (datum ? datumText(datum) : "");
const inmatning = "block w-full rounded-xl border border-linje bg-yta px-4 py-3 text-lg text-black focus:border-primar";
const lasToken = () => window.location.hash.slice(1);

async function anrop(body: Record<string, unknown>, url = "/api/arende/sida") {
  const svar = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: lasToken(), ...body }),
  });
  return { ok: svar.ok, status: svar.status, json: await svar.json().catch(() => ({})) };
}

export function ArendeSida() {
  const [vy, setVy] = useState<Vy | null>(null);
  const [laddar, setLaddar] = useState(true);
  const [fel, setFel] = useState("");
  // Räknas upp vid varje fel så att fokus flyttas till felet även när texten är densamma som förra gången.
  const [felNr, setFelNr] = useState(0);
  const [klart, setKlart] = useState("");
  const [klartNr, setKlartNr] = useState(0);
  const [svarText, setSvarText] = useState("");
  // Sätts när ärendet har hämtats – dagens datum får inte läsas när sidan förrenderas.
  const [datum, setDatum] = useState("");
  const [arbetar, setArbetar] = useState<"" | "svara" | "atgardad" | "simulera" | "krav">("");
  const [bekraftaKrav, setBekraftaKrav] = useState(false);
  const felRef = useRef<HTMLParagraphElement>(null);
  const klartRef = useRef<HTMLParagraphElement>(null);
  const atergaTillKrav = useRef(false);

  function visaFel(meddelande: string) {
    setFel(meddelande);
    setFelNr((n) => n + 1);
  }

  useEffect(() => {
    let avbruten = false;
    (async () => {
      if (!lasToken()) {
        setFel("Länken saknar en kod. Öppna länken från mejlet igen.");
        setLaddar(false);
        return;
      }
      try {
        const { ok, json } = await anrop({});
        if (avbruten) return;
        if (ok) setVy(json);
        else setFel(json.meddelande ?? "Ärendet hittades inte.");
        setDatum(idagIso());
      } catch {
        if (avbruten) return;
        setFel("Vi fick ingen kontakt med servern. Ladda om sidan.");
      }
      setLaddar(false);
    })();
    return () => {
      avbruten = true;
    };
  }, []);

  // Felet får fokus när det dyker upp, så att det syns och läses upp.
  useEffect(() => {
    if (felNr > 0) felRef.current?.focus();
  }, [felNr]);

  // Bekräftelsen av kravet flyttar fokus till sin bekräftaknapp. Avbryt lämnar fokus på knappen som öppnade steget.
  useEffect(() => {
    if (bekraftaKrav) document.getElementById("krav-bekrafta")?.focus();
    else if (atergaTillKrav.current) {
      document.getElementById("krav-trigger")?.focus();
      atergaTillKrav.current = false;
    }
  }, [bekraftaKrav]);

  // Efter en lyckad åtgärd kan knappen som hade fokus ha försvunnit. Då flyttas fokus till statusmeddelandet.
  useEffect(() => {
    if (klartNr > 0 && (!document.activeElement || document.activeElement === document.body)) klartRef.current?.focus();
  }, [klartNr]);

  async function utfor(typ: "svara" | "atgardad" | "simulera" | "krav", body: Record<string, unknown>, lyckat: string) {
    setArbetar(typ);
    setFel("");
    setKlart("");
    try {
      if (typ === "simulera") {
        await anrop(body, "/api/arende/simulera");
        body = {};
      }
      const { ok, status, json } = await anrop(body);
      if (ok) {
        setVy(json);
        setBekraftaKrav(false);
        setKlart(lyckat);
        setKlartNr((n) => n + 1);
        return true;
      }
      visaFel(json.meddelande ?? "Något gick fel. Försök igen.");
      if (status === 409) {
        // Ärendet har ändrats sedan sidan hämtades. Visa det som gäller nu, meddelandet står kvar.
        try {
          const ny = await anrop({});
          if (ny.ok) {
            setVy(ny.json);
            setBekraftaKrav(false);
          }
        } catch {
          // Behåll det som redan visas.
        }
      }
    } catch {
      visaFel("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      setArbetar("");
    }
    return false;
  }

  async function svara(e: FormEvent) {
    e.preventDefault();
    if (await utfor("svara", { handling: "svara", text: svarText }, "Ditt svar är skickat till hyresvärden. Du har fått en kopia.")) {
      setSvarText("");
    }
  }

  async function atgardad(e: FormEvent) {
    e.preventDefault();
    await utfor("atgardad", { handling: "atgardad", datum }, atgardadText());
  }

  /** Vad kunden får veta efter "Bristen är åtgärdad". Bygger på ärendets läge innan åtgärden. */
  function atgardadText(): string {
    if (!vy?.betald) return "Ärendet är avslutat.";
    if (vy.utfall) return "Tack, vi har noterat att bristen är åtgärdad.";
    if (datum === vy.skickadDatum && vy.kravStatus === null) {
      return "Tack. Bristen åtgärdades samma dag som anmälan skickades, så det finns ingen period att kräva nedsättning för. Vi går igenom ärendet och hör av oss.";
    }
    if (vy.kravStatus !== null) return "Tack, vi har noterat att bristen är åtgärdad.";
    return "Tack! Vi tar fram kravet och mejlar dig när det är skickat.";
  }

  if (laddar) return <p aria-live="polite">Hämtar ditt ärende …</p>;
  if (!vy) {
    return (
      <div className="rounded-2xl border-2 border-glod bg-glod-ljus p-5" role="alert">
        <p className="font-semibold">{fel}</p>
      </div>
    );
  }

  const oppen = vy.status === "skickad" || vy.status === "besvarad";
  const kanSvara = vy.kanSvara;
  const bilagorFor = (m: Meddelande) => vy.bilagor.filter((b) => (m.typ === "anmalan" ? b.kalla === "kund" : b.meddelandeId === m.id));

  return (
    <div className="space-y-8">
      <section className="rounded-xl bg-gra p-5 sm:p-6" aria-labelledby="status-rubrik">
        <p className="text-sm font-medium text-primar">Status</p>
        <h2 id="status-rubrik" className="mt-1 text-2xl">
          {vy.betald && vy.status === "atgardad"
            ? "Bristen är åtgärdad"
            : arBetaldEjSkickad(vy)
              ? "Betald – anmälan skickas"
              : STATUS[vy.status]}
        </h2>
        <p className="mt-2 text-dampad">
          Anmälan till {vy.hyresvardNamn} ({vy.hyresvardEpost}){vy.skickad ? `, skickad ${tidText(vy.skickad)}` : ""}.
        </p>
      </section>

      {vy.testlage && (
        <div className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus p-4">
          <p>
            <strong>Testläge.</strong> Inga mejl skickas.
          </p>
          {kanSvara && (
            <button
              type="button"
              onClick={() => utfor("simulera", {}, "Hyresvärden har svarat (simulerat).")}
              disabled={arbetar !== ""}
              className={`${knappSekundar} mt-3`}
            >
              Simulera svar från hyresvärden
            </button>
          )}
        </div>
      )}

      {fel && (
        <p ref={felRef} tabIndex={-1} className="rounded-xl border-2 border-glod bg-glod-ljus p-3 font-semibold" role="alert">
          {fel}
        </p>
      )}
      {/* Finns alltid i sidan, tom till en början, så att skärmläsare läser upp meddelandet när det fylls i. */}
      <p ref={klartRef} tabIndex={-1} role="status" className={klart ? "rounded-xl bg-frost p-3 font-semibold" : undefined}>
        {klart}
      </p>

      <section aria-labelledby="hant-rubrik">
        <h2 id="hant-rubrik" className="text-2xl">
          Det här har hänt
        </h2>
        {vy.meddelanden.length === 0 && (
          <p className="mt-4 text-dampad">
            {vy.status === "vantar_granskning"
              ? "Inget har skickats till hyresvärden än. Vi går igenom anmälan och mejlar dig när den är skickad."
              : "Inget har skickats till hyresvärden."}
          </p>
        )}
        <ol className="mt-4 space-y-4">
          {vy.meddelanden.map((m) => (
            <li key={m.id} className="rounded-xl border border-linje bg-yta p-5">
              <p className="font-semibold">{RUBRIK[m.typ]}</p>
              <p className="text-sm text-dampad">{tidText(m.skapad)}</p>
              {m.typ === "hyresvardssvar" && m.aiSammanfattning && m.aiSammanfattning !== RESERV_TOLKNING.sammanfattning && (
                <div className="mt-3 rounded-lg bg-frost p-4">
                  <p className="text-sm font-medium text-primar">
                    Sammanfattat av AI – läs hela svaret nedan{m.aiKategori ? ` · ${KATEGORI_TEXT[m.aiKategori]}` : ""}
                  </p>
                  <p className="mt-1">{m.aiSammanfattning}</p>
                  {m.aiFraga && (
                    <p className="mt-2">
                      <strong>Hyresvärden frågar:</strong> {m.aiFraga}
                    </p>
                  )}
                </div>
              )}
              {m.typ === "okand_avsandare" && (
                <p className="mt-2 text-[0.95rem] text-dampad">
                  Från {m.fran}. Vi vet inte om det är hyresvärden, så vi har inte skickat det vidare till dig.
                </p>
              )}
              <details className="mt-3">
                <summary className="min-h-11 cursor-pointer py-2 font-medium text-primar underline">Visa hela mejlet</summary>
                <p className="mt-2 text-sm text-dampad break-words">Ämne: {m.amne}</p>
                <p className="mt-2 break-words whitespace-pre-wrap">{m.text}</p>
              </details>
              {bilagorFor(m).length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {bilagorFor(m).map((b) => (
                    <li key={b.id}>
                      <a
                        href={b.lank}
                        download={b.filnamn}
                        className="inline-flex min-h-11 items-center rounded-full border border-linje px-4 text-sm font-medium text-primar underline"
                      >
                        {b.filnamn}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </section>

      {kanSvara && (
        <section aria-labelledby="svara-rubrik" className="rounded-xl border border-linje bg-yta p-5 sm:p-6">
          <h2 id="svara-rubrik" className="text-2xl">
            Svara hyresvärden
          </h2>
          <p className="mt-2 text-dampad">Vi skickar ditt svar i ditt namn från ärendets adress. Du får en kopia.</p>
          <form onSubmit={svara} className="mt-4 space-y-3">
            <label htmlFor="svar" className="block font-semibold">
              Ditt svar
            </label>
            <textarea id="svar" rows={4} maxLength={4000} value={svarText} onChange={(e) => setSvarText(e.target.value)} className={inmatning} />
            <button type="submit" disabled={arbetar !== "" || svarText.trim().length < 2} className={`${knappPrimar} disabled:opacity-70`}>
              {arbetar === "svara" ? "Skickar …" : "Skicka svaret"}
            </button>
          </form>
        </section>
      )}

      {oppen && (
        <section aria-labelledby="atgardad-rubrik" className="rounded-xl bg-gra p-5 sm:p-6">
          <h2 id="atgardad-rubrik" className="text-2xl">
            Är bristen åtgärdad?
          </h2>
          <form onSubmit={atgardad} className="mt-4 grid gap-4">
            <div>
              <label htmlFor="datum" className="block font-semibold">
                Datum då bristen åtgärdades
              </label>
              <input
                id="datum"
                type="date"
                value={datum}
                min={vy.skickadDatum ?? undefined}
                max={idagIso()}
                onChange={(e) => setDatum(e.target.value)}
                className={`${inmatning} mt-2`}
              />
            </div>
            <div>
              <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
                {arbetar === "atgardad" ? "Sparar …" : "Bristen är åtgärdad"}
              </button>
            </div>
          </form>
        </section>
      )}

      {vy.status === "vantar_betalning" && vy.betalaLank && (
        <section aria-labelledby="betala-rubrik" className="rounded-xl border-2 border-primar bg-frost p-5 sm:p-6">
          <h2 id="betala-rubrik" className="text-2xl">
            Betala för att vi ska skicka anmälan
          </h2>
          <p className="mt-2">
            Pris: {kronor(vy.pris ?? 0)}. Ingen moms tillkommer. Länken gäller till och med {d(vy.betalaSenast)}. Ingenting
            skickas till hyresvärden förrän du har betalat.
          </p>
          <a href={vy.betalaLank} className={`${knappPrimar} mt-4`}>
            Till betalningen
          </a>
        </section>
      )}

      {vy.status === "obetald" && !vy.betald && (
        <section aria-labelledby="obetald-rubrik" className="rounded-xl border-2 border-glod bg-glod-ljus p-5 sm:p-6">
          <h2 id="obetald-rubrik" className="text-2xl">
            Ärendet är stängt
          </h2>
          <p className="mt-2">
            Vi fick ingen betalning, så ingenting skickades till hyresvärden. Du kan{" "}
            <Link href="/anmal" className="font-semibold text-primar underline">
              fylla i en ny anmälan
            </Link>{" "}
            eller själv skicka en skriftlig anmälan.{" "}
            <Link href="/artiklar/sa-anmaler-du-en-brist" className="font-semibold text-primar underline">
              Så gör du
            </Link>
            .
          </p>
        </section>
      )}

      {vy.status === "avbruten" && (
        <section aria-labelledby="avbruten-rubrik" className="rounded-xl bg-frost p-5 sm:p-6">
          <h2 id="avbruten-rubrik" className="text-2xl">
            Ärendet är avslutat
          </h2>
          <p className="mt-2">Pengarna betalas tillbaka. Vi skickar inget mer till hyresvärden i det här ärendet.</p>
        </section>
      )}

      {vy.betald && vy.status !== "avbruten" && (
        <section aria-labelledby="krav-rubrik" className="rounded-xl bg-gra p-5 sm:p-6">
          <h2 id="krav-rubrik" className="text-2xl">
            Krav på hyresnedsättning
          </h2>
          {vy.utfall === "ja" && (
            <p className="mt-2">
              Hyresvärden har gått med på att sänka hyran med {kronor(vy.utfallBelopp ?? 0)}. Kontrollera att nedsättningen syns på din
              hyresavi. Blev nedsättningen lägre än priset du betalade betalar vi tillbaka mellanskillnaden.
            </p>
          )}
          {vy.utfall === "nej" && (
            <p className="mt-2">Hyresvärden har inte gått med på kravet. Enligt garantin betalar vi tillbaka hela beloppet du betalade.</p>
          )}
          {vy.utfall === "utgatt" && (
            <p className="mt-2">
              Hyresvärden gick inte med på sänkt hyra inom 60 dagar efter kravet. Enligt garantin betalar vi tillbaka hela beloppet du betalade.
            </p>
          )}
          {!vy.utfall && vy.kravStatus === "skickat" && (
            <p className="mt-2">
              Vi skickade ett krav på {kronor(vy.kravBelopp ?? 0)} för tiden {d(vy.kravFran)} till och med {d(vy.kravTill)}
              {vy.kravSkickad ? `, den ${d(vy.kravSkickad)}` : ""}. Har hyresvärden inte gått med på sänkt hyra före {d(vy.garantiSlut)} får du tillbaka pengarna.
            </p>
          )}
          {!vy.utfall && vy.kravStatus === "vantar_granskning" && (
            <p className="mt-2">
              {vy.kravFran !== null && vy.kravFran === vy.kravTill
                ? "Bristen åtgärdades samma dag som anmälan skickades. Vi går igenom ärendet och hör av oss."
                : "Vi går igenom kravet och mejlar dig när det är skickat till hyresvärden."}
            </p>
          )}
          {!vy.utfall && vy.kravStatus === null && (
            <>
              <p className="mt-2">
                Vi tar fram ett krav i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan, och skickar det när vi
                har gått igenom det.
              </p>
              {vy.kanBegaraKrav && (
                <>
                  <p className="mt-2">Finns bristen kvar och vill du kräva nedsättning redan nu? Då gäller kravet tiden fram till i dag.</p>
                  {bekraftaKrav ? (
                    <div className="mt-3 space-y-3">
                      <p id="krav-konsekvens" className="font-semibold">
                        Kravet gäller tiden fram till i dag och kan bara göras en gång.
                      </p>
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <button
                          type="button"
                          id="krav-bekrafta"
                          onClick={() => utfor("krav", { handling: "krav" }, "Vi tar fram kravet och mejlar dig när det är skickat.")}
                          disabled={arbetar !== ""}
                          aria-describedby="krav-konsekvens"
                          className={`${knappSekundar} disabled:opacity-70`}
                        >
                          {arbetar === "krav" ? "Skickar …" : "Bekräfta: kräv nedsättning"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            atergaTillKrav.current = true;
                            setBekraftaKrav(false);
                          }}
                          disabled={arbetar !== ""}
                          className="min-h-11 font-medium text-primar underline disabled:opacity-70"
                        >
                          Avbryt
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      id="krav-trigger"
                      onClick={() => setBekraftaKrav(true)}
                      disabled={arbetar !== ""}
                      className={`${knappSekundar} mt-3 disabled:opacity-70`}
                    >
                      Kräv nedsättning för tiden hittills
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </section>
      )}

      {vy.status === "avvisad" && (
        <section aria-labelledby="avvisad-rubrik" className="rounded-xl border-2 border-glod bg-glod-ljus p-5 sm:p-6">
          <h2 id="avvisad-rubrik" className="text-2xl">
            Vi kunde inte skicka anmälan
          </h2>
          {vy.avvisadOrsak && <p className="mt-2 whitespace-pre-wrap">{vy.avvisadOrsak}</p>}
          <p className="mt-2">
            Du kan{" "}
            <Link href="/anmal" className="font-semibold text-primar underline">
              fylla i en ny anmälan
            </Link>{" "}
            eller själv skicka en skriftlig anmälan till hyresvärden.{" "}
            <Link href="/artiklar/sa-anmaler-du-en-brist" className="font-semibold text-primar underline">
              Så gör du
            </Link>
            .
          </p>
        </section>
      )}

      {vy.status === "atgardad" && !vy.betald && (
        <section aria-labelledby="avslutat-rubrik" className="rounded-xl bg-frost p-5 sm:p-6">
          <h2 id="avslutat-rubrik" className="text-2xl">
            Ärendet är avslutat
          </h2>
          {vy.atgardad && <p className="mt-2">Bristen åtgärdades {datumText(vy.atgardad)}.</p>}
          <p className="mt-2">
            {vy.uppskattning ?? (
              <>
                Räkna ut ungefär hur mycket hyran kan sänkas i{" "}
                <Link href="/kalkylator" className="font-semibold text-primar underline">
                  kalkylatorn
                </Link>
                .
              </>
            )}
          </p>
          <p className="mt-2">
            Hyran sänks inte av sig själv. Du behöver själv begära nedsättningen hos hyresvärden.{" "}
            <Link href="/artiklar/sa-anmaler-du-en-brist" className="font-semibold text-primar underline">
              Så gör du
            </Link>
            .
          </p>
        </section>
      )}
    </div>
  );
}
