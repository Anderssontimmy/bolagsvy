"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { knappPrimar, Pil } from "@/components/knappar";
import { sparaHandelse } from "@/lib/analys";
import { tidText } from "@/lib/format";

type Anmalan = {
  status: "vantar_bekraftelse" | "vantar_granskning" | "avvisad" | "skickad" | "besvarad" | "atgardad";
  utgangen: boolean;
  hyresvardNamn: string;
  hyresvardEpost: string;
  kundEpost: string;
  amne: string;
  brevtext: string;
  bilagor: string[];
  skickad: string | null;
  sidaLank: string | null;
  /** Bara i testläge: länken som annars mejlas till ägaren. */
  granskaLank?: string;
  testlage: boolean;
  /** Betalning är på: ingenting går till hyresvärden förrän kunden har betalat. */
  betalning: boolean;
};

/** skickad: gick direkt till hyresvärden. granskas: väntar på att ägaren går igenom den. */
type Resultat = "skickad" | "granskas" | "avvisad";

type Tillstand =
  | { typ: "laddar" }
  | { typ: "fel"; meddelande: string }
  | { typ: "visa"; a: Anmalan; skickar: boolean; fel: string }
  | { typ: "klar"; a: Anmalan; resultat: Resultat; skickad: string | null; sidaLank: string | null; granskaLank: string | null };

async function anrop(token: string, skicka: boolean) {
  const svar = await fetch("/api/arende/bekrafta", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, skicka }),
  });
  return { ok: svar.ok, json: await svar.json().catch(() => ({})) };
}

/** Token ligger efter # i länken. Den skickas aldrig till servern i adressen och hamnar inte i loggar. */
const lasToken = () => window.location.hash.slice(1);

