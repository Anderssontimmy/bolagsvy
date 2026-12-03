/** Mejlen vi skickar till kunden under ärendet. Alltid med länk till ärendesidan. */
import { brand } from "@/config/brand";
import { BRISTTYPER } from "@/data/procentsatser";
import { RESERV_TOLKNING, type Tolkning } from "@/lib/ai/typer";
import { datumText, kronorSpann, procentSpann, tidText } from "@/lib/format";
import { raknaUt } from "@/lib/kalkylator";
import type { Mejltext } from "./brev";
import {
  kvittoText,
  mejlAtgardadBetald,
  mejlAtgardadSammaDag,
  mejlBetalningPaminnelse,
  mejlBetalningslank,
  mejlKravSkickat,
  mejlObetaldStangd,
  mejlUtfallJa,
  mejlUtfallNej,
  type Saljare,
} from "@/lib/betalning/mejl";
import { ARTIKEL, HYRAN, VIDAREBEFORDRA_INTE, avslut, hej } from "./mejldelar";
import type { Arende, KundMejl } from "./status";
import { arUppdragMedKrav } from "./validering";

type K = Pick<
  Arende,
  | "kundNamn"
  | "hyresvardNamn"
  | "hyresvardEpost"
  | "skickad"
  | "skickadDatum"
  | "atgardad"
  | "brist"
  | "temperatur"
  | "manadshyra"
  | "avvisadOrsak"
  | "kortId"
  | "uppdragVersion"
  | "pris"
  | "betalaSenast"
  | "betald"
  | "kravBelopp"
  | "kravFran"
  | "kravTill"
  | "garantiSlut"
  | "utfallBelopp"
>;

function mejlGranskas(a: K, lank: string): Mejltext {
  // Texten följer uppdraget kunden godkände, inte om betalning är på just nu: med uppdraget med krav skickas ingenting
  // till hyresvärden förrän kunden har betalat.
  const vad =
    arUppdragMedKrav(a.uppdragVersion)
      ? `Vi går igenom den och mejlar dig ett pris. Ingenting skickas till ${a.hyresvardNamn} förrän du har betalat.`
      : `Vi går igenom den och skickar den till ${a.hyresvardNamn} så snart vi har kontrollerat den. Du får ett mejl när den är skickad.`;
  return {
    amne: "Vi går igenom din anmälan",
    text: `${hej(a)}

Tack för din anmälan. ${vad}

Hyran kan sänkas från den dag hyresvärden får anmälan, så vi försöker vara snabba.

${HYRAN}

${avslut(lank)}`,
  };
}

function mejlAvvisad(a: K, lank: string): Mejltext {
  return {
    amne: "Vi kan inte skicka din anmälan",
    text: `${hej(a)}

Vi har gått igenom din anmälan till ${a.hyresvardNamn} och kan inte skicka den.

${a.avvisadOrsak ?? ""}

Du kan fylla i en ny anmälan på ${brand.url}/anmal, eller själv skicka en skriftlig anmälan till hyresvärden. Så gör du: ${ARTIKEL}

${HYRAN}

${avslut(lank)}`,
  };
}

/** Till ägaren när ett ärende väntar på granskning. */
export function mejlGranskare(
  a: Pick<
    Arende,
    "amne" | "brevtext" | "kundNamn" | "kundEpost" | "kundTelefon" | "hyresvardNamn" | "hyresvardEpost" | "brist" | "temperatur" | "sedan"
  >,
  antalFoton: number,
  lank: string,
): Mejltext {
  return {
    amne: `Ny anmälan att granska: ${a.amne}`,
    text: `Ett nytt ärende väntar på granskning. Ingenting har skickats till hyresvärden än.

Kund: ${a.kundNamn} <${a.kundEpost}>${a.kundTelefon ? `, ${a.kundTelefon}` : ""}
Hyresvärd: ${a.hyresvardNamn} <${a.hyresvardEpost}>
Brist: ${BRISTTYPER.find((b) => b.id === a.brist)?.namn ?? a.brist}${a.temperatur !== null ? `, ${String(a.temperatur).replace(".", ",")} °C` : ""}
Sedan: ${datumText(a.sedan)}
Bilagor: ${antalFoton === 1 ? "1 foto" : `${antalFoton} foton`}${antalFoton > 0 ? " (bifogade och på granskningssidan)" : ""}

${VIDAREBEFORDRA_INTE}

Granska och skicka, eller avvisa, här:
${lank}

Kom ihåg: hyran kan sänkas först från den dag hyresvärden får anmälan.

---------- Brevet som skickas ----------
Ämne: ${a.amne}

${a.brevtext}`,
  };
}

