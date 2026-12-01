/** Bara i testläge med HALVHYRA_TESTBETALNING=ja: låtsas att kunden betalar, så att flödet går att prova lokalt. */
import { randomUUID } from "node:crypto";
import { basAdress, fel, lasJson, olasligt } from "@/lib/arende/http";
import { hamtaTjanster, idagSverige, lasBetalaToken } from "@/lib/arende/tjanst";
import { kanBetala, taEmotBetalning } from "@/lib/betalning/betalning";

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage !== "test" || !t.betalning) return new Response(null, { status: 404 });
  const body = await lasJson(request, 2000);
  if (!body || typeof body.token !== "string") return olasligt();
  const kortId = lasBetalaToken(body.token, t.lankHemlighet);
  const a = kortId ? await t.lagring.hamtaViaKortId(kortId) : null;
  if (!a) return fel("Ärendet hittades inte.", 404);
  if (body.direkt !== true) return fel("Kryssa i rutan om att vi får skicka anmälan direkt.", 400);
  if (!a.betald && !kanBetala(a, idagSverige())) return fel("Länken har gått ut och ärendet är stängt.", 410);
  const resultat = await taEmotBetalning(
    t,
    a,
    { sessionId: `cs_test_${randomUUID()}`, betalningsId: `pi_test_${randomUUID()}`, belopp: a.pris ?? 0 },
    basAdress(t, request),
  );
  return Response.json({ ok: true, resultat });
}
