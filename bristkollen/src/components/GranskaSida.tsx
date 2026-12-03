"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { knappPrimar, knappSekundar } from "@/components/knappar";
import { BRISTTYPER } from "@/data/procentsatser";
import { valideraBelopp } from "@/lib/arende/validering";
import { datumText, kronor, kronorSpann, tidText } from "@/lib/format";

type Status =
  | "vantar_bekraftelse"
  | "vantar_granskning"
  | "avvisad"
  | "vantar_betalning"
  | "obetald"
  | "skickad"
  | "besvarad"
  | "atgardad"
  | "avbruten";
type Spann = { min: number; max: number };
type Betalningsrad = {
  id: string;
  typ: "betalning" | "aterbetalning";
  belopp: number;
  orsak: string | null;
  status: "klar" | "vantar" | "misslyckad" | "stoppad";
  skapad: string;
};
type Vy = {
  status: Status;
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
  betalningPa: boolean;
  /** Kunden godkände uppdraget med betalning. Kan aldrig skickas gratis. */
  uppdragMedKrav: boolean;
  manadshyra: number | null;
  prisforslag: { pris: number; manad: Spann | null };
  pris: number | null;
  betalaSenast: string | null;
  betald: string | null;
  betalaLank?: string;
  atgardad: string | null;
  kravStatus: "vantar_granskning" | "skickat" | null;
  kravFran: string | null;
  kravTill: string | null;
  kravSpannFinns: boolean;
  kravGranser: Spann | null;
  kravBelopp: number | null;
  kravSkickad: string | null;
  garantiSlut: string | null;
  utfall: "ja" | "nej" | "utgatt" | null;
  utfallBelopp: number | null;
  utfallDatum: string | null;
  betalningar: Betalningsrad[];
};
type Arbete = "" | "godkann" | "avvisa" | "pris" | "krav" | "utfall_ja" | "utfall_nej" | "allt";
type Bekrafta = "" | "ja" | "nej" | "allt";

const inmatning = "block w-full rounded-xl border border-linje bg-yta px-4 py-3 text-lg text-black focus:border-primar";
const lankKnapp = "min-h-11 font-medium text-primar underline disabled:opacity-70";
const sekundar = `${knappSekundar} disabled:opacity-70`;
const ORSAK: Record<string, string> = {
  nej: "hyresvärden sa nej",
  utgatt: "garantin gick ut",
  mellanskillnad: "mellanskillnad",
  manuell: "återbetalt av dig",
  dubbel: "dubbel betalning",
};
const RADSTATUS: Record<Betalningsrad["status"], string> = {
  klar: "klar",
  vantar: "pågår",
  misslyckad: "misslyckades – nytt försök i natt",
  stoppad: "stoppad – kontrollera i Stripe",
};
const d = (datum: string | null) => (datum ? datumText(datum) : "");
const lasToken = () => window.location.hash.slice(1);

async function anrop(body: Record<string, unknown>) {
  const svar = await fetch("/api/arende/granska", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: lasToken(), ...body }),
  });
  return { ok: svar.ok, status: svar.status, json: await svar.json().catch(() => ({})) };
}

function statusRubrik(vy: Vy): string {
  switch (vy.status) {
    case "vantar_bekraftelse":
      return "Väntar på kundens bekräftelse";
    case "vantar_granskning":
      return "Väntar på din granskning";
    case "avvisad":
      return "Avvisat – kunden har fått din förklaring";
    case "vantar_betalning":
      return vy.betald ? "Betalt – anmälan skickas" : `Väntar på betalning till och med ${d(vy.betalaSenast)}`;
    case "obetald":
      return vy.betald ? "Betalt – anmälan skickas" : "Stängt – kunden betalade inte";
    case "avbruten":
      return "Avbrutet – pengarna betalas tillbaka";
    default:
      return `Skickat till hyresvärden${vy.skickad ? ` ${tidText(vy.skickad)}` : ""}`;
  }
}

/** Det som är kvar att betala tillbaka (samma uträkning som på servern). Bara för visning. */
function kvarAttAterbetala(rader: Betalningsrad[]): number {
  const betalt = rader.filter((r) => r.typ === "betalning" && r.orsak === null && r.status === "klar").reduce((s, r) => s + r.belopp, 0);
  const tillbaka = rader.filter((r) => r.typ === "aterbetalning" && r.orsak !== "dubbel").reduce((s, r) => s + r.belopp, 0);
  return Math.max(0, betalt - tillbaka);
}

