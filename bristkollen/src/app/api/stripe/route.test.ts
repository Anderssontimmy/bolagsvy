import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { minnesLagring } from "@/lib/arende/lagring";
import { exempelArende } from "@/lib/arende/testdata";
import { POST } from "./route";

const HEMLIS = "whsec_test"; // testlägets webhook-hemlighet, se tjanst.ts
function anrop(handelse: unknown, hemlis = HEMLIS) {
  const payload = JSON.stringify(handelse);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", hemlis).update(`${t}.${payload}`).digest("hex");
  return POST(new Request("http://localhost:3000/api/stripe", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}` }, body: payload }));
}
const session = (arendeId: string, over: Record<string, unknown> = {}) => ({
  type: "checkout.session.completed",
  data: { object: { id: `cs_${arendeId.slice(0, 8)}`, payment_status: "paid", payment_intent: "pi_1", amount_total: 60000, client_reference_id: arendeId, metadata: { arende_id: arendeId }, ...over } },
});

let n = 0;
async function nyttVantande() {
  n++;
  const id = `3333333${n}-3333-4333-8333-333333333333`.slice(0, 36);
  const a = exempelArende({ id, kortId: `wbhk${String(n).padStart(6, "2")}`.slice(0, 10), status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2999-12-31" });
  await minnesLagring().skapa(a);
  return a;
}

afterEach(() => vi.unstubAllEnvs());

describe("Stripes webhook (testläge)", () => {
  it("finns inte när betalning är av", async () => {
    expect((await anrop(session("x"))).status).toBe(404);
  });
  it("stoppar fel signatur", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    expect((await anrop(session("x"), "whsec_fel")).status).toBe(400);
  });
  it("registrerar betalningen och skickar anmälan", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    expect((await anrop(session(a.id))).status).toBe(200);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("skickad");
    expect(await minnesLagring().betalningar(a.id)).toMatchObject([{ belopp: 600, stripeBetalning: "pi_1", orsak: null }]);
    // Samma händelse igen gör ingenting.
    expect((await anrop(session(a.id))).status).toBe(200);
    expect(await minnesLagring().betalningar(a.id)).toHaveLength(1);
  });
  it("ignorerar obetalda sessioner, andra händelser och sessioner som inte stämmer med ärendet", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    expect((await anrop(session(a.id, { payment_status: "unpaid" }))).status).toBe(200);
    expect((await anrop({ ...session(a.id), type: "charge.refunded" })).status).toBe(200);
    expect((await anrop(session(a.id, { client_reference_id: "annat" }))).status).toBe(200);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("vantar_betalning");
  });
  it("tar emot en fördröjd betalning som lyckas", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    expect((await anrop({ ...session(a.id), type: "checkout.session.async_payment_succeeded" })).status).toBe(200);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("skickad");
  });
  it("en återbetalning som misslyckas senare (till exempel Klarna) blir misslyckad och görs om av nattjobbet", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = await nyttVantande();
    await minnesLagring().laggTillBetalning({
      id: "rad-klarna", arendeId: a.id, kortId: a.kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: "re_klarna",
      stripeBetalning: "pi_1", status: "klar", skapad: "2026-12-01T10:00:00.000Z", uppdaterad: "2026-12-01T10:00:00.000Z",
    });
    const refund = { type: "refund.failed", data: { object: { id: "re_klarna", status: "failed", metadata: { nyckel: "aterbetalning-rad-klarna" } } } };
    expect((await anrop(refund)).status).toBe(200);
    expect((await minnesLagring().betalningar(a.id)).find((b) => b.id === "rad-klarna")?.status).toBe("misslyckad");
    // En återbetalning som inte är vår (ingen nyckel) ignoreras.
    expect((await anrop({ type: "refund.failed", data: { object: { id: "re_x", status: "failed", metadata: {} } } })).status).toBe(200);
  });
});
