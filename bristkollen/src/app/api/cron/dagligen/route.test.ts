import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as bekrafta } from "@/app/api/arende/bekrafta/route";
import { POST as skapa } from "@/app/api/arende/route";
import { POST as sida } from "@/app/api/arende/sida/route";
import { minnesLagring } from "@/lib/arende/lagring";
import { ANMALAN, exempelArende } from "@/lib/arende/testdata";
import { GET } from "./route";

let ip = 0;
const post = (handler: (r: Request) => Promise<Response>, body: unknown) =>
  handler(new Request("http://localhost:3000/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.9.0.${++ip}` }, body: JSON.stringify(body) }));
async function nytt() {
  const form = new FormData();
  form.set("data", JSON.stringify({ ...ANMALAN, uppdrag: true }));
  const svar = await skapa(new Request("http://localhost:3000/api/arende", { method: "POST", headers: { "x-forwarded-for": `10.9.1.${++ip}` }, body: form }));
  return ((await svar.json()) as { testlank: string }).testlank.split("#")[1];
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("daglig körning (testläge)", () => {
  it("skickar påminnelse efter 7 dagar och raderar obekräftade ärenden", async () => {
    const skickas = await nytt();
    const { sidaLank } = await (await post(bekrafta, { token: skickas, skicka: true })).json();
    const obekraftad = await nytt();

    vi.useFakeTimers({ now: Date.now() + 8 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    const svar = await GET(new Request("http://localhost:3000/api/cron/dagligen"));
    expect(svar.status).toBe(200);
    expect(await svar.json()).toMatchObject({ fel: 0 });

    const vy = await (await post(sida, { token: sidaLank.split("#")[1] })).json();
    expect(vy.meddelanden.map((m: { typ: string }) => m.typ)).toEqual(["anmalan", "paminnelse"]);
    expect((await post(bekrafta, { token: obekraftad })).status).toBe(404);
  });
  it("kräver hemligheten i skarpt läge", async () => {
    for (const [k, v] of Object.entries({ RESEND_API_KEY: "r", UTSKICK_FRAN: "a@b.se", SUPABASE_URL: "https://p", SUPABASE_SECRET_KEY: "s", SVAR_DOMAN: "s.b.se", RESEND_WEBHOOK_SECRET: "whsec_x", CRON_SECRET: "hemlig", LANK_HEMLIGHET: "l" })) {
      vi.stubEnv(k, v);
    }
    expect((await GET(new Request("http://localhost/api/cron/dagligen"))).status).toBe(401);
  });
});

const kor = () => GET(new Request("http://localhost:3000/api/cron/dagligen"));

describe("dagligen: betalning (testläge)", () => {
  it("stänger ärenden som inte betalats i tid", async () => {
    const a = exempelArende({ id: "44444444-4444-4444-8444-444444444441", kortId: "cron222221", status: "vantar_betalning", pris: 600, prisSatt: "2026-01-01", betalaSenast: "2026-01-15", betalPaminnelse: true });
    await minnesLagring().skapa(a);
    const svar = await (await kor()).json();
    expect(svar.fel).toBe(0);
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe("obetald");
  });
  it("försöker igen med misslyckade återbetalningar när betalning är på", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = exempelArende({ id: "44444444-4444-4444-8444-444444444442", kortId: "cron222222", status: "atgardad", pris: 600, betald: "2026-01-02T10:00:00.000Z", utfall: "nej" });
    const l = minnesLagring();
    await l.skapa(a);
    await l.laggTillBetalning({ id: "cron-b", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_cron", stripeBetalning: "pi_cron", status: "klar", skapad: "2026-01-02T10:00:00.000Z", uppdaterad: "2026-01-02T10:00:00.000Z" });
    await l.laggTillBetalning({ id: "cron-r", arendeId: a.id, kortId: a.kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: null, stripeBetalning: "pi_cron", status: "misslyckad", skapad: "2026-01-20T10:00:00.000Z", uppdaterad: "2026-01-20T10:00:00.000Z" });
    const svar = await (await kor()).json();
    expect(svar.aterbetalningar).toBeGreaterThanOrEqual(1);
    expect((await l.betalningar(a.id)).find((b) => b.id === "cron-r")?.status).toBe("klar");
  });
  it("skyddsnät: en registrerad betalning där ärendet aldrig markerades som betalt blir betald och skickad", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = exempelArende({ id: "44444444-4444-4444-8444-444444444443", kortId: "cron222223", status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2999-12-31" });
    const l = minnesLagring();
    await l.skapa(a);
    await l.laggTillBetalning({ id: "cron-s", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_skydd", stripeBetalning: "pi_skydd", status: "klar", skapad: "2026-12-01T10:00:00.000Z", uppdaterad: "2026-12-01T10:00:00.000Z" });
    const svar = await (await kor()).json();
    expect(svar.fel).toBe(0);
    const efter = await l.hamtaViaId(a.id);
    expect(efter?.status).toBe("skickad");
    expect(efter?.betald).toBe("2026-12-01T10:00:00.000Z");
  });
  it("ett fel på en återbetalningsrad stoppar inte resten: ärende som saknas räknas som fel, nästa rad körs", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const a = exempelArende({ id: "44444444-4444-4444-8444-444444444444", kortId: "cron222224", status: "atgardad", pris: 600, betald: "2026-01-02T10:00:00.000Z", utfall: "nej" });
    const l = minnesLagring();
    await l.skapa(a);
    await l.laggTillBetalning({ id: "cron-b4", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_cron4", stripeBetalning: "pi_cron4", status: "klar", skapad: "2026-01-02T10:00:00.000Z", uppdaterad: "2026-01-02T10:00:00.000Z" });
    // Raden utan ärende ligger först (äldst skapad) och ska inte hindra den andra.
    await l.laggTillBetalning({ id: "cron-utan", arendeId: null, kortId: "cron222299", typ: "aterbetalning", belopp: 300, orsak: "nej", stripeId: null, stripeBetalning: "pi_borta", status: "misslyckad", skapad: "2026-01-10T10:00:00.000Z", uppdaterad: "2026-01-10T10:00:00.000Z" });
    await l.laggTillBetalning({ id: "cron-r4", arendeId: a.id, kortId: a.kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: null, stripeBetalning: "pi_cron4", status: "misslyckad", skapad: "2026-01-20T10:00:00.000Z", uppdaterad: "2026-01-20T10:00:00.000Z" });
    const svar = await (await kor()).json();
    expect(svar).toMatchObject({ fel: 1, aterbetalningar: 1 });
    expect((await l.betalningar(a.id)).find((b) => b.id === "cron-r4")?.status).toBe("klar");
    // Raden utan ärende kan aldrig lösas av nattjobbet: ta bort den ur kön så att den inte räknas som fel i senare körningar.
    await l.uppdateraBetalning("cron-utan", { status: "stoppad", uppdaterad: new Date().toISOString() });
  });
});