export function Bekraftelse() {
  const [t, setT] = useState<Tillstand>({ typ: "laddar" });
  const rubrikRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let avbruten = false;
    (async () => {
      const token = lasToken();
      const { ok, json } = token
        ? await anrop(token, false)
        : { ok: false, json: { meddelande: "Länken saknar en kod. Öppna länken från mejlet igen." } };
      if (avbruten) return;
      if (!ok) setT({ typ: "fel", meddelande: json.meddelande ?? "Något gick fel. Försök igen." });
      else if (json.status !== "vantar_bekraftelse") {
        const resultat: Resultat =
          json.status === "vantar_granskning" ? "granskas" : json.status === "avvisad" ? "avvisad" : "skickad";
        setT({ typ: "klar", a: json, resultat, skickad: json.skickad, sidaLank: json.sidaLank, granskaLank: json.granskaLank ?? null });
      }
      else setT({ typ: "visa", a: json, skickar: false, fel: "" });
    })();
    return () => {
      avbruten = true;
    };
  }, []);

  useEffect(() => {
    if (t.typ === "klar") rubrikRef.current?.focus();
  }, [t.typ]);

  async function skicka() {
    if (t.typ !== "visa") return;
    setT({ ...t, skickar: true, fel: "" });
    try {
      const { ok, json } = await anrop(lasToken(), true);
      if (ok) {
        setT({
          typ: "klar",
          a: t.a,
          resultat: json.granskas ? "granskas" : "skickad",
          skickad: json.skickad ?? null,
          sidaLank: json.sidaLank ?? null,
          granskaLank: json.granskaLank ?? null,
        });
        sparaHandelse("anmalan_skickad");
      } else {
        setT({ ...t, skickar: false, fel: json.meddelande ?? "Anmälan kunde inte skickas. Försök igen." });
      }
    } catch {
      setT({ ...t, skickar: false, fel: "Vi fick ingen kontakt med servern. Försök igen." });
    }
  }

  if (t.typ === "laddar") return <p aria-live="polite">Hämtar din anmälan …</p>;

  if (t.typ === "fel") {
    return (
      <div className="rounded-2xl border-2 border-glod bg-glod-ljus p-5" role="alert">
        <p className="font-semibold">{t.meddelande}</p>
        <Link href="/anmal" className="mt-3 inline-block font-semibold text-primar underline">
          Fyll i en ny anmälan
        </Link>
      </div>
    );
  }

  if (t.typ === "klar" && t.resultat !== "skickad") {
    return (
      <section className="rounded-2xl bg-frost p-5 sm:p-7" role="status">
        <h2 ref={rubrikRef} tabIndex={-1} className="text-2xl font-semibold outline-none sm:text-3xl">
          {t.resultat === "granskas" ? "Tack! Vi går igenom din anmälan" : "Anmälan skickades inte"}
        </h2>
        {t.resultat === "granskas" ? (
          <>
            <p className="mt-3 text-lg">
              {t.a.betalning
                ? `Vi går igenom ärendet och mejlar dig ett pris. Ingenting skickas till ${t.a.hyresvardNamn} (${t.a.hyresvardEpost}) förrän du har betalat.`
                : `Vi skickar den till ${t.a.hyresvardNamn} (${t.a.hyresvardEpost}) så snart vi har kontrollerat den. Du får ett mejl när den är skickad.`}
            </p>
            <p className="mt-3">
              Hyran kan sänkas från den dag hyresvärden får anmälan, så vi försöker vara snabba. Betala hyran som
              vanligt. Håll aldrig inne hyran.
            </p>
          </>
        ) : (
          <p className="mt-3 text-lg">Vi har gått igenom anmälan och kunde inte skicka den. På ärendesidan ser du varför.</p>
        )}
        {t.a.testlage && t.granskaLank && (
          <p className="mt-4 rounded-xl border-2 border-dashed border-glod bg-glod-ljus p-4">
            <strong>Testläge:</strong> inget mejl skickades till granskaren.{" "}
            <a href={t.granskaLank} className="font-semibold text-primar underline">
              Öppna granskningssidan
            </a>
          </p>
        )}
        {t.sidaLank && (
          <a href={t.sidaLank} className={`${knappPrimar} mt-5 w-full sm:w-auto`}>
            Följ ditt ärende
            <Pil />
          </a>
        )}
      </section>
    );
  }

  if (t.typ === "klar") {
    return (
      <section className="rounded-2xl bg-frost p-5 sm:p-7" role="status">
        <h2 ref={rubrikRef} tabIndex={-1} className="text-2xl font-semibold outline-none sm:text-3xl">
          Anmälan är skickad
        </h2>
        <p className="mt-3 text-lg">
          {t.skickad ? `Skickad ${tidText(t.skickad)} till ` : "Skickad till "}
          {t.a.hyresvardNamn} ({t.a.hyresvardEpost}).
        </p>
        {t.a.testlage ? (
          <p className="mt-4 rounded-xl border-2 border-dashed border-glod bg-glod-ljus p-4">
            <strong>Testläge:</strong> inget mejl skickades. I skarpt läge hade anmälan gått till {t.a.hyresvardEpost}{" "}
            med kopia till {t.a.kundEpost}.
          </p>
        ) : (
          <p className="mt-3">
            Du har fått en kopia på {t.a.kundEpost}. <strong>Spara den – den är ditt bevis</strong> på vilken dag
            hyresvärden fick veta om bristen. Svar från hyresvärden kommer till oss, och vi mejlar dig när något
            händer.
          </p>
        )}
        <h3 className="mt-6 text-xl font-semibold">Nästa steg</h3>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>Fortsätt att dokumentera: foton, temperatur och datum.</li>
          <li>Betala hyran som vanligt. Håll aldrig inne hyran.</li>
          <li>Svarar hyresvärden inte inom 7 dagar skickar vi en påminnelse.</li>
        </ul>
        {t.sidaLank && (
          <a href={t.sidaLank} className={`${knappPrimar} mt-5 w-full sm:w-auto`}>
            Följ ditt ärende
            <Pil />
          </a>
        )}
      </section>
    );
  }

  const { a } = t;
  if (a.utgangen) {
    return (
      <div className="rounded-2xl border-2 border-glod bg-glod-ljus p-5" role="alert">
        <p className="font-semibold">Länken har gått ut. Fyll i formuläret igen så får du en ny länk.</p>
        <Link href="/anmal" className="mt-3 inline-block font-semibold text-primar underline">
          Fyll i en ny anmälan
        </Link>
      </div>
    );
  }

  return (
    <section className="space-y-5">
      {a.testlage && (
        <p className="rounded-xl border-2 border-dashed border-glod bg-glod-ljus px-4 py-3 text-[0.95rem]">
          <strong>Testläge.</strong> Inget mejl skickas när du trycker på knappen.
        </p>
      )}
      <p>
        {a.betalning
          ? "Läs igenom anmälan en sista gång. När du trycker på knappen går vi igenom ärendet och mejlar dig ett pris. Ingenting skickas till hyresvärden förrän du har betalat."
          : "Läs igenom anmälan en sista gång. När du trycker på knappen skickas den till hyresvärden."}
      </p>
      <div className="overflow-hidden rounded-2xl border border-linje bg-yta">
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 border-b border-linje bg-frost px-5 py-4 text-[0.95rem] sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="text-dampad">Till</dt>
          <dd className="font-semibold break-words">
            {a.hyresvardNamn} &lt;{a.hyresvardEpost}&gt;
          </dd>
          <dt className="text-dampad">Kopia</dt>
          <dd className="font-semibold break-words">{a.kundEpost} (du)</dd>
          <dt className="text-dampad">Ämne</dt>
          <dd className="font-semibold">{a.amne}</dd>
          {a.bilagor.length > 0 && (
            <>
              <dt className="text-dampad">Bilagor</dt>
              <dd className="font-semibold break-words">{a.bilagor.join(", ")}</dd>
            </>
          )}
        </dl>
        <p className="px-5 py-5 leading-relaxed break-words whitespace-pre-wrap">{a.brevtext}</p>
      </div>
      {t.fel && (
        <p className="rounded-xl border-2 border-glod bg-glod-ljus p-3 font-semibold" role="alert">
          {t.fel}
        </p>
      )}
      <button type="button" onClick={skicka} disabled={t.skickar} className={`${knappPrimar} w-full disabled:opacity-70 sm:w-auto`}>
        {a.betalning
          ? t.skickar
            ? "Bekräftar …"
            : "Bekräfta anmälan"
          : t.skickar
            ? "Skickar …"
            : `Skicka anmälan till ${a.hyresvardNamn}`}
      </button>
    </section>
  );
}
