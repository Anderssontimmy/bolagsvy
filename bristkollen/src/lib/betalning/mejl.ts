/**
 * Mejl om betalning, krav och återbetalning – till kunden och till ägaren. Bara text.
 * Utkast – se docs/JURIST-TODO.md. Lova aldrig ett visst utfall, råd aldrig att hålla inne hyran.
 */
import { brand } from "@/config/brand";
import type { Mejltext } from "@/lib/arende/brev";
import { ARTIKEL, HYRAN, VIDAREBEFORDRA_INTE, avslut, hej } from "@/lib/arende/mejldelar";
import type { Arende, Orsak } from "@/lib/arende/status";
import { datumText, kronor, kronorSpann, tidText } from "@/lib/format";
import { kravGranser } from "./pris";

export type Saljare = { namn: string; adress: string };

const INGEN_MOMS = "Ingen moms tillkommer.";
const datum = (d: string | null) => (d ? datumText(d) : "");

type Kund = Pick<
  Arende,
  | "kundNamn"
  | "hyresvardNamn"
  | "kortId"
  | "pris"
  | "betalaSenast"
  | "betald"
  | "atgardad"
  | "kravBelopp"
  | "kravFran"
  | "kravTill"
  | "garantiSlut"
  | "utfallBelopp"
>;

export function kvittoText(a: Pick<Arende, "pris" | "betald" | "kortId">, saljare: Saljare | null): string {
  return [
    "Kvitto",
    `Belopp: ${kronor(a.pris ?? 0)}. ${INGEN_MOMS}`,
    `Betalt: ${a.betald ? tidText(a.betald) : ""}`,
    `Ärende: ${a.kortId}`,
    ...(saljare ? [`Säljare: ${saljare.namn}, ${saljare.adress}`] : []),
  ].join("\n");
}

