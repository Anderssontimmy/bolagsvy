import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { minnesLagring, type ArendeLagring, type Betalningsrad } from "@/lib/arende/lagring";
import { exempelArende } from "@/lib/arende/testdata";
import { POST } from "./route";

// Vanligtvis används den riktiga (minnes)lagringen. Enskilda tester byter ut metoder för att provoka fel.
const overstyr = vi.hoisted(() => ({ lagring: null as Partial<ArendeLagring> | null }));
vi.mock("@/lib/arende/tjanst", async (importOriginal) => {
  const riktig = await importOriginal<typeof import("@/lib/arende/tjanst")>();
  return {
    ...riktig,
    hamtaTjanster: (...args: Parameters<typeof riktig.hamtaTjanster>) => {
      const t = riktig.hamtaTjanster(...args);
      return t.lage !== "av" && overstyr.lagring ? { ...t, lagring: { ...t.lagring, ...overstyr.lagring } } : t;
    },
  };
});

const HEMLIS = "whsec_test"; // testlägets webhook-hemlighet, se tjanst.ts
function begaran(handelse: unknown, hemlis = HEMLIS, extraHuvuden: Record<string, string> = {}) {
  const payload = JSON.stringify(handelse);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", hemlis).update(`${t}.${payload}`).digest("hex");
  return new Request("http://localhost:3000/api/stripe", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}`, ...extraHuvuden }, body: payload });
}
const anrop = (handelse: unknown, hemlis = HEMLIS) => POST(begaran(handelse, hemlis));
const HEMLIG_LANK = "https://halvhyra.se/arende#HEMLIG-TOKEN-SKA-INTE-LOGGAS";
const session = (arendeId: string, over: Record<string, unknown> = {}) => ({
  type: "checkout.session.completed",
  data: { object: { id: `cs_${arendeId.slice(0, 8)}`, payment_status: "paid", payment_intent: "pi_1", amount_total: 60000, client_reference_id: arendeId, metadata: { arende_id: arendeId }, success_url: HEMLIG_LANK, ...over } },
});

let n = 0;
async function nyttVantande() {
  n++;
  const id = `3333333${n}-3333-4333-8333-333333333333`.slice(0, 36);
  const a = exempelArende({ id, kortId: `wbhk${String(n).padStart(6, "2")}`.slice(0, 10), status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2999-12-31" });
  await minnesLagring().skapa(a);
  return a;
}

// Radens id är en UUID, som i drift (aterbetala skapar dem med randomUUID).
const RAD = (tecken: string) => `${tecken.repeat(8)}-${tecken.repeat(4)}-4${tecken.repeat(3)}-8${tecken.repeat(3)}-${tecken.repeat(12)}`;
async function nyAterbetalning(tecken: string, over: Partial<Betalningsrad> = {}) {
  const a = await nyttVantande();
  const id = RAD(tecken);
  await minnesLagring().laggTillBetalning({
    id, arendeId: a.id, kortId: a.kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: `re_${tecken}`,
    stripeBetalning: "pi_1", status: "klar", skapad: "2026-12-01T10:00:00.000Z", uppdaterad: "2026-12-01T10:00:00.000Z", ...over,
  });
  const status = async () => (await minnesLagring().betalningar(a.id)).find((b) => b.id === id)?.status;
  const refund = (typ: string, status: string, refundId = `re_${tecken}`) => ({ type: typ, data: { object: { id: refundId, status, metadata: { nyckel: `aterbetalning-${id}` } } } });
  return { a, id, status, refund };
}

afterEach(() => {
  overstyr.lagring = null;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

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
  it("en session utan arende_id (en annan sajt på samma Stripe-konto) ignoreras tyst, men en som inte stämmer loggas", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const fellogg = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await nyttVantande();
    expect((await anrop(session(a.id, { metadata: {}, client_reference_id: null }))).status).toBe(200);
    expect((await anrop(session(a.id, { metadata: null }))).status).toBe(200);
    expect(fellogg).not.toHaveBeenCalled();
    expect((await anrop(session(a.id, { client_reference_id: "annat" }))).status).toBe(200);
    expect(fellogg).toHaveBeenCalledTimes(1);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("vantar_betalning");
  });
  it("en betalning för ett okänt ärende ger 200 (inget att göra, Stripe ska inte försöka igen)", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const fellogg = vi.spyOn(console, "error").mockImplementation(() => {});
    const okand = "00000000-0000-4000-8000-000000000000";
    expect((await anrop(session(okand))).status).toBe(200);
    expect(fellogg).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fellogg.mock.calls)).not.toContain("HEMLIG-TOKEN");
  });
  it("svarar 500 när betalningen inte kan hanteras klart, så att Stripe försöker igen – och loggar aldrig händelsens innehåll", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const fellogg = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await nyttVantande();
    overstyr.lagring = {
      betalningar: async () => {
        throw new Error("Supabase svarade 503");
      },
    };
    expect((await anrop(session(a.id))).status).toBe(500);
    expect(fellogg).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fellogg.mock.calls)).toContain("Supabase svarade 503");
    expect(JSON.stringify(fellogg.mock.calls)).not.toContain("HEMLIG-TOKEN");
    // Databasen är tillbaka: samma händelse går nu igenom.
    overstyr.lagring = null;
    expect((await anrop(session(a.id))).status).toBe(200);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("skickad");
  });
  it("stoppar stora förfrågningar med 413, redan på content-length innan kroppen läses", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const stor = begaran(session("x"), HEMLIS, { "content-length": "200001" });
    expect((await POST(stor)).status).toBe(413);
    expect(stor.bodyUsed).toBe(false);
    // Utan content-length (till exempel chunkad) gäller kontrollen av textens längd.
    const lang = new Request("http://localhost:3000/api/stripe", { method: "POST", headers: { "stripe-signature": "t=1,v1=x" }, body: "x".repeat(200_001) });
    expect((await POST(lang)).status).toBe(413);
  });
});

describe("Stripes webhook: återbetalningar som misslyckas efteråt", () => {
  it("en återbetalning som misslyckas senare (till exempel Klarna) blir misslyckad och görs om av nattjobbet", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const { status, refund } = await nyAterbetalning("a");
    expect((await anrop(refund("refund.failed", "failed"))).status).toBe(200);
    expect(await status()).toBe("misslyckad");
    // En återbetalning som inte är vår (ingen nyckel) ignoreras.
    expect((await anrop({ type: "refund.failed", data: { object: { id: "re_x", status: "failed", metadata: {} } } })).status).toBe(200);
  });
  it("en återbetalning som annulleras (canceled) senare räknas också som misslyckad", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const { status, refund } = await nyAterbetalning("b");
    expect((await anrop(refund("refund.updated", "canceled"))).status).toBe(200);
    expect(await status()).toBe("misslyckad");
  });
  it("refund.updated med status succeeded ändrar ingenting", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const { status, refund } = await nyAterbetalning("c");
    expect((await anrop(refund("refund.updated", "succeeded"))).status).toBe(200);
    expect((await anrop(refund("refund.updated", "pending"))).status).toBe(200);
    expect(await status()).toBe("klar");
  });
  it("en sen händelse om ett tidigare försök (annat återbetalnings-id) skriver inte över en rad som lyckats senare", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const { status, refund } = await nyAterbetalning("d", { stripeId: "re_B" });
    expect((await anrop(refund("refund.failed", "failed", "re_A"))).status).toBe(200);
    expect(await status()).toBe("klar");
    // Händelsen om radens egen återbetalning gäller däremot.
    expect((await anrop(refund("refund.failed", "failed", "re_B"))).status).toBe(200);
    expect(await status()).toBe("misslyckad");
  });
  it("en rad som redan är stoppad, väntar eller misslyckad ändras inte", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const stoppad = await nyAterbetalning("e", { status: "stoppad" });
    const vantar = await nyAterbetalning("f", { status: "vantar", stripeId: null });
    expect((await anrop(stoppad.refund("refund.failed", "failed"))).status).toBe(200);
    expect((await anrop(vantar.refund("refund.failed", "failed"))).status).toBe(200);
    expect(await stoppad.status()).toBe("stoppad");
    expect(await vantar.status()).toBe("vantar");
  });
  it("en nyckel vars rad-id inte är en UUID ignoreras utan att databasen frågas", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const markera = vi.fn(async () => true);
    overstyr.lagring = { markeraAterbetalningMisslyckad: markera };
    const handelse = { type: "refund.failed", data: { object: { id: "re_1", status: "failed", metadata: { nyckel: "aterbetalning-1;drop" } } } };
    expect((await anrop(handelse)).status).toBe(200);
    // Saknar återbetalnings-id gör den också ignorerad.
    const utanId = { type: "refund.failed", data: { object: { status: "failed", metadata: { nyckel: `aterbetalning-${RAD("1")}` } } } };
    expect((await anrop(utanId)).status).toBe(200);
    expect(markera).not.toHaveBeenCalled();
  });
  it("ett databasfel ger 500, så att Stripe försöker igen", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const fellogg = vi.spyOn(console, "error").mockImplementation(() => {});
    const { status, refund } = await nyAterbetalning("9");
    overstyr.lagring = {
      markeraAterbetalningMisslyckad: async () => {
        throw new Error("Supabase svarade 503");
      },
    };
    expect((await anrop(refund("refund.failed", "failed"))).status).toBe(500);
    expect(fellogg).toHaveBeenCalledTimes(1);
    overstyr.lagring = null;
    expect((await anrop(refund("refund.failed", "failed"))).status).toBe(200);
    expect(await status()).toBe("misslyckad");
  });
});
