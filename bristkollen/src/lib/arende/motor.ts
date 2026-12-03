/**
 * Motorn: kör statusmaskinen och utför åtgärderna.
 * Utskick till hyresvärden, mejlet till granskaren och återbetalningar görs innan ärendet sparas (se MASTE_LYCKAS).
 * Mejl till kunden och ägaren görs efter att ärendet sparats och får misslyckas utan att stoppa ärendet.
 * Återbetalningar som Stripe avvisar sparas som misslyckade och försöks igen av den dagliga körningen.
 */
import { randomUUID } from "node:crypto";
import { RESERV_TOLKNING } from "@/lib/ai/typer";
import { aterbetala } from "@/lib/betalning/aterbetalning";
import { mejlGranskareKrav, mejlGranskareVarning } from "@/lib/betalning/mejl";
import { avsandare } from "@/lib/epost";
import { skapaKrav, skapaKundsvar, skapaPaminnelse, type Mejltext } from "./brev";
import { kundMejl, mejlGranskare, mejlSvar } from "./kundmejl";
import type { Meddelande } from "./lagring";
import { nastaSteg, type Arende, type Atgard, type Handelse } from "./status";
import { betalaToken, granskaToken, idagSverige, sha256, sidaToken, type AktivaTjanster } from "./tjanst";
import { arUppdragMedKrav } from "./validering";

export const svarAdress = (t: AktivaTjanster, a: Arende) => `arende-${a.kortId}@${t.svarDoman}`;
export const sidaLank = (t: AktivaTjanster, a: Arende, bas: string) => `${bas}/arende#${sidaToken(a.kortId, t.lankHemlighet)}`;
export const granskaLank = (t: AktivaTjanster, a: Arende, bas: string) =>
  `${bas}/granska#${granskaToken(a.kortId, t.lankHemlighet)}`;
export const betalaLank = (t: AktivaTjanster, a: Arende, bas: string) =>
  `${bas}/betala#${betalaToken(a.kortId, t.lankHemlighet)}`;

/**
 * Måste lyckas innan ärendet sparas. Allt annat får misslyckas utan att stoppa ärendet.
 * "aterbetala" ligger här så att en återbetalning aldrig kan utebli: raden sparas och skickas till Stripe innan
 * beskedet sparas. Misslyckas Stripe blir raden "misslyckad" (inget fel kastas, nattjobbet försöker igen).
 * Misslyckas databasen kastas felet och ingenting sparas – nästa försök gör om allt, och det unika indexet på
 * återbetalningar gör att samma återbetalning aldrig görs två gånger.
 * "mejlaGranskareVarning" ligger här så att varningen (garantiVarnad) bara sparas som skickad när mejlet gått iväg.
 */
const MASTE_LYCKAS: readonly Atgard["typ"][] = [
  "skickaAnmalan",
  "skickaPaminnelse",
  "skickaKundsvar",
  "skickaKrav",
  "mejlaGranskare",
  "mejlaGranskareVarning",
  "aterbetala",
];

export async function hantera(t: AktivaTjanster, a: Arende, h: Handelse, bas: string): Promise<Arende | null> {
  const steg = nastaSteg(a, h);
  if (!steg) return null;
  const maste = steg.atgarder.filter((x) => MASTE_LYCKAS.includes(x.typ));
  const efter = steg.atgarder.filter((x) => !MASTE_LYCKAS.includes(x.typ));
  // Pengar först: ett fel i ett utskick längre ned får aldrig hindra en återbetalning.
  const forst = [...maste.filter((x) => x.typ === "aterbetala"), ...maste.filter((x) => x.typ !== "aterbetala")];

  for (const atgard of forst) {
    if (atgard.typ === "aterbetala") await aterbetala(t, steg.arende, { orsak: atgard.orsak, belopp: atgard.belopp }, bas);
    else if (atgard.typ === "mejlaGranskare") await mejlaGranskaren(t, steg.arende, bas);
    else if (atgard.typ === "mejlaGranskareVarning") await mejlaGranskarenOmBetalning(t, steg.arende, atgard.typ, bas);
    else await skickaTillHyresvard(t, steg.arende, atgard);
  }
  const andring = Object.fromEntries(
    Object.entries(steg.arende).filter(([k, v]) => a[k as keyof Arende] !== v),
  ) as Partial<Arende>;
  if (Object.keys(andring).length > 0) await t.lagring.uppdatera(a.id, andring);

  for (const atgard of efter) {
    try {
      await utforEfter(t, steg.arende, atgard, bas);
    } catch (fel) {
      console.error(`Åtgärden ${atgard.typ} misslyckades (ärende ${a.id}):`, fel instanceof Error ? fel.message : "okänt fel");
    }
  }
  return steg.arende;
}

async function utforEfter(t: AktivaTjanster, a: Arende, atgard: Atgard, bas: string): Promise<void> {
  switch (atgard.typ) {
    case "mejlaKund":
    case "mejlaKundOmSvar":
      return mejlaKund(t, a, atgard, bas);
    case "mejlaGranskareKrav":
      return mejlaGranskarenOmBetalning(t, a, atgard.typ, bas);
  }
}

