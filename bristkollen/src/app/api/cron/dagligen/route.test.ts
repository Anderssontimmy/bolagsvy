import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as bekrafta } from "@/app/api/arende/bekrafta/route";
import { POST as skapa } from "@/app/api/arende/route";
import { POST as sida } from "@/app/api/arende/sida/route";
import { brand } from "@/config/brand";
import { minnesLagring, tomtMinne, type ArendeLagring, type Minne } from "@/lib/arende/lagring";
import { ANMALAN, exempelArende, falskEpost } from "@/lib/arende/testdata";
import type { AktivaTjanster } from "@/lib/arende/tjanst";
import type { Mejl } from "@/lib/epost";
import { GET } from "./route";

// Vanligtvis används den riktiga (minnes)lagringen. Enskilda tester byter ut metoder för att provoka fel.
// extra: andra tjänster än lagringen (till exempel e-post och granskare, som inte finns i testläget).
const overstyr = vi.hoisted(() => ({
  lagring: null as Partial<ArendeLagring> | null,
  extra: null as Partial<AktivaTjanster> | null,
}));
vi.mock("@/lib/arende/tjanst", async (importOriginal) => {
  const riktig = await importOriginal<typeof import("@/lib/arende/tjanst")>();
  return {
    ...riktig,
    hamtaTjanster: (...args: Parameters<typeof riktig.hamtaTjanster>) => {
      const t = riktig.hamtaTjanster(...args);
      if (t.lage === "av" || (!overstyr.lagring && !overstyr.extra)) return t;
      return { ...t, ...overstyr.extra, lagring: { ...t.lagring, ...overstyr.lagring } };
    },
  };
});

