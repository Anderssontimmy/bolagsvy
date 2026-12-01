/**
 * Stripes webhook: checkout.session.completed (betald) och checkout.session.async_payment_succeeded.
 * Signaturen kontrolleras först. Betalningen registreras, sedan skickas anmälan. Går utskicket inte
 * svarar vi 500, så att Stripe försöker igen (dubbletter stoppas av Stripe-id:t).
 * Dessutom refund.failed / refund.updated (status failed eller canceled): en återbetalning som först var "pending"
 * (till exempel Klarna) misslyckades senare. Raden blir "misslyckad" – men bara om den är klar och har just den här
 * återbetalningens id – och nattjobbet försöker igen och mejlar ägaren.
 * Händelsernas innehåll sparas och loggas aldrig (en Checkout Session innehåller kundens betalsidestoken i success_url).
 */
import { brand } from "@/config/brand";
import { basAdress } from "@/lib/arende/http";
import { hamtaTjanster } from "@/lib/arende/tjanst";
import { taEmotBetalning } from "@/lib/betalning/betalning";
import { verifieraStripeSignatur } from "@/lib/betalning/stripe";

type Session = {
  id?: unknown;
  payment_status?: unknown;
  payment_intent?: unknown;
  amount_total?: unknown;
  client_reference_id?: unknown;
  metadata?: { arende_id?: unknown } | null;
};
const HANDELSER = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded"]);
const MAX_TECKEN = 200_000;
const RAD_NYCKEL = "aterbetalning-";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av" || !t.betalning) return new Response(null, { status: 404 });
  // Stora förfrågningar stoppas på content-length innan kroppen läses. Längden på texten kontrolleras också (chunkade anrop).
  if (Number(request.headers.get("content-length")) > MAX_TECKEN) return new Response(null, { status: 413 });
  const payload = await request.text();
  if (payload.length > MAX_TECKEN) return new Response(null, { status: 413 });
  if (!(await verifieraStripeSignatur(payload, request.headers.get("stripe-signature"), t.betalning.webhookHemlighet))) {
    return new Response(null, { status: 400 });
  }

  let handelse: { type?: unknown; data?: { object?: Session } };
  try {
    handelse = JSON.parse(payload);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (handelse.type === "refund.failed" || handelse.type === "refund.updated") {
    const r = handelse.data?.object as { id?: unknown; status?: unknown; metadata?: { nyckel?: unknown } | null } | undefined;
    const nyckel = r?.metadata?.nyckel;
    const radId = typeof nyckel === "string" && nyckel.startsWith(RAD_NYCKEL) ? nyckel.slice(RAD_NYCKEL.length) : null;
    // failed och canceled är båda misslyckanden. Bara vår egen rad (UUID i nyckeln), och bara om händelsen gäller just den
    // återbetalning som raden har sparat: en sen händelse om ett tidigare försök får inte skriva över ett senare lyckat.
    if ((r?.status === "failed" || r?.status === "canceled") && radId !== null && UUID.test(radId) && typeof r.id === "string") {
      try {
        await t.lagring.markeraAterbetalningMisslyckad(radId, r.id, new Date().toISOString());
      } catch (e) {
        console.error(`Återbetalningen kunde inte markeras som misslyckad (rad ${radId}):`, e instanceof Error ? e.message : "okänt fel");
        return new Response(null, { status: 500 });
      }
    }
    return Response.json({ ok: true });
  }
  if (typeof handelse.type !== "string" || !HANDELSER.has(handelse.type)) return Response.json({ ok: true });
  const s = handelse.data?.object;
  if (!s || s.payment_status !== "paid") return Response.json({ ok: true });

  const arendeId = s.metadata?.arende_id;
  // En session utan arende_id hör inte till oss (andra sajter kan dela Stripe-konto): ignoreras tyst.
  if (arendeId === undefined || arendeId === null) return Response.json({ ok: true });
  if (
    typeof arendeId !== "string" ||
    s.client_reference_id !== arendeId ||
    typeof s.id !== "string" ||
    typeof s.payment_intent !== "string" ||
    typeof s.amount_total !== "number"
  ) {
    console.error("Stripe-händelse som inte stämmer med något ärende:", typeof s.id === "string" ? s.id : "okänd session");
    return Response.json({ ok: true });
  }
  const a = await t.lagring.hamtaViaId(arendeId);
  if (!a) {
    console.error(`Betalning för okänt ärende ${arendeId}`);
    return Response.json({ ok: true });
  }
  try {
    await taEmotBetalning(t, a, { sessionId: s.id, betalningsId: s.payment_intent, belopp: Math.round(s.amount_total / 100) }, t.lage === "test" ? basAdress(t, request) : brand.url);
  } catch (e) {
    console.error(`Betalningen kunde inte hanteras klart (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
    return new Response(null, { status: 500 });
  }
  return Response.json({ ok: true });
}