async function skickaTillHyresvard(t: AktivaTjanster, a: Arende, atgard: Atgard) {
  // Anmälan och krav går bara till hyresvärden en gång. Finns de redan bland de utskickade meddelandena (till exempel
  // efter ett nytt försök, när Resends 24 timmar har gått) skickas de inte igen.
  const engang = atgard.typ === "skickaAnmalan" ? "anmalan" : atgard.typ === "skickaKrav" ? "krav" : null;
  if (engang && (await t.lagring.meddelanden(a.id)).some((m) => m.riktning === "ut" && m.typ === engang)) return;
  let mejl: Mejltext;
  let typ: Meddelande["typ"];
  let nyckel: string;
  let bilagor: { filnamn: string; innehall: Buffer }[] = [];
  if (atgard.typ === "skickaAnmalan") {
    mejl = { amne: a.amne, text: a.brevtext };
    typ = "anmalan";
    nyckel = `anmalan-${a.id}`;
    const foton = (await t.lagring.bilagor(a.id)).filter((b) => b.kalla === "kund");
    bilagor = await Promise.all(foton.map(async (b) => ({ filnamn: b.filnamn, innehall: await t.filer.hamta(b.sokvag) })));
  } else if (atgard.typ === "skickaPaminnelse") {
    mejl = skapaPaminnelse(a, atgard.nummer);
    typ = "paminnelse";
    nyckel = `paminnelse-${atgard.nummer}-${a.id}`;
  } else if (atgard.typ === "skickaKundsvar") {
    mejl = skapaKundsvar(a, atgard.text);
    typ = "kundsvar";
    // Samma text inom 24 timmar (till exempel ett dubbelklick) skickas bara en gång.
    nyckel = `kundsvar-${a.id}-${sha256(atgard.text).slice(0, 16)}`;
  } else if (atgard.typ === "skickaKrav") {
    mejl = skapaKrav(a);
    typ = "krav";
    nyckel = `krav-${a.id}`;
  } else {
    return;
  }

  const fran = avsandare(a.kundNamn, t.fran);
  const leverantorId = t.epost
    ? (
        await t.epost.skicka({
          fran,
          till: [a.hyresvardEpost],
          kopia: [a.kundEpost],
          svarTill: [svarAdress(t, a)],
          amne: mejl.amne,
          text: mejl.text,
          bilagor,
          idempotensnyckel: nyckel,
        })
      ).id
    : `test-${nyckel}`;

  await t.lagring.laggTillMeddelande({
    id: randomUUID(),
    arendeId: a.id,
    riktning: "ut",
    typ,
    fran,
    till: a.hyresvardEpost,
    kopia: a.kundEpost,
    amne: mejl.amne,
    text: mejl.text,
    sha256: sha256(`${mejl.amne}\n\n${mejl.text}`),
    leverantorId,
    aiSammanfattning: null,
    aiKategori: null,
    aiFraga: null,
    skapad: new Date().toISOString(),
  });
}

/**
 * Ägaren får ärendet med foton och en länk till granskningssidan. Gratisärenden utan betalning: svar på mejlet går
 * till kunden. Betalning på, eller ett ärende med uppdraget med krav: ingen svarsadress, så att ett svar aldrig
 * når kunden med länken i (länken ger full tillgång till ärendet, inklusive pris och betalningar).
 */
async function mejlaGranskaren(t: AktivaTjanster, a: Arende, bas: string) {
  if (!t.granskareEpost || !t.epost) return; // testläge: länken visas på skärmen i stället
  const foton = (await t.lagring.bilagor(a.id)).filter((b) => b.kalla === "kund");
  const bilagor = await Promise.all(foton.map(async (b) => ({ filnamn: b.filnamn, innehall: await t.filer.hamta(b.sokvag) })));
  const mejl = mejlGranskare(a, foton.length, granskaLank(t, a, bas));
  await t.epost.skicka({
    fran: t.fran,
    till: [t.granskareEpost],
    ...(t.betalning || arUppdragMedKrav(a.uppdragVersion) ? {} : { svarTill: [a.kundEpost] }),
    amne: mejl.amne,
    text: mejl.text,
    bilagor,
    idempotensnyckel: `granska-${a.id}`,
  });
}

/** Till ägaren: ett krav att granska, eller varningen innan garantin går ut. Svar går inte till kunden. */
async function mejlaGranskarenOmBetalning(
  t: AktivaTjanster,
  a: Arende,
  typ: "mejlaGranskareKrav" | "mejlaGranskareVarning",
  bas: string,
) {
  if (!t.granskareEpost || !t.epost) return;
  const lank = granskaLank(t, a, bas);
  const mejl = typ === "mejlaGranskareKrav" ? mejlGranskareKrav(a, lank) : mejlGranskareVarning(a, lank);
  await t.epost.skicka({
    fran: t.fran,
    till: [t.granskareEpost],
    amne: mejl.amne,
    text: mejl.text,
    idempotensnyckel: `${typ}-${a.id}-${idagSverige()}`,
  });
}

