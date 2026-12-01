"use client";

import { useEffect, useState, type FormEvent } from "react";
import { knappPrimar, knappSekundar } from "@/components/knappar";
import { BRISTTYPER } from "@/data/procentsatser";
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
type Arbete = "" | "godkann" | "avvisa" | "pris" | "krav" | "utfall" | "allt";

const inmatning = "block w-full rounded-xl border border-linje bg-yta px-4 py-3 text-lg text-black focus:border-primar";
const lankKnapp = "min-h-11 font-medium text-primar underline";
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
  return { ok: svar.ok, json: await svar.json().catch(() => ({})) };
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
      return "Stängt – kunden betalade inte";
    case "avbruten":
      return "Avbrutet – pengarna är återbetalade";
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
  const [visaAvvisa, setVisaAvvisa] = useState(false);
  const [orsak, setOrsak] = useState("");
  const [arbetar, setArbetar] = useState<Arbete>("");
  const [pris, setPris] = useState("");
  const [kravBelopp, setKravBelopp] = useState("");
  const [utfallBelopp, setUtfallBelopp] = useState("");
  const [bekrafta, setBekrafta] = useState<"" | "nej" | "allt">("");

  function visa(json: Vy) {
    setVy(json);
    setPris(String(json.prisforslag.pris));
    setKravBelopp(json.kravGranser ? String(json.kravGranser.max) : "");
  }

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
      if (ok) visa(json);
      else setFel(json.meddelande ?? "Ärendet hittades inte.");
      setLaddar(false);
    })();
    return () => {
      avbruten = true;
    };
  }, []);

  async function utfor(arbete: Arbete, body: Record<string, unknown>) {
    setArbetar(arbete);
    setFel("");
    try {
      const { ok, json } = await anrop(body);
      if (ok) {
        visa(json);
        setBekrafta("");
      } else setFel(json.meddelande ?? "Något gick fel. Försök igen.");
    } catch {
      setFel("Vi fick ingen kontakt med servern. Försök igen.");
    } finally {
      setArbetar("");
    }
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
        <p className="rounded-xl border-2 border-glod bg-glod-ljus p-3 font-semibold" role="alert">
          {fel}
        </p>
      )}

      {vantar && !vy.betalningPa && vy.uppdragMedKrav && (
        <div className="space-y-3 rounded-xl border-2 border-glod bg-glod-ljus p-5">
          <p>
            Kunden har godkänt ett uppdrag med betalning, men betalning är inte påslagen just nu. Ärendet kan inte
            skickas gratis. Avvisa det, eller vänta tills betalning är på igen.
          </p>
          <button type="button" onClick={() => setVisaAvvisa((v) => !v)} disabled={arbetar !== ""} className={knappSekundar}>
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
          <button type="button" onClick={() => setVisaAvvisa((v) => !v)} disabled={arbetar !== ""} className={knappSekundar}>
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
          <p className="text-dampad">
            {vy.prisforslag.manad
              ? `Uppskattad nedsättning ${kronorSpann(vy.prisforslag.manad)} per månad. Förslaget är 50 % av mitten, avrundat nedåt.`
              : "Inget förslag – sätt priset själv."}
          </p>
          <label htmlFor="pris" className="block font-semibold">
            Pris i kronor, 195–5 000
          </label>
          <input id="pris" inputMode="numeric" value={pris} onChange={(e) => setPris(e.target.value)} className={inmatning} />
          <div className="flex flex-col gap-3 sm:flex-row">
            <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
              {arbetar === "pris" ? "Skickar …" : "Skicka betalningslänk"}
            </button>
            <button type="button" onClick={() => setVisaAvvisa((v) => !v)} disabled={arbetar !== ""} className={knappSekundar}>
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
          <button type="submit" disabled={arbetar !== "" || orsak.trim().length < 5} className={`${knappSekundar} disabled:opacity-70`}>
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
              <p className="text-dampad">
                {vy.kravSpannFinns
                  ? `Spann från kalkylatorn: ${kronorSpann(vy.kravGranser)}.`
                  : `Spann saknas – skriv beloppet själv, högst ${kronor(vy.kravGranser.max)}.`}
              </p>
              <label htmlFor="kravbelopp" className="block font-semibold">
                Belopp i kravet (kr)
              </label>
              <input id="kravbelopp" inputMode="numeric" value={kravBelopp} onChange={(e) => setKravBelopp(e.target.value)} className={inmatning} />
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
              : `Inget besked inom garantitiden. Hela beloppet betalades tillbaka ${d(vy.utfallDatum)}.`}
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
          <form onSubmit={skicka("utfall", { handling: "utfall", utfall: "ja", belopp: utfallBelopp })} className="space-y-3">
            <label htmlFor="utfallbelopp" className="block font-semibold">
              Beviljad nedsättning (kr)
            </label>
            <input id="utfallbelopp" inputMode="numeric" value={utfallBelopp} onChange={(e) => setUtfallBelopp(e.target.value)} className={inmatning} />
            <button type="submit" disabled={arbetar !== ""} className={`${knappPrimar} disabled:opacity-70`}>
              {arbetar === "utfall" ? "Sparar …" : "Hyresvärden sa ja"}
            </button>
          </form>
          {bekrafta === "nej" ? (
            <div className="space-y-2">
              <p className="font-semibold">{kronor(kvar)} betalas tillbaka till kunden.</p>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={() => utfor("utfall", { handling: "utfall", utfall: "nej" })}
                  disabled={arbetar !== ""}
                  className={knappSekundar}
                >
                  Bekräfta: hyresvärden sa nej
                </button>
                <button type="button" onClick={() => setBekrafta("")} className={lankKnapp}>
                  Avbryt
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setBekrafta("nej")} disabled={arbetar !== ""} className={knappSekundar}>
              Hyresvärden sa nej
            </button>
          )}
        </section>
      )}

      {betaltOppet && (
        <section aria-labelledby="allt-rubrik" className="space-y-3 rounded-xl border border-linje bg-yta p-5 sm:p-6">
          <h2 id="allt-rubrik" className="text-xl">
            Ånger eller misstag
          </h2>
          <p className="text-dampad">Betalar tillbaka det som är kvar ({kronor(kvar)}) och avslutar ärendet. Inget mer skickas.</p>
          {bekrafta === "allt" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button type="button" onClick={() => utfor("allt", { handling: "allt_tillbaka" })} disabled={arbetar !== ""} className={knappSekundar}>
                {arbetar === "allt" ? "Betalar tillbaka …" : `Bekräfta: betala tillbaka ${kronor(kvar)}`}
              </button>
              <button type="button" onClick={() => setBekrafta("")} className={lankKnapp}>
                Avbryt
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setBekrafta("allt")} disabled={arbetar !== ""} className={knappSekundar}>
              Betala tillbaka allt
            </button>
          )}
        </section>
      )}
    </div>
  );
}