export function mejlSkickad(a: K, lank: string, saljare: Saljare | null = null): Mejltext {
  const kvitto = a.betald && a.pris !== null ? `\n${kvittoText(a, saljare)}\n` : "";
  return {
    amne: `Din anmälan är skickad till ${a.hyresvardNamn}`,
    text: `${hej(a)}

Vi skickade din anmälan till ${a.hyresvardNamn} (${a.hyresvardEpost})${a.skickad ? ` ${tidText(a.skickad)}` : ""}. Du har fått en kopia. Spara den – den visar vilken dag hyresvärden fick veta om bristen.

När hyresvärden svarar får du ett mejl från oss. Svarar hyresvärden inte inom 7 dagar skickar vi en påminnelse.
${kvitto}
${HYRAN}

${avslut(lank)}`,
  };
}

const MAX_SVAR_I_MEJL = 4000;

/**
 * Hyresvärden har svarat. Har AI:n sammanfattat svaret visas sammanfattningen, annars hela svaret
 * (utan AI-nyckel används alltid reservtolkningen – då ska mejlet inte låtsas att AI har läst det).
 */
export function mejlSvar(a: K, t: Tolkning, lank: string, svarText: string): Mejltext {
  if (t.sammanfattning === RESERV_TOLKNING.sammanfattning) {
    const kortat = svarText.length > MAX_SVAR_I_MEJL;
    return {
      amne: `${a.hyresvardNamn} har svarat på din anmälan`,
      text: `${hej(a)}

${a.hyresvardNamn} har svarat på din anmälan. Här är svaret:

----------
${kortat ? `${svarText.slice(0, MAX_SVAR_I_MEJL)} …` : svarText}
----------
${kortat ? "\nHela svaret finns på ärendesidan.\n" : ""}
Behöver du svara hyresvärden gör du det på ärendesidan.

${avslut(lank)}`,
    };
  }
  return {
    amne: `${a.hyresvardNamn} har svarat på din anmälan`,
    text: `${hej(a)}

${a.hyresvardNamn} har svarat. Så här sammanfattar vi svaret (sammanfattningen är gjord av AI – läs hela svaret på ärendesidan):

${t.sammanfattning}
${t.fraga ? `\nHyresvärden frågar: ${t.fraga}\nDu kan svara på ärendesidan.\n` : ""}
${avslut(lank)}`,
  };
}

function mejlPaminnelse(a: K, nummer: 1 | 2, lank: string): Mejltext {
  return {
    amne: `Vi har påmint ${a.hyresvardNamn}`,
    text: `${hej(a)}

${a.hyresvardNamn} har inte svarat på din anmälan. Vi har skickat ${nummer === 1 ? "en påminnelse" : "en andra påminnelse"} i ditt namn. Du fick en kopia.

${HYRAN}

${avslut(lank)}`,
  };
}

function mejlIngetSvar(a: K, lank: string): Mejltext {
  return {
    amne: `${a.hyresvardNamn} har inte svarat`,
    text: `${hej(a)}

${a.hyresvardNamn} har inte svarat på din anmälan eller på våra två påminnelser. Vi skickar inga fler påminnelser.

Det här kan du göra nu:
- Ring hyresvärden och hänvisa till anmälan du skickade${a.skickadDatum ? ` den ${datumText(a.skickadDatum)}` : ""}.
- Vänd dig till hyresnämnden. Nämnden kan förelägga hyresvärden att åtgärda bristen. Läs mer: ${ARTIKEL}

${HYRAN}

${avslut(lank)}`,
  };
}

