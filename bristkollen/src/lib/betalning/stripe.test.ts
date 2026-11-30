import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { STRIPE_VERSION, falskStripe, stripeKlient, verifieraStripeSignatur, type StripeAnrop } from "./stripe";

type Fangat = { url: string; method: string; headers: Record<string, string>; body: URLSearchParams; cache?: RequestCache };
function falskFetch(svar: unknown, status = 200) {
  const fangat: Fangat[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    fangat.push({
      url,
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: new URLSearchParams(String(init.body)),
      cache: init.cache,
    });
    return new Response(JSON.stringify(svar), { status });
  }) as unknown as typeof fetch;
  return { fangat, fetchFn };
}

const SESSION = {
  arendeId: "11111111-1111-4111-8111-111111111111",
  kortId: "abcde23456",
  belopp: 600,
  epost: "anna@exempel.se",
  lyckadUrl: "https://halvhyra.se/betala?betald=1#tok",
  avbrytUrl: "https://halvhyra.se/betala#tok",
};

describe("stripeKlient", () => {
  it("skapar en Checkout Session med pris i öre, metadata och kontoutdragstext", async () => {
    const { fangat, fetchFn } = falskFetch({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    const s = await stripeKlient("sk_test_x", fetchFn).skapaSession(SESSION);
    expect(s).toEqual({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    const [f] = fangat;
    expect(f.url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(f.method).toBe("POST");
    expect(f.headers.Authorization).toBe("Bearer sk_test_x");
    expect(f.headers["Stripe-Version"]).toBe(STRIPE_VERSION);
    expect(f.cache).toBe("no-store");
    expect(Object.fromEntries(f.body)).toEqual({
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": "sek",
      "line_items[0][price_data][unit_amount]": "60000",
      "line_items[0][price_data][product_data][name]": "Halvhyra.se – anmälan och krav, ärende abcde23456",
      customer_email: "anna@exempel.se",
      client_reference_id: SESSION.arendeId,
      "metadata[arende_id]": SESSION.arendeId,
      "payment_intent_data[metadata][arende_id]": SESSION.arendeId,
      "payment_intent_data[statement_descriptor_suffix]": "HALVHYRA",
      locale: "sv",
      success_url: SESSION.lyckadUrl,
      cancel_url: SESSION.avbrytUrl,
    });
  });
  it("återbetalar i öre med idempotensnyckel", async () => {
    const { fangat, fetchFn } = falskFetch({ id: "re_1", status: "succeeded" });
    const r = await stripeKlient("sk_test_x", fetchFn).aterbetala({ betalning: "pi_1", belopp: 300, nyckel: "aterbetalning-r1" });
    expect(r).toEqual({ id: "re_1", status: "succeeded" });
    expect(fangat[0].url).toBe("https://api.stripe.com/v1/refunds");
    expect(fangat[0].headers["Idempotency-Key"]).toBe("aterbetalning-r1");
    expect(Object.fromEntries(fangat[0].body)).toEqual({ payment_intent: "pi_1", amount: "30000", "metadata[nyckel]": "aterbetalning-r1" });
  });
  it("ger ett nytt försök egen idempotensnyckel men samma metadata", async () => {
    const { fangat, fetchFn } = falskFetch({ id: "re_5", status: "succeeded" });
    await stripeKlient("sk_test_x", fetchFn).aterbetala({
      betalning: "pi_1",
      belopp: 300,
      nyckel: "aterbetalning-r1",
      forsok: "2026-12-02T10:00:00.000Z",
    });
    expect(fangat[0].headers["Idempotency-Key"]).toBe("aterbetalning-r1-2026-12-02T10:00:00.000Z");
    expect(fangat[0].body.get("metadata[nyckel]")).toBe("aterbetalning-r1");
  });
  it("hittar en tidigare återbetalning med samma nyckel, men inte misslyckade", async () => {
    const { fangat, fetchFn } = falskFetch({
      data: [
        { id: "re_misslyckad", status: "failed", metadata: { nyckel: "aterbetalning-r1" } },
        { id: "re_annan", status: "succeeded", metadata: { nyckel: "aterbetalning-r2" } },
        { id: "re_ratt", status: "succeeded", metadata: { nyckel: "aterbetalning-r1" } },
      ],
    });
    const klient = stripeKlient("sk_test_x", fetchFn);
    expect(await klient.hittaAterbetalning("pi_1", "aterbetalning-r1")).toEqual({ id: "re_ratt" });
    expect(await klient.hittaAterbetalning("pi_1", "aterbetalning-r9")).toBeNull();
    expect(fangat[0].url).toBe("https://api.stripe.com/v1/refunds?payment_intent=pi_1&limit=100");
    expect(fangat[0].method).toBe("GET");
    expect(fangat[0].headers.Authorization).toBe("Bearer sk_test_x");
    expect(fangat[0].cache).toBe("no-store");
  });
  it("kastar fel vid fel svar och vid misslyckad återbetalning", async () => {
    await expect(stripeKlient("k", falskFetch({ error: {} }, 402).fetchFn).skapaSession(SESSION)).rejects.toThrow(/402/);
    await expect(stripeKlient("k", falskFetch({ id: "re_2", status: "failed" }).fetchFn).aterbetala({ betalning: "pi", belopp: 1, nyckel: "n" })).rejects.toThrow(/failed/);
  });
  it("tar med Stripes felkod i felmeddelandet när den finns", async () => {
    await expect(
      stripeKlient("k", falskFetch({ error: { code: "card_declined" } }, 402).fetchFn).skapaSession(SESSION),
    ).rejects.toThrow(/402 \(card_declined\)/);
    await expect(
      stripeKlient("k", falskFetch({ error: { code: "resource_missing" } }, 404).fetchFn).hittaAterbetalning("pi", "n"),
    ).rejects.toThrow(/404 \(resource_missing\)/);
  });
  it("accepterar en återbetalning som väntar (pending) men inte en som avbrutits (canceled)", async () => {
    const pending = await stripeKlient("k", falskFetch({ id: "re_3", status: "pending" }).fetchFn).aterbetala({ betalning: "pi", belopp: 1, nyckel: "n" });
    expect(pending).toEqual({ id: "re_3", status: "pending" });
    await expect(
      stripeKlient("k", falskFetch({ id: "re_4", status: "canceled" }).fetchFn).aterbetala({ betalning: "pi", belopp: 1, nyckel: "n" }),
    ).rejects.toThrow(/canceled/);
  });
  it("kastar om Stripe inte ger något id för återbetalningen", async () => {
    await expect(
      stripeKlient("k", falskFetch({ status: "succeeded" }).fetchFn).aterbetala({ betalning: "pi", belopp: 1, nyckel: "n" }),
    ).rejects.toThrow("Stripe gav inget id för återbetalningen");
  });
  it("hittaAterbetalning kastar vid fel svar och när det finns fler återbetalningar att söka bland", async () => {
    await expect(stripeKlient("k", falskFetch({}, 500).fetchFn).hittaAterbetalning("pi", "n")).rejects.toThrow(/500/);
    const fler = falskFetch({ data: [{ id: "re_annan", status: "succeeded", metadata: { nyckel: "annan" } }], has_more: true });
    await expect(stripeKlient("k", fler.fetchFn).hittaAterbetalning("pi", "n")).rejects.toThrow("För många återbetalningar att söka bland");
  });
  it("hittaAterbetalning hittar en träff även när det finns fler sidor", async () => {
    const { fetchFn } = falskFetch({ data: [{ id: "re_ratt", status: "succeeded", metadata: { nyckel: "n" } }], has_more: true });
    expect(await stripeKlient("k", fetchFn).hittaAterbetalning("pi", "n")).toEqual({ id: "re_ratt" });
  });
});

describe("falskStripe", () => {
  it("loggar anropen och kan misslyckas med flit", async () => {
    const logg: StripeAnrop[] = [];
    const s = falskStripe(logg, (x) => x.typ === "aterbetalning");
    expect((await s.skapaSession(SESSION)).id).toMatch(/^cs_test_/);
    await expect(s.aterbetala({ betalning: "pi", belopp: 1, nyckel: "n" })).rejects.toThrow();
    expect(logg.map((x) => x.typ)).toEqual(["session"]);
  });
  it("hittar återbetalningar som gjorts tidigare eller angetts som redan gjorda", async () => {
    const s = falskStripe([], undefined, new Map([["gammal", "re_gammal"]]));
    expect(await s.hittaAterbetalning("pi", "gammal")).toEqual({ id: "re_gammal" });
    expect(await s.hittaAterbetalning("pi", "ny")).toBeNull();
    const r = await s.aterbetala({ betalning: "pi", belopp: 1, nyckel: "ny" });
    expect(await s.hittaAterbetalning("pi", "ny")).toEqual({ id: r.id });
  });
});

describe("verifieraStripeSignatur", () => {
  const HEMLIS = "whsec_test";
  const signera = (payload: string, t: number, hemlis = HEMLIS) =>
    `t=${t},v1=${createHmac("sha256", hemlis).update(`${t}.${payload}`).digest("hex")}`;
  const NU = 1_800_000_000;

  it("godtar rätt signatur", async () => {
    expect(await verifieraStripeSignatur("{}", signera("{}", NU), HEMLIS, NU)).toBe(true);
  });
  it("godtar när en av flera v1-signaturer stämmer", async () => {
    const header = `t=${NU},v1=${"0".repeat(64)},${signera("{}", NU).split(",")[1]}`;
    expect(await verifieraStripeSignatur("{}", header, HEMLIS, NU)).toBe(true);
  });
  it("stoppar fel hemlighet, ändrad text, för gammal tid och saknad header", async () => {
    expect(await verifieraStripeSignatur("{}", signera("{}", NU, "whsec_annan"), HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur('{"a":1}', signera("{}", NU), HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur("{}", signera("{}", NU - 301), HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur("{}", null, HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur("{}", "skräp", HEMLIS, NU)).toBe(false);
  });
  it("godtar exakt 300 sekunder gammal tid men inte 301 sekunder fram i tiden", async () => {
    expect(await verifieraStripeSignatur("{}", signera("{}", NU - 300), HEMLIS, NU)).toBe(true);
    expect(await verifieraStripeSignatur("{}", signera("{}", NU + 300), HEMLIS, NU)).toBe(true);
    expect(await verifieraStripeSignatur("{}", signera("{}", NU + 301), HEMLIS, NU)).toBe(false);
  });
  it("stoppar en header med bara v0, en tom hemlighet och en tid som inte är heltal", async () => {
    const v0 = signera("{}", NU).replace("v1=", "v0=");
    expect(await verifieraStripeSignatur("{}", v0, HEMLIS, NU)).toBe(false);
    expect(await verifieraStripeSignatur("{}", signera("{}", NU, ""), "", NU)).toBe(false);
    // "0x10" blir 16 med Number(), och signaturen här är beräknad på 16 – ändå ska headern stoppas.
    const v1 = signera("{}", 16).split(",")[1];
    expect(await verifieraStripeSignatur("{}", `t=0x10,${v1}`, HEMLIS, 16)).toBe(false);
  });
});