export function mejlBetalningslank(a: Kund, lank: string, betalaLank: string): Mejltext {
  return {
    amne: `Din anmälan är granskad – pris ${kronor(a.pris ?? 0)}`,
    text: `${hej(a)}

Vi har gått igenom din anmälan till ${a.hyresvardNamn} och kan sköta ärendet åt dig.

Pris: ${kronor(a.pris ?? 0)}. ${INGEN_MOMS}
Priset bygger på ungefär hur mycket hyran kan sänkas under en månad med den här bristen. Det är en uppskattning, ingen garanti.

Det här ingår:
- Vi skickar anmälan till hyresvärden i ditt namn och påminner om svaret dröjer.
- Vi tar emot hyresvärdens svar och mejlar dig när något händer.
- Vi skickar ett krav på hyresnedsättning i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan.

Pengarna tillbaka: säger hyresvärden nej, eller har hyresvärden inte gått med på sänkt hyra inom 60 dagar efter kravet, får du tillbaka hela beloppet. Blir nedsättningen lägre än priset får du tillbaka mellanskillnaden. Vi kan inte lova att hyresvärden går med på sänkt hyra – garantin gäller pengarna du betalar.

Betala här. Länken gäller till och med ${datum(a.betalaSenast)}:
${betalaLank}

Ingenting skickas till hyresvärden förrän du har betalat. Hyran kan sänkas från den dag hyresvärden får anmälan, så betala gärna snart. Vill du inte betala behöver du inte göra något – då stänger vi ärendet.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlBetalningPaminnelse(a: Kund, lank: string, betalaLank: string): Mejltext {
  return {
    amne: `Påminnelse: betala senast ${datum(a.betalaSenast)} så skickar vi din anmälan`,
    text: `${hej(a)}

Du har inte betalat för ärendet om din anmälan till ${a.hyresvardNamn} än. Ingenting har skickats till hyresvärden.

Pris: ${kronor(a.pris ?? 0)}. ${INGEN_MOMS} Länken gäller till och med ${datum(a.betalaSenast)}:
${betalaLank}

Vill du inte betala behöver du inte göra något. Då stänger vi ärendet efter sista dagen.

${avslut(lank)}`,
  };
}

export function mejlObetaldStangd(a: Kund, lank: string): Mejltext {
  return {
    amne: "Ditt ärende är stängt",
    text: `${hej(a)}

Vi fick ingen betalning, så vi har stängt ärendet. Ingenting har skickats till ${a.hyresvardNamn}.

Du kan själv skicka en skriftlig anmälan till hyresvärden. Så gör du: ${ARTIKEL}

Du kan också fylla i en ny anmälan på ${brand.url}/anmal.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlAtgardadBetald(a: Kund, lank: string): Mejltext {
  return {
    amne: "Bristen är åtgärdad – vi tar fram kravet",
    text: `${hej(a)}

Du har markerat att bristen är åtgärdad${a.atgardad ? ` den ${datumText(a.atgardad)}` : ""}.

Har vi inte redan skickat ett krav på hyresnedsättning tar vi fram det nu. Du får ett mejl när kravet är skickat till ${a.hyresvardNamn}.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlAtgardadSammaDag(a: Kund, lank: string): Mejltext {
  return {
    amne: "Bristen är åtgärdad – vi går igenom ditt ärende",
    text: `${hej(a)}

Du har markerat att bristen åtgärdades${a.atgardad ? ` den ${datumText(a.atgardad)}` : ""}, samma dag som vi skickade anmälan till ${a.hyresvardNamn}. Då finns ingen period att kräva nedsättning för.

Vi går igenom ärendet och hör av oss.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlKravSkickat(a: Kund, lank: string): Mejltext {
  return {
    amne: `Vi har skickat ett krav på hyresnedsättning till ${a.hyresvardNamn}`,
    text: `${hej(a)}

Vi har skickat ett krav i ditt namn till ${a.hyresvardNamn} på ${kronor(a.kravBelopp ?? 0)} för tiden ${datum(a.kravFran)} till ${datum(a.kravTill)}. Du har fått en kopia. Vi har bett hyresvärden svara skriftligt inom 14 dagar.

Beloppet är en uppskattning. Vi kan inte lova att hyresvärden går med på kravet.

Pengarna tillbaka: har hyresvärden inte gått med på sänkt hyra före ${datum(a.garantiSlut)} får du tillbaka hela beloppet du betalade.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlUtfallJa(a: Kund, lank: string): Mejltext {
  return {
    amne: "Hyresvärden har gått med på sänkt hyra",
    text: `${hej(a)}

Hyresvärden har gått med på en nedsättning av hyran på ${kronor(a.utfallBelopp ?? 0)}. Kontrollera att nedsättningen syns på din hyresavi.

Blev nedsättningen lägre än priset du betalade betalar vi tillbaka mellanskillnaden. Då får du ett separat mejl.

${HYRAN}

${avslut(lank)}`,
  };
}

export function mejlUtfallNej(a: Kund, lank: string): Mejltext {
  return {
    amne: "Hyresvärden har inte gått med på sänkt hyra",
    text: `${hej(a)}

Hyresvärden har inte gått med på kravet på hyresnedsättning. Enligt garantin betalar vi tillbaka hela beloppet du betalade. Du får ett separat mejl om återbetalningen.

Vill du gå vidare kan du vända dig till hyresnämnden. Läs mer: ${ARTIKEL}

${HYRAN}

${avslut(lank)}`,
  };
}

const ORSAK_TEXT: Record<Orsak, (belopp: string) => string> = {
  nej: (b) => `Hyresvärden har inte gått med på sänkt hyra. Enligt garantin betalar vi tillbaka ${b}.`,
  utgatt: (b) => `Hyresvärden har inte gått med på sänkt hyra inom 60 dagar efter kravet. Enligt garantin betalar vi tillbaka ${b}.`,
  mellanskillnad: (b) => `Nedsättningen blev lägre än priset du betalade, så vi betalar tillbaka mellanskillnaden, ${b}.`,
  manuell: (b) => `Vi betalar tillbaka ${b} och avslutar ärendet.`,
  dubbel: (b) => `Du betalade två gånger för samma ärende. Vi betalar tillbaka den andra betalningen, ${b}.`,
};

export function mejlAterbetalning(a: Pick<Arende, "kundNamn">, belopp: number, orsak: Orsak, lank: string): Mejltext {
  return {
    amne: `Vi betalar tillbaka ${kronor(belopp)}`,
    text: `${hej(a)}

${ORSAK_TEXT[orsak](kronor(belopp))}

Pengarna kommer tillbaka till samma kort eller konto som du betalade med. Det brukar ta 5–10 bankdagar.

${avslut(lank)}`,
  };
}

type Agare = Pick<
  Arende,
  | "amne"
  | "kortId"
  | "kundNamn"
  | "kundEpost"
  | "hyresvardNamn"
  | "hyresvardEpost"
  | "kravMin"
  | "kravMax"
  | "kravFran"
  | "kravTill"
  | "manadshyra"
  | "garantiSlut"
  | "pris"
>;

/** Till ägaren: ett krav väntar på granskning. Skickas igen var 7:e dag tills kravet är hanterat. */
export function mejlGranskareKrav(a: Agare, lank: string): Mejltext {
  const g = kravGranser(a);
  const spann =
    g.max < g.min
      ? "Perioden är för kort för ett krav – markera hyresvärdens besked på granskningssidan i stället."
      : a.kravMin !== null && a.kravMax !== null
        ? `Spann från kalkylatorn: ${kronorSpann({ min: a.kravMin, max: a.kravMax })}`
        : `Spann saknas – skriv beloppet själv (högst ${kronor(g.max)}).`;
  return {
    amne: `Krav att granska: ${a.amne}`,
    text: `Ett krav på hyresnedsättning väntar på din granskning. Ingenting har skickats.

Ärende: ${a.kortId}
Kund: ${a.kundNamn} <${a.kundEpost}>
Hyresvärd: ${a.hyresvardNamn} <${a.hyresvardEpost}>
Period: ${datum(a.kravFran)} till ${datum(a.kravTill)}
${spann}

${VIDAREBEFORDRA_INTE}

Granska och skicka kravet här:
${lank}

Garantitiden börjar först när kravet är skickat.`,
  };
}

/** Till ägaren 7 dagar innan garantin går ut. */
export function mejlGranskareVarning(a: Agare, lank: string): Mejltext {
  return {
    amne: `Garantin går ut ${datum(a.garantiSlut)}: ${a.amne}`,
    text: `Garantin för ärende ${a.kortId} (${a.kundNamn}) går ut ${datum(a.garantiSlut)}.

Har hyresvärden gått med på sänkt hyra? Markera det på granskningssidan innan dess. Annars betalas ${kronor(a.pris ?? 0)} tillbaka automatiskt.

${VIDAREBEFORDRA_INTE}

${lank}`,
  };
}

/** Till ägaren: kunden har betalat men anmälan har inte gått att skicka (mer än ett dygn efter betalningen). */
export function mejlBetaltEjSkickat(
  a: Pick<Arende, "amne" | "kortId" | "kundNamn" | "hyresvardNamn" | "betald">,
  lank: string,
): Mejltext {
  return {
    amne: `Betalt ärende kunde inte skickas: ${a.amne}`,
    text: `Ärende ${a.kortId} (${a.kundNamn}) är betalt sedan ${a.betald ? tidText(a.betald) : ""} men anmälan till ${a.hyresvardNamn} har inte gått att skicka. Vi försöker igen varje natt. Kontrollera ärendet – om det inte går att skicka kan du betala tillbaka allt på granskningssidan.

${VIDAREBEFORDRA_INTE}

${lank}`,
  };
}

/** slutgiltigt: Stripe avvisar återbetalningen för gott, så nattjobbet försöker inte igen. */
export function mejlAterbetalningMisslyckades(
  a: Pick<Arende, "kortId" | "kundNamn">,
  belopp: number,
  lank: string,
  slutgiltigt?: boolean,
): Mejltext {
  const fortsattning = slutgiltigt
    ? "Stripe avvisar återbetalningen för gott – kontrollera i Stripe. Vi försöker inte igen."
    : "Vi försöker igen i morgon.";
  // Det sista stycket hör till ett fel som kan lösa sig själv. Vid ett slutgiltigt fel står redan allt i meningen ovan.
  const handerIgen = slutgiltigt ? "" : "\n\nHänder det igen: kontrollera betalningen i Stripe.";
  return {
    amne: `Återbetalning misslyckades: ärende ${a.kortId}`,
    text: `En återbetalning på ${kronor(belopp)} till ${a.kundNamn} (ärende ${a.kortId}) misslyckades hos Stripe. ${fortsattning}${handerIgen}

${VIDAREBEFORDRA_INTE}

${lank}`,
  };
}