/** Ägarens sida: granska ärendet, sätt pris eller skicka, skicka kravet, markera beskedet och betala tillbaka. */
export function GranskaSida() {
  const [vy, setVy] = useState<Vy | null>(null);
  const [laddar, setLaddar] = useState(true);
  const [fel, setFel] = useState("");
  // Räknas upp vid varje fel så att fokus flyttas till felet även när texten är densamma som förra gången.
  const [felNr, setFelNr] = useState(0);
  const [sparat, setSparat] = useState("");
  const [sparatNr, setSparatNr] = useState(0);
  const [visaAvvisa, setVisaAvvisa] = useState(false);
  const [orsak, setOrsak] = useState("");
  const [arbetar, setArbetar] = useState<Arbete>("");
  const [pris, setPris] = useState("");
  const [kravBelopp, setKravBelopp] = useState("");
  const [utfallBelopp, setUtfallBelopp] = useState("");
  const [bekrafta, setBekrafta] = useState<Bekrafta>("");
  const felRef = useRef<HTMLParagraphElement>(null);
  const sparatRef = useRef<HTMLParagraphElement>(null);
  // Knapparna som får fokus har id "<steg>-trigger" (öppnar ett bekräftelsesteg) och "<steg>-bekrafta" (bekräftar det).
  const atergaTill = useRef<string | null>(null);

  function visa(json: Vy) {
    setVy(json);
    setPris(String(json.prisforslag.pris));
    setKravBelopp(json.kravGranser ? String(json.kravGranser.max) : "");
  }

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
        if (ok) visa(json);
        else setFel(json.meddelande ?? "Ärendet hittades inte.");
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

  // Ett bekräftelsesteg som öppnas flyttar fokus till sin bekräftaknapp. Avbryt lämnar fokus på knappen som öppnade steget.
  useEffect(() => {
    if (bekrafta) document.getElementById(`${bekrafta}-bekrafta`)?.focus();
    else if (atergaTill.current) {
      document.getElementById(atergaTill.current)?.focus();
      atergaTill.current = null;
    }
  }, [bekrafta]);

  // Efter en lyckad åtgärd kan knappen som hade fokus ha försvunnit. Då flyttas fokus till statusmeddelandet.
  useEffect(() => {
    if (sparatNr > 0 && (!document.activeElement || document.activeElement === document.body)) sparatRef.current?.focus();
  }, [sparatNr]);

  /** Hämtar ärendet igen när servern säger att det har ändrats (409/410). Meddelandet som visas står kvar. */
  async function laddaOm() {
    try {
      const ny = await anrop({});
      if (ny.ok) {
        visa(ny.json);
        setBekrafta("");
      }
    } catch {
      // Behåll det som redan visas.
    }
  }

  async function utfor(arbete: Arbete, body: Record<string, unknown>) {
    setArbetar(arbete);
    setFel("");
    setSparat("");
    try {
      const { ok, status, json } = await anrop(body);
      if (ok) {
        visa(json);
        setBekrafta("");
        setSparat("Sparat.");
        setSparatNr((n) => n + 1);
      } else {
        visaFel(json.meddelande ?? "Något gick fel. Försök igen.");
        if (status === 409 || status === 410) await laddaOm();
      }
    } catch {
      visaFel("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      setArbetar("");
    }
  }

  function avbryt() {
    atergaTill.current = `${bekrafta}-trigger`;
    setBekrafta("");
  }

  /** Första tryckningen på "Hyresvärden sa ja": kontrollera beloppet som servern gör och visa vad det innebär. */
  function oppnaJa(e: FormEvent) {
    e.preventDefault();
    const v = valideraBelopp(utfallBelopp, 1, 1_000_000, "Beloppet");
    if (!v.ok) {
      visaFel(v.fel);
      return;
    }
    setFel("");
    setBekrafta("ja");
  }

  const skicka = (arbete: Arbete, body: Record<string, unknown>) => (e: FormEvent) => {
    e.preventDefault();
    void utfor(arbete, body);
  };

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
  const skickat = vy.status === "skickad" || vy.status === "besvarad" || vy.status === "atgardad";
  const betaltOppet = vy.betald !== null && vy.status !== "avbruten";
  const kvar = kvarAttAterbetala(vy.betalningar);
  const forKortPeriod = vy.kravGranser !== null && vy.kravGranser.max < vy.kravGranser.min;
  // Vad "Hyresvärden sa ja" innebär för kunden: mellanskillnaden mot priset betalas tillbaka.
  const jaBelopp = bekrafta === "ja" ? valideraBelopp(utfallBelopp, 1, 1_000_000, "Beloppet") : null;
  const jaText = !jaBelopp?.ok
    ? ""
    : jaBelopp.belopp < (vy.pris ?? 0)
      ? `Kunden får tillbaka ${kronor((vy.pris ?? 0) - jaBelopp.belopp)} (mellanskillnaden).`
      : "Ingen återbetalning – garantin upphör.";

  return (
    <div className="space-y-6">
      {vy.testlage && (
        <p className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus px-4 py-3 text-[0.95rem]">
          <strong>Testläge.</strong> Inga mejl skickas och inga riktiga betalningar görs när du trycker på knapparna.
        </p>
      )}

      <section className="rounded-xl bg-gra p-5 sm:p-6" aria-labelledby="status-rubrik" role="status">
        <p className="text-sm font-medium text-primar">Status</p>
        <h2 id="status-rubrik" className="mt-1 text-2xl">
          {statusRubrik(vy)}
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
        {vy.manadshyra !== null && (
          <>
            <dt className="text-dampad">Månadshyra</dt>
            <dd className="font-semibold">{kronor(vy.manadshyra)}</dd>
          </>
        )}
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
        <p ref={felRef} tabIndex={-1} className="rounded-xl border-2 border-glod bg-glod-ljus p-3 font-semibold" role="alert">
          {fel}
        </p>
      )}

      {/* Finns alltid i sidan, tom till en början, så att skärmläsare läser upp meddelandet när det fylls i. */}
      <p ref={sparatRef} tabIndex={-1} role="status" className={sparat ? "rounded-xl bg-frost p-3 font-semibold" : undefined}>
        {sparat}
      </p>

      {vantar && !vy.betalningPa && vy.uppdragMedKrav && (
        <div className="space-y-3 rounded-xl border-2 border-glod bg-glod-ljus p-5">
          <p>
            Kunden har godkänt ett uppdrag med betalning, men betalning är inte påslagen just nu. Ärendet kan inte
            skickas gratis. Avvisa det, eller vänta tills betalning är på igen.
          </p>
          <button
            type="button"
            onClick={() => setVisaAvvisa((v) => !v)}
            disabled={arbetar !== ""}
            aria-expanded={visaAvvisa}
            className={sekundar}
          >
            Avvisa
          </button>
        </div>
      )}

      {vantar && !vy.betalningPa && !vy.uppdragMedKrav && (
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => utfor("godkann", { handling: "godkann" })}
            disabled={arbetar !== ""}
            className={`${knappPrimar} disabled:opacity-70`}
          >
            {arbetar === "godkann" ? "Skickar …" : "Skicka till hyresvärden"}
          </button>
          <button
            type="button"
            onClick={() => setVisaAvvisa((v) => !v)}
            disabled={arbetar !== ""}
            aria-expanded={visaAvvisa}
            className={sekundar}
          >
            Avvisa
          </button>
        </div>
      )}

      {vantar && vy.betalningPa && (
        <form
          onSubmit={skicka("pris", { handling: "pris", pris })}
          className="space-y-3 rounded-xl border border-linje bg-yta p-5 sm:p-6"
          aria-labelledby="pris-rubrik"
        >
          <h2 id="pris-rubrik" className="text-xl">
            Pris
          </h2>
          <p id="pris-hjalp" className="text-dampad">
            {vy.prisforslag.manad
              ? `Uppskattad nedsättning ${kronorSpann(vy.prisforslag.manad)} per månad. Förslaget är 50 % av mitten, avrundat nedåt.`
              : "Inget förslag – sätt priset själv."}
          </p>
          <label htmlFor="pris" className="block font-semibold">
            Pris i kronor, 195–5 000
          </label>
          <input
            id="pris"
            inputMode="numeric"
            value={pris}
            onChange={(e) => setPris(e.target.value)}
            aria-describedby="pris-hjalp"
            className={inmatning}
          />
          <div className="flex flex-col gap-3 sm:flex-row">
            <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
              {arbetar === "pris" ? "Skickar …" : "Skicka betalningslänk"}
            </button>
            <button
              type="button"
              onClick={() => setVisaAvvisa((v) => !v)}
              disabled={arbetar !== ""}
              aria-expanded={visaAvvisa}
              className={sekundar}
            >
              Avvisa
            </button>
          </div>
        </form>
      )}

      {vantar && visaAvvisa && (
        <form onSubmit={skicka("avvisa", { handling: "avvisa", orsak })} className="space-y-3 rounded-xl bg-gra p-5">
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
            className={inmatning}
          />
          <button type="submit" disabled={arbetar !== "" || orsak.trim().length < 5} className={sekundar}>
            {arbetar === "avvisa" ? "Skickar …" : "Avvisa och meddela kunden"}
          </button>
        </form>
      )}

      {vy.testlage && vy.betalaLank && (
        <p className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus p-4">
          <strong>Testläge:</strong> inget mejl skickades till kunden.{" "}
          <a href={vy.betalaLank} className="font-semibold text-primar underline">
            Öppna betalningssidan
          </a>
        </p>
      )}

      {vy.betalningar.length > 0 && (
        <section aria-labelledby="betalningar-rubrik">
          <h2 id="betalningar-rubrik" className="text-xl">
            Betalningar
          </h2>
          <ul className="mt-3 space-y-2">
            {vy.betalningar.map((b) => (
              <li key={b.id} className="rounded-lg border border-linje bg-yta px-4 py-3">
                {b.typ === "betalning" ? (b.orsak === "dubbel" ? "Dubbel betalning" : "Betalt") : "Återbetalt"} {kronor(b.belopp)}
                {b.typ === "aterbetalning" && b.orsak ? ` – ${ORSAK[b.orsak] ?? b.orsak}` : ""} · {RADSTATUS[b.status]} · {tidText(b.skapad)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {betaltOppet && vy.kravStatus === "vantar_granskning" && !vy.utfall && (
        <section aria-labelledby="krav-rubrik" className="space-y-3 rounded-xl border border-linje bg-yta p-5 sm:p-6">
          <h2 id="krav-rubrik" className="text-xl">
            Krav att granska
          </h2>
          <p>
            Period: {d(vy.kravFran)} till och med {d(vy.kravTill)}.
          </p>
          {forKortPeriod || !vy.kravGranser ? (
            <p className="text-dampad">
              Perioden är för kort för ett krav – bristen åtgärdades samma dag som anmälan skickades. Du avgör: tryck
              Betala tillbaka allt längre ner om kunden ska få pengarna tillbaka, eller markera hyresvärdens besked om
              hyresvärden ändå har gått med på sänkt hyra.
            </p>
          ) : (
            <form onSubmit={skicka("krav", { handling: "krav", belopp: kravBelopp })} className="space-y-3">
              <p id="krav-hjalp" className="text-dampad">
                {vy.kravSpannFinns
                  ? `Spann från kalkylatorn: ${kronorSpann(vy.kravGranser)}.`
                  : `Spann saknas – skriv beloppet själv, högst ${kronor(vy.kravGranser.max)}.`}
              </p>
              <label htmlFor="kravbelopp" className="block font-semibold">
                Belopp i kravet (kr)
              </label>
              <input
                id="kravbelopp"
                inputMode="numeric"
                value={kravBelopp}
                onChange={(e) => setKravBelopp(e.target.value)}
                aria-describedby="krav-hjalp"
                className={inmatning}
              />
              <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
                {arbetar === "krav" ? "Skickar …" : "Skicka krav"}
              </button>
            </form>
          )}
        </section>
      )}

      {vy.kravStatus === "skickat" && (
        <p className="rounded-xl bg-frost p-4">
          Krav på {kronor(vy.kravBelopp ?? 0)} skickat {d(vy.kravSkickad)}. Garantin går ut {d(vy.garantiSlut)}.
        </p>
      )}

      {vy.utfall && (
        <p className="rounded-xl bg-frost p-4 font-semibold" role="status">
          {vy.utfall === "ja"
            ? `Besked: ja, ${kronor(vy.utfallBelopp ?? 0)} (${d(vy.utfallDatum)}).`
            : vy.utfall === "nej"
              ? `Besked: nej (${d(vy.utfallDatum)}). Hela beloppet betalas tillbaka.`
              : "Inget besked inom garantitiden – hela beloppet betalas tillbaka."}
        </p>
      )}

      {betaltOppet && !vy.utfall && skickat && (
        <section aria-labelledby="utfall-rubrik" className="space-y-4 rounded-xl bg-gra p-5 sm:p-6">
          <h2 id="utfall-rubrik" className="text-xl">
            Hyresvärdens besked
          </h2>
          <p className="text-dampad">
            Betalt: {kronor(vy.pris ?? 0)}.{vy.garantiSlut ? ` Utan besked betalas allt tillbaka ${d(vy.garantiSlut)}.` : ""}
          </p>
          <form onSubmit={oppnaJa} className="space-y-3">
            <label htmlFor="utfallbelopp" className="block font-semibold">
              Beviljad nedsättning totalt (kr)
            </label>
            <p id="utfall-hjalp" className="text-[0.95rem] text-dampad">
              Hela beloppet hyresvärden går med på, inte per månad.
            </p>
            <input
              id="utfallbelopp"
              inputMode="numeric"
              value={utfallBelopp}
              onChange={(e) => {
                setUtfallBelopp(e.target.value);
                // Ändras beloppet måste ägaren öppna bekräftelsen på nytt, så att texten alltid gäller beloppet i rutan.
                if (bekrafta === "ja") setBekrafta("");
              }}
              aria-describedby="utfall-hjalp"
              className={inmatning}
            />
            {/* Finns alltid i sidan, tom tills bekräftelsen öppnas, så att texten läses upp. */}
            <p id="ja-konsekvens" aria-live="polite" className="font-semibold">
              {jaText}
            </p>
            {bekrafta === "ja" ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  id="ja-bekrafta"
                  onClick={() => utfor("utfall_ja", { handling: "utfall", utfall: "ja", belopp: utfallBelopp })}
                  disabled={arbetar !== ""}
                  aria-describedby="ja-konsekvens"
                  className={`${knappPrimar} disabled:opacity-70`}
                >
                  {arbetar === "utfall_ja" ? "Sparar …" : "Bekräfta: hyresvärden sa ja"}
                </button>
                <button type="button" onClick={avbryt} disabled={arbetar !== ""} className={lankKnapp}>
                  Avbryt
                </button>
              </div>
            ) : (
              <button type="submit" id="ja-trigger" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
                Hyresvärden sa ja
              </button>
            )}
          </form>
          {bekrafta === "nej" ? (
            <div className="space-y-2">
              <p id="nej-konsekvens" className="font-semibold">
                {kronor(kvar)} betalas tillbaka till kunden.
              </p>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  id="nej-bekrafta"
                  onClick={() => utfor("utfall_nej", { handling: "utfall", utfall: "nej" })}
                  disabled={arbetar !== ""}
                  aria-describedby="nej-konsekvens"
                  className={sekundar}
                >
                  {arbetar === "utfall_nej" ? "Sparar …" : "Bekräfta: hyresvärden sa nej"}
                </button>
                <button type="button" onClick={avbryt} disabled={arbetar !== ""} className={lankKnapp}>
                  Avbryt
                </button>
              </div>
            </div>
          ) : (
            <button type="button" id="nej-trigger" onClick={() => setBekrafta("nej")} disabled={arbetar !== ""} className={sekundar}>
              Hyresvärden sa nej
            </button>
          )}
        </section>
      )}

      {betaltOppet && kvar > 0 && (
        <section aria-labelledby="allt-rubrik" className="space-y-3 rounded-xl border border-linje bg-yta p-5 sm:p-6">
          <h2 id="allt-rubrik" className="text-xl">
            Ånger eller misstag
          </h2>
          <p className="text-dampad">Betalar tillbaka det som är kvar ({kronor(kvar)}) och avslutar ärendet. Inget mer skickas.</p>
          {bekrafta === "allt" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button
                type="button"
                id="allt-bekrafta"
                onClick={() => utfor("allt", { handling: "allt_tillbaka" })}
                disabled={arbetar !== ""}
                className={sekundar}
              >
                {arbetar === "allt" ? "Betalar tillbaka …" : `Bekräfta: betala tillbaka ${kronor(kvar)}`}
              </button>
              <button type="button" onClick={avbryt} disabled={arbetar !== ""} className={lankKnapp}>
                Avbryt
              </button>
            </div>
          ) : (
            <button type="button" id="allt-trigger" onClick={() => setBekrafta("allt")} disabled={arbetar !== ""} className={sekundar}>
              Betala tillbaka allt
            </button>
          )}
        </section>
      )}
    </div>
  );
}
