/**
 * Ägarens granskningssida. Betalning av: skicka till hyresvärden eller avvisa (som före 2026-11-30).
 * Betalning på: sätt pris och skicka betalningslänk, skicka kravet, markera utfallet och betala tillbaka allt.
 * Länken i mejlet gör ingenting själv – bara knapptrycken.
 */
import { avstangd, basAdress, fel, forManga, ipFran, lasJson, olasligt } from "@/lib/arende/http";
import { betalaLank, hantera } from "@/lib/arende/motor";
import type { Handelse } from "@/lib/arende/status";
import { hamtaTjanster, idagSverige, lasGranskaToken, type AktivaTjanster } from "@/lib/arende/tjanst";
import { arUppdragMedKrav, valideraAvvisning, valideraBelopp } from "@/lib/arende/validering";
import { PRIS_MAX, PRIS_MIN, kravGranser, prisforslag } from "@/lib/betalning/pris";
import { skapaBegransare } from "@/lib/vantelista/begransning";

const tillat = skapaBegransare({ max: 30, fonsterMs: 10 * 60 * 1000 });

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av") return avstangd();
  if (!tillat(ipFran(request))) return forManga();
  const body = await lasJson(request, 10_000);
  if (!body || typeof body.token !== "string") return olasligt();
  const kortId = lasGranskaToken(body.token, t.lankHemlighet);
  const a = kortId ? await t.lagring.hamtaViaKortId(kortId) : null;
  if (!kortId || !a) return fel("Ärendet hittades inte.", 404);

  const handling = body.handling ?? "visa";
  const bas = basAdress(t, request);
  const idag = idagSverige();
  let h: Handelse | null = null;

  if (handling === "godkann") {
    // Ärenden där kunden godkände uppdraget med krav (betalning) prissätts och skickas aldrig gratis, inte ens om
    // betalning stängts av efteråt. Äldre ärenden (gratisuppdraget) skickas gratis som tidigare – kunden har inte
    // gått med på att betala.
    if (arUppdragMedKrav(a.uppdragVersion)) {
      return fel(
        t.betalning
          ? "Sätt ett pris och skicka betalningslänken i stället."
          : "Kunden har godkänt ett uppdrag med betalning. Ärendet kan inte skickas gratis – avvisa det eller vänta tills betalning är på igen.",
        409,
      );
    }
    h = { typ: "godkand", nu: new Date().toISOString(), idag };
  } else if (handling === "avvisa") {
    const v = valideraAvvisning(body.orsak);
    if (!v.ok) return fel(v.fel, 400);
    h = { typ: "avvisad", orsak: v.text };
  } else if (handling === "pris") {
    if (!t.betalning) return fel("Betalning är inte påslagen.", 409);
    if (!arUppdragMedKrav(a.uppdragVersion)) {
      return fel("Kunden skickade in ärendet innan betalning fanns. Skicka det gratis i stället.", 409);
    }
    const v = valideraBelopp(body.pris, PRIS_MIN, PRIS_MAX, "Priset");
    if (!v.ok) return fel(v.fel, 400);
    h = { typ: "prisSatt", pris: v.belopp, idag };
  } else if (handling === "krav") {
    if (a.kravStatus !== "vantar_granskning") {
      return fel(a.kravStatus === "skickat" ? "Kravet är redan skickat." : "Inget krav väntar på granskning.", 409);
    }
    const g = kravGranser(a);
    if (g.max < g.min) return fel("Perioden är för kort för ett krav. Markera utfallet i stället.", 409);
    const v = valideraBelopp(body.belopp, g.min, g.max, "Beloppet");
    if (!v.ok) return fel(v.fel, 400);
    h = { typ: "kravGodkant", belopp: v.belopp, idag };
  } else if (handling === "utfall") {
    if (body.utfall !== "ja" && body.utfall !== "nej") return olasligt();
    if (!a.betald) return fel("Ärendet är inte betalt än.", 409);
    if (body.utfall === "nej") {
      h = { typ: "utfallMarkerat", ja: false, belopp: null, idag };
    } else {
      const v = valideraBelopp(body.belopp, 1, 1_000_000, "Beloppet");
      if (!v.ok) return fel(v.fel, 400);
      h = { typ: "utfallMarkerat", ja: true, belopp: v.belopp, idag };
    }
  } else if (handling === "allt_tillbaka") {
    if (!a.betald) return fel("Ärendet är inte betalt än.", 409);
    h = { typ: "allaPengarTillbaka" };
  } else if (handling !== "visa") {
    return olasligt();
  }

  if (h) {
    try {
      if (!(await hantera(t, a, h, bas))) return fel("Ärendet är redan hanterat.", 409);
    } catch (e) {
      console.error(`Granskningen misslyckades (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
      return fel("Det gick inte att skicka just nu. Försök igen om en stund.", 502);
    }
  }
  return Response.json(await vy(t, kortId, bas));
}

async function vy(t: AktivaTjanster, kortId: string, bas: string) {
  const a = await t.lagring.hamtaViaKortId(kortId);
  if (!a) throw new Error("Ärendet försvann");
  const foton = (await t.lagring.bilagor(a.id)).filter((b) => b.kalla === "kund");
  const betalningar = await t.lagring.betalningar(a.id);
  return {
    status: a.status,
    kundNamn: a.kundNamn,
    kundEpost: a.kundEpost,
    kundTelefon: a.kundTelefon,
    hyresvardNamn: a.hyresvardNamn,
    hyresvardEpost: a.hyresvardEpost,
    brist: a.brist,
    temperatur: a.temperatur,
    sedan: a.sedan,
    skapad: a.skapad,
    skickad: a.skickad,
    avvisadOrsak: a.avvisadOrsak,
    amne: a.amne,
    brevtext: a.brevtext,
    foton: await Promise.all(foton.map(async (b) => ({ id: b.id, filnamn: b.filnamn, lank: await t.filer.lank(b.sokvag) }))),
    // Prissätts bara om betalning är på OCH kunden godkände uppdraget med krav.
    betalningPa: t.betalning !== null && arUppdragMedKrav(a.uppdragVersion),
    // Kunden har godkänt uppdraget med betalning: ärendet skickas aldrig gratis, så sidan döljer "Skicka till hyresvärden".
    uppdragMedKrav: arUppdragMedKrav(a.uppdragVersion),
    manadshyra: a.manadshyra,
    prisforslag: prisforslag(a),
    pris: a.pris,
    betalaSenast: a.betalaSenast,
    betald: a.betald,
    atgardad: a.atgardad,
    kravStatus: a.kravStatus,
    kravFran: a.kravFran,
    kravTill: a.kravTill,
    kravSpannFinns: a.kravMin !== null && a.kravMax !== null,
    kravGranser: a.kravStatus ? kravGranser(a) : null,
    kravBelopp: a.kravBelopp,
    kravSkickad: a.kravSkickad,
    garantiSlut: a.garantiSlut,
    utfall: a.utfall,
    utfallBelopp: a.utfallBelopp,
    utfallDatum: a.utfallDatum,
    betalningar: betalningar.map(({ id, typ, belopp, orsak, status, skapad }) => ({ id, typ, belopp, orsak, status, skapad })),
    // I testläge visas betalningslänken här, eftersom inget mejl skickas till kunden.
    ...(t.lage === "test" && a.status === "vantar_betalning" ? { betalaLank: betalaLank(t, a, bas) } : {}),
    testlage: t.lage === "test",
  };
}
