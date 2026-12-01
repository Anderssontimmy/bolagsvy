/**
 * Stripes webhook: checkout.session.completed (betald) och checkout.session.async_payment_succeeded.
 * Signaturen kontrolleras först. Betalningen registreras, sedan skickas anmälan. Går utskicket inte
 * svarar vi 500, så att Stripe försöker igen (dubbletter stoppas av Stripe-id:t).
 * Dessutom refund.failed / refund.updated (status failed): en återbetalning som först var "pending" (till exempel
 * Klarna) misslyckades senare. Raden blir "misslyckad", och nattjobbet försöker igen och mejlar ägaren.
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

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av" || !t.betalning) return new Response(null, { status: 404 });
  const payload = await request.text();
  if (payload.length > 200_000) return new Response(null, { status: 413 });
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
    const r = handelse.data?.object as { status?: unknown; metadata?: { nyckel?: unknown } | null } | undefined;
    const nyckel = r?.metadata?.nyckel;
    if (r?.status === "failed" && typeof nyckel === "string" && nyckel.startsWith("aterbetalning-")) {
      await t.lagring.uppdateraBetalning(nyckel.slice("aterbetalning-".length), {
        status: "misslyckad",
        uppdaterad: new Date().toISOString(),
      });
    }
    return Response.json({ ok: true });
  }
  if (typeof handelse.type !== "string" || !HANDELSER.has(handelse.type)) return Response.json({ ok: true });
  const s = handelse.data?.object;
  if (!s || s.payment_status !== "paid") return Response.json({ ok: true });

  const arendeId = s.metadata?.arende_id;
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
