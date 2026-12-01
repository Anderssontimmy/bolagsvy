/**
 * Betalningssidan (/betala#token). Visa pris och villkor, och starta Stripe Checkout när kunden har
 * kryssat i rutan. Priset kommer alltid från databasen – webbläsaren skickar aldrig ett belopp.
 */
import { avstangd, basAdress, fel, forManga, ipFran, lasJson, olasligt } from "@/lib/arende/http";
import { betalaLank, sidaLank } from "@/lib/arende/motor";
import { betalaToken, hamtaTjanster, idagSverige, lasBetalaToken } from "@/lib/arende/tjanst";
import { kanBetala } from "@/lib/betalning/betalning";
import { prisforslag } from "@/lib/betalning/pris";
import { skapaBegransare } from "@/lib/vantelista/begransning";

const tillat = skapaBegransare({ max: 30, fonsterMs: 10 * 60 * 1000 });

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av" || !t.betalning) return avstangd();
  if (!tillat(ipFran(request))) return forManga();
  const body = await lasJson(request, 2000);
  if (!body || typeof body.token !== "string") return olasligt();
  const kortId = lasBetalaToken(body.token, t.lankHemlighet);
  const a = kortId ? await t.lagring.hamtaViaKortId(kortId) : null;
  if (!kortId || !a) return fel("Ärendet hittades inte. Öppna länken från mejlet igen.", 404);
  const bas = basAdress(t, request);
  const idag = idagSverige();

  if (body.handling === "betala") {
    if (body.direkt !== true) return fel("Kryssa i rutan om att vi får skicka anmälan direkt.", 400);
    if (a.betald) return fel("Ärendet är redan betalt.", 409);
    if (!kanBetala(a, idag)) return fel("Länken har gått ut och ärendet är stängt.", 410);
    if (t.lage === "test") return fel("I testläget används knappen Simulera betalning.", 400);
    try {
      const session = await t.betalning.stripe.skapaSession({
        arendeId: a.id,
        kortId: a.kortId,
        belopp: a.pris as number,
        epost: a.kundEpost,
        lyckadUrl: `${bas}/betala?betald=1#${betalaToken(a.kortId, t.lankHemlighet)}`,
        avbrytUrl: betalaLank(t, a, bas),
      });
      return Response.json({ url: session.url });
    } catch (e) {
      console.error(`Betalningen kunde inte startas (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
      return fel("Betalningen kunde inte startas just nu. Försök igen om en stund.", 502);
    }
  }
  if (body.handling !== undefined && body.handling !== "visa") return olasligt();

  return Response.json({
    status: a.status,
    kanBetala: kanBetala(a, idag),
    betald: a.betald !== null,
    pris: a.pris,
    manad: prisforslag(a).manad,
    hyresvardNamn: a.hyresvardNamn,
    betalaSenast: a.betalaSenast,
    saljare: t.betalning.saljare,
    sidaLank: a.betald ? sidaLank(t, a, bas) : null,
    testlage: t.lage === "test",
  });
}