let ip = 0;
const post = (handler: (r: Request) => Promise<Response>, body: unknown) =>
  handler(new Request("http://localhost:3000/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `10.9.0.${++ip}` }, body: JSON.stringify(body) }));
async function nytt() {
  const form = new FormData();
  form.set("data", JSON.stringify({ ...ANMALAN, uppdrag: true }));
  const svar = await skapa(new Request("http://localhost:3000/api/arende", { method: "POST", headers: { "x-forwarded-for": `10.9.1.${++ip}` }, body: form }));
  return ((await svar.json()) as { testlank: string }).testlank.split("#")[1];
}

// Lagringen i testläget ligger på globalThis (se lagring.ts). Tom för varje test, så att rader från ett test inte syns i nästa.
beforeEach(() => {
  (globalThis as unknown as { __arendeMinne?: Minne }).__arendeMinne = tomtMinne();
});
afterEach(() => {
  overstyr.lagring = null;
  overstyr.extra = null;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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
  });
  it("återbetalningarna körs först: ett fel när aktiva ärenden hämtas stoppar dem inte, och körningen svarar ändå 200", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const fellogg = vi.spyOn(console, "error").mockImplementation(() => {});
    const { a, l } = await arendeMedMisslyckadAterbetalning("5");
    overstyr.lagring = {
      aktiva: async () => {
        throw new Error("Supabase svarade 503");
      },
    };
    const svar = await kor();
    expect(svar.status).toBe(200);
    expect(await svar.json()).toMatchObject({ fel: 1, aterbetalningar: 1 });
    expect((await l.betalningar(a.id)).find((b) => b.id === "cron-r5")?.status).toBe("klar");
    expect(fellogg).toHaveBeenCalledTimes(1);
  });
  it("varje steg har sin egen felhantering: misslyckas hämtningen av återbetalningar eller utgångna ärenden körs resten ändå", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const l = minnesLagring();
    const a = exempelArende({ id: "44444444-4444-4444-8444-444444444446", kortId: "cron222226", status: "vantar_betalning", pris: 600, prisSatt: "2026-01-01", betalaSenast: "2026-01-15", betalPaminnelse: true });
    await l.skapa(a);
    const fel = (namn: keyof ArendeLagring) => ({
      [namn]: async () => {
        throw new Error("Supabase svarade 503");
      },
    });
    overstyr.lagring = fel("misslyckadeAterbetalningar");
    expect(await (await kor()).json()).toMatchObject({ fel: 1, aterbetalningar: 0, behandlade: 1 });
    expect((await l.hamtaViaId(a.id))?.status).toBe("obetald");
    // Samma sak för utgångna ärenden: aktiva ärenden hanteras ändå.
    const b = exempelArende({ id: "44444444-4444-4444-8444-444444444447", kortId: "cron222227", status: "vantar_betalning", pris: 600, prisSatt: "2026-01-01", betalaSenast: "2026-01-15", betalPaminnelse: true });
    await l.skapa(b);
    overstyr.lagring = fel("utgangna");
    expect(await (await kor()).json()).toMatchObject({ fel: 1, behandlade: 1 });
    expect((await l.hamtaViaId(b.id))?.status).toBe("obetald");
  });
  it("skyddsnätet läser om ärendet: ett ärende som webhooken hann markera som betalt lämnas orört", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const l = minnesLagring();
    // I databasen är ärendet redan betalt och skickat. Listan över aktiva ärenden hämtades tidigare och har kvar den gamla bilden.
    const ny = exempelArende({ id: "44444444-4444-4444-8444-444444444448", kortId: "cron222228", status: "skickad", pris: 600, betald: "2026-12-01T11:00:00.000Z" });
    await l.skapa(ny);
    await l.laggTillBetalning({ id: "cron-s8", arendeId: ny.id, kortId: ny.kortId, typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_s8", stripeBetalning: "pi_s8", status: "klar", skapad: "2026-12-01T10:00:00.000Z", uppdaterad: "2026-12-01T10:00:00.000Z" });
    overstyr.lagring = { aktiva: async () => [{ ...ny, status: "vantar_betalning", betald: null, betalaSenast: "2026-01-15" }] };
    expect(await (await kor()).json()).toMatchObject({ fel: 0, behandlade: 0 });
    const efter = await l.hamtaViaId(ny.id);
    expect(efter).toMatchObject({ status: "skickad", betald: "2026-12-01T11:00:00.000Z" });
  });
  it("skyddsnätet hoppar över ett ärende som har raderats sedan listan hämtades", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const l = minnesLagring();
    const borta = exempelArende({ id: "44444444-4444-4444-8444-444444444449", kortId: "cron222229", status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2999-12-31" });
    await l.laggTillBetalning({ id: "cron-s9", arendeId: borta.id, kortId: borta.kortId, typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_s9", stripeBetalning: "pi_s9", status: "klar", skapad: "2026-12-01T10:00:00.000Z", uppdaterad: "2026-12-01T10:00:00.000Z" });
    overstyr.lagring = { aktiva: async () => [borta] };
    expect(await (await kor()).json()).toMatchObject({ fel: 0, behandlade: 0 });
  });
  it("en väntande återbetalning som ändrades för 30 minuter sedan försöks inte igen, en från för 2 timmar sedan försöks", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const l = minnesLagring();
    const fore = (minuter: number) => new Date(Date.now() - minuter * 60 * 1000).toISOString();
    const ett = async (id: string, kortId: string, uppdaterad: string) => {
      const a = exempelArende({ id, kortId, status: "atgardad", pris: 600, betald: "2026-01-02T10:00:00.000Z", utfall: "nej" });
      await l.skapa(a);
      await l.laggTillBetalning({ id: `rad-${kortId}`, arendeId: id, kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: null, stripeBetalning: `pi_${kortId}`, status: "vantar", skapad: uppdaterad, uppdaterad });
      return async () => (await l.betalningar(id)).find((b) => b.id === `rad-${kortId}`)?.status;
    };
    const nyss = await ett("44444444-4444-4444-8444-44444444444a", "cron22222a", fore(30));
    const gammal = await ett("44444444-4444-4444-8444-44444444444b", "cron22222b", fore(120));
    expect(await (await kor()).json()).toMatchObject({ aterbetalningar: 1, fel: 0 });
    expect(await nyss()).toBe("vantar");
    expect(await gammal()).toBe("klar");
  });
});

describe("dagligen: betalt ärende vars anmälan inte går att skicka", () => {
  const AGARE = "agare@exempel.se";
  const timmarSedan = (timmar: number) => new Date(Date.now() - timmar * 60 * 60 * 1000).toISOString();
  /** Resend nekar anmälan, men inte mejlet till ägaren (om inte felPaAgare är satt). */
  async function betaltOchBlockerat(status: "vantar_betalning" | "obetald", betald: string | null, tecken: string, over: Partial<AktivaTjanster> = {}) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const skickat: Mejl[] = [];
    overstyr.extra = { epost: falskEpost(skickat, (m) => m.idempotensnyckel.startsWith("anmalan")), granskareEpost: AGARE, ...over };
    const a = exempelArende({
      id: `55555555-5555-4555-8555-55555555555${tecken}`,
      kortId: `cron33333${tecken}`,
      status,
      pris: 600,
      prisSatt: "2026-12-01",
      betalaSenast: "2999-12-31",
      betalPaminnelse: true,
      betald,
    });
    await minnesLagring().skapa(a);
    return { a, skickat };
  }

  it.each(["vantar_betalning", "obetald"] as const)("ägaren mejlas när ett betalt ärende (%s) inte gått att skicka på över ett dygn", async (status) => {
    const { a, skickat } = await betaltOchBlockerat(status, timmarSedan(25), "1");
    expect(await (await kor()).json()).toMatchObject({ fel: 1 });
    expect(skickat).toHaveLength(1);
    const [m] = skickat;
    expect(m.till).toEqual([AGARE]);
    expect(m.amne).toBe(`Betalt ärende kunde inte skickas: ${a.amne}`);
    expect(m.text).toContain("är betalt sedan");
    expect(m.text).toContain("har inte gått att skicka");
    expect(m.text).toContain("Vidarebefordra inte det här mejlet");
    expect(m.text).toContain(`${brand.url}/granska#${a.kortId}.`);
    expect(m.idempotensnyckel).toMatch(new RegExp(`^betalt-ej-skickat-${a.id}-\\d{4}-\\d{2}-\\d{2}$`));
    // Ärendet står kvar som det var: nattjobbet försöker igen nästa natt.
    expect((await minnesLagring().hamtaViaId(a.id))?.status).toBe(status);
  });
  it("mejlar inte när betalningen är yngre än ett dygn", async () => {
    const { skickat } = await betaltOchBlockerat("vantar_betalning", timmarSedan(23), "2");
    expect(await (await kor()).json()).toMatchObject({ fel: 1 });
    expect(skickat).toEqual([]);
  });
  it("mejlar högst en gång per dag, även om nattjobbet körs flera gånger", async () => {
    const { skickat } = await betaltOchBlockerat("vantar_betalning", timmarSedan(48), "3");
    await kor();
    await kor();
    expect(skickat).toHaveLength(1);
  });
  it("mejlar inte om ärendet inte är betalt, eller om ägaren saknas", async () => {
    const obetalt = await betaltOchBlockerat("vantar_betalning", null, "4");
    // Ett obetalt ärende hanteras av betalningskontrollen och lyckas, så ingenting mejlas.
    await kor();
    expect(obetalt.skickat).toEqual([]);
    const utanAgare = await betaltOchBlockerat("vantar_betalning", timmarSedan(48), "5", { granskareEpost: null });
    expect(await (await kor()).json()).toMatchObject({ fel: 1 });
    expect(utanAgare.skickat).toEqual([]);
  });
  it("ett mejl till ägaren som misslyckas stoppar inte körningen, och felet loggas", async () => {
    const { a } = await betaltOchBlockerat("vantar_betalning", timmarSedan(48), "6", {
      epost: falskEpost([], (m) => m.idempotensnyckel.startsWith("anmalan") || m.idempotensnyckel.startsWith("betalt-ej-skickat")),
    });
    const fellogg = vi.mocked(console.error);
    const svar = await kor();
    expect(svar.status).toBe(200);
    // Ett fel för själva ärendet. Det misslyckade mejlet loggas men räknas inte som ett till.
    expect(await svar.json()).toMatchObject({ fel: 1 });
    expect(fellogg.mock.calls.some((c) => String(c[0]).includes("betalt ärende") && String(c[0]).includes(a.id))).toBe(true);
  });
});

/** Ett betalt ärende med en misslyckad återbetalning, för test av nattjobbets nya försök. */
async function arendeMedMisslyckadAterbetalning(tecken: string) {
  const l = minnesLagring();
  const a = exempelArende({ id: `44444444-4444-4444-8444-44444444444${tecken}`, kortId: `cron22222${tecken}`, status: "atgardad", pris: 600, betald: "2026-01-02T10:00:00.000Z", utfall: "nej" });
  await l.skapa(a);
  await l.laggTillBetalning({ id: `cron-b${tecken}`, arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 600, orsak: null, stripeId: `cs_cron${tecken}`, stripeBetalning: `pi_cron${tecken}`, status: "klar", skapad: "2026-01-02T10:00:00.000Z", uppdaterad: "2026-01-02T10:00:00.000Z" });
  await l.laggTillBetalning({ id: `cron-r${tecken}`, arendeId: a.id, kortId: a.kortId, typ: "aterbetalning", belopp: 600, orsak: "nej", stripeId: null, stripeBetalning: `pi_cron${tecken}`, status: "misslyckad", skapad: "2026-01-20T10:00:00.000Z", uppdaterad: "2026-01-20T10:00:00.000Z" });
  return { a, l };
}