async function mejlaKund(t: AktivaTjanster, a: Arende, atgard: Atgard, bas: string) {
  if (!t.epost) return; // testläge: inga mejl
  const lank = sidaLank(t, a, bas);
  let mejl: Mejltext;
  let nyckel: string;
  if (atgard.typ === "mejlaKundOmSvar") {
    const m = (await t.lagring.meddelanden(a.id)).find((x) => x.id === atgard.meddelandeId);
    if (!m) return;
    mejl = mejlSvar(
      a,
      {
        sammanfattning: m.aiSammanfattning ?? RESERV_TOLKNING.sammanfattning,
        kategori: m.aiKategori ?? "ovrigt",
        fraga: m.aiFraga ?? "",
      },
      lank,
      m.text,
    );
    nyckel = `kund-svar-${m.id}`;
  } else if (atgard.typ === "mejlaKund") {
    mejl = kundMejl(atgard.mejl, a, lank, idagSverige(), { betalaLank: betalaLank(t, a, bas), saljare: t.betalning?.saljare ?? null });
    nyckel = `kund-${atgard.mejl}-${a.id}-${a.kundfragor}`;
  } else {
    return;
  }
  await t.epost.skicka({ fran: t.fran, till: [a.kundEpost], amne: mejl.amne, text: mejl.text, idempotensnyckel: nyckel });
}

export type Inkommande = {
  leverantorId: string;
  fran: string;
  amne: string;
  text: string;
  bilagor: { filnamn: string; typ: string; data: Buffer }[];
  franHyresvard: boolean;
  /** Kundens eget svar på ett av våra mejl. Går före franHyresvard: kunden är aldrig hyresvärden. */
  franKund?: boolean;
};

const saktFilnamn = (namn: string) => namn.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-80) || "fil";
const enRad = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Ett mejl till ärendets adress. Bara mejl från hyresvärden tolkas, sparas med bilagor och skickas vidare till kunden.
 * Kundens eget svar (till exempel om ångerrätt) sparas som okänd avsändare och skickas vidare till ägaren.
 */
export async function taEmotSvar(
  t: AktivaTjanster,
  a: Arende,
  in_: Inkommande,
  bas: string,
): Promise<"ny" | "dubblett" | "okand"> {
  const franKund = in_.franKund === true;
  const franHyresvard = in_.franHyresvard && !franKund;
  // Först ägarmejlet, sedan sparas meddelandet: går mejlet inte iväg kastas felet och Resend skickar webhooken igen.
  // Idempotensnyckeln gör att ett nytt försök (eller en dubblett) aldrig ger två mejl.
  if (franKund) await vidareTillAgaren(t, a, in_);
  const tolkning = franHyresvard ? await t.ai.tolkaSvar({ anmalan: a.brevtext, svar: in_.text }) : null;
  const id = randomUUID();
  const resultat = await t.lagring.laggTillMeddelande({
    id,
    arendeId: a.id,
    riktning: "in",
    typ: franHyresvard ? "hyresvardssvar" : "okand_avsandare",
    fran: in_.fran,
    till: svarAdress(t, a),
    kopia: null,
    amne: in_.amne,
    text: in_.text,
    sha256: sha256(`${in_.amne}\n\n${in_.text}`),
    leverantorId: in_.leverantorId,
    aiSammanfattning: tolkning?.sammanfattning ?? null,
    aiKategori: tolkning?.kategori ?? null,
    aiFraga: tolkning?.fraga ?? null,
    skapad: new Date().toISOString(),
  });
  if (resultat === "dubblett") return "dubblett";
  if (!franHyresvard) return "okand";

  for (const [i, b] of in_.bilagor.entries()) {
    const sokvag = `${a.id}/hv-${id}-${i + 1}-${saktFilnamn(b.filnamn)}`;
    await t.filer.spara(sokvag, b.data, b.typ);
    await t.lagring.laggTillBilaga({
      id: randomUUID(),
      arendeId: a.id,
      meddelandeId: id,
      kalla: "hyresvard",
      filnamn: b.filnamn.slice(0, 200),
      mime: b.typ,
      storlek: b.data.length,
      sha256: sha256(b.data),
      sokvag,
      skapad: new Date().toISOString(),
    });
  }
  await hantera(t, a, { typ: "hyresvardSvarade", meddelandeId: id }, bas);
  return "ny";
}

/** Kundens svar till ägaren. Svar på mejlet går direkt till kunden. Aldrig till hyresvärden. */
async function vidareTillAgaren(t: AktivaTjanster, a: Arende, in_: Inkommande) {
  if (!t.kontaktTill || !t.epost) return;
  await t.epost.skicka({
    fran: t.fran,
    till: [t.kontaktTill],
    svarTill: [a.kundEpost],
    amne: `Svar från kunden: ${enRad(in_.amne)}`.slice(0, 250),
    text: `Kunden svarade på ett mejl i ärende ${a.kortId}. Det kan till exempel gälla ångerrätt – svara kunden direkt.\n\n----------\n${in_.text}`,
    idempotensnyckel: `kund-svar-vidare-${in_.leverantorId}`,
  });
}
