/**
 * Ägarens granskningssida (bara när GRANSKARE_EPOST är satt): se ärendet och skicka det till hyresvärden,
 * eller avvisa det med en förklaring till kunden. Länken i mejlet gör ingenting själv – bara knapptrycket.
 */
import { avstangd, basAdress, fel, forManga, ipFran, lasJson, olasligt } from "@/lib/arende/http";
import { hantera } from "@/lib/arende/motor";
import { hamtaTjanster, idagSverige, lasGranskaToken, type AktivaTjanster } from "@/lib/arende/tjanst";
import { valideraAvvisning } from "@/lib/arende/validering";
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
  try {
    if (handling === "godkann") {
      const efter = await hantera(t, a, { typ: "godkand", nu: new Date().toISOString(), idag: idagSverige() }, bas);
      if (!efter) return fel("Ärendet är redan hanterat.", 409);
    } else if (handling === "avvisa") {
      const v = valideraAvvisning(body.orsak);
      if (!v.ok) return fel(v.fel, 400);
      if (!(await hantera(t, a, { typ: "avvisad", orsak: v.text }, bas))) return fel("Ärendet är redan hanterat.", 409);
    } else if (handling !== "visa") {
      return olasligt();
    }
  } catch (e) {
    console.error(`Granskningen misslyckades (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
    return fel("Det gick inte att skicka just nu. Försök igen om en stund.", 502);
  }
  return Response.json(await vy(t, kortId));
}

async function vy(t: AktivaTjanster, kortId: string) {
  const a = await t.lagring.hamtaViaKortId(kortId);
  if (!a) throw new Error("Ärendet försvann");
  const foton = (await t.lagring.bilagor(a.id)).filter((b) => b.kalla === "kund");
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
    testlage: t.lage === "test",
  };
}