function mejlArAtgardad(a: K, lank: string): Mejltext {
  return {
    amne: "Är bristen åtgärdad?",
    text: `${hej(a)}

Har ${a.hyresvardNamn} åtgärdat bristen? Öppna ärendesidan och tryck på "Bristen är åtgärdad" när den är det. Då avslutar vi ärendet och visar ungefär hur mycket hyran kan sänkas för tiden bristen fanns.

Är bristen kvar behöver du inte göra något.

${avslut(lank)}`,
  };
}

function mejlAvslutat(a: K, lank: string, idag: string): Mejltext {
  const uppskattning = uppskattningText(a, idag);
  return {
    amne: "Ditt ärende är avslutat",
    text: `${hej(a)}

Du har markerat att bristen är åtgärdad${a.atgardad ? ` den ${datumText(a.atgardad)}` : ""}. Ärendet är avslutat.

${uppskattning ?? `Räkna ut ungefär hur mycket hyran kan sänkas: ${brand.url}/kalkylator`}

Hyran sänks inte av sig själv. Du behöver själv begära nedsättningen hos hyresvärden. Så gör du: ${ARTIKEL}

${avslut(lank)}`,
  };
}

/** Länkar och uppgifter som bara behövs i mejlen om betalning. */
export type MejlExtra = { betalaLank: string; saljare: Saljare | null };

export function kundMejl(typ: KundMejl, a: K, lank: string, idag: string, extra: MejlExtra = { betalaLank: "", saljare: null }): Mejltext {
  switch (typ) {
    case "granskas":
      return mejlGranskas(a, lank);
    case "avvisad":
      return mejlAvvisad(a, lank);
    case "skickad":
      return mejlSkickad(a, lank, extra.saljare);
    case "paminnelse1":
      return mejlPaminnelse(a, 1, lank);
    case "paminnelse2":
      return mejlPaminnelse(a, 2, lank);
    case "ingetSvar":
      return mejlIngetSvar(a, lank);
    case "arAtgardad":
      return mejlArAtgardad(a, lank);
    case "avslutat":
      return mejlAvslutat(a, lank, idag);
    case "betalningslank":
      return mejlBetalningslank(a, lank, extra.betalaLank);
    case "betalningPaminnelse":
      return mejlBetalningPaminnelse(a, lank, extra.betalaLank);
    case "obetaldStangd":
      return mejlObetaldStangd(a, lank);
    case "atgardadBetald":
      return mejlAtgardadBetald(a, lank);
    case "atgardadSammaDag":
      return mejlAtgardadSammaDag(a, lank);
    case "kravSkickat":
      return mejlKravSkickat(a, lank);
    case "utfallJa":
      return mejlUtfallJa(a, lank);
    case "utfallNej":
      return mejlUtfallNej(a, lank);
  }
}

/** Samma uträkning som kalkylatorn, från dagen anmälan skickades till åtgärdsdagen. Null om den inte går. */
export function uppskattningText(
  a: Pick<Arende, "brist" | "temperatur" | "manadshyra" | "skickadDatum" | "atgardad">,
  idag: string,
): string | null {
  if (!a.manadshyra || !a.skickadDatum || !a.atgardad) return null;
  const r = raknaUt({
    brist: a.brist,
    manadshyra: a.manadshyra,
    temperatur: a.temperatur,
    ytaTotal: null,
    ytaObrukbar: null,
    anmaldSkriftligt: true,
    anmalanDatum: a.skickadDatum,
    atgardad: true,
    atgardDatum: a.atgardad,
    idag,
  });
  if (r.typ !== "uppskattning") return null;
  return `Uppskattning – ingen garanti: hyran kan sänkas med ungefär ${kronorSpann(r.belopp)} för ${r.dagar} dagar (${procentSpann(r.procent)} av månadshyran).`;
}
