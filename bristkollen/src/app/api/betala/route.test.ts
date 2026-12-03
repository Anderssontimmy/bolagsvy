import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as bekrafta } from "@/app/api/arende/bekrafta/route";
import { POST as granska } from "@/app/api/arende/granska/route";
import { POST as skapa } from "@/app/api/arende/route";
import { POST as sida } from "@/app/api/arende/sida/route";
import { brand } from "@/config/brand";
import type { Arende } from "@/lib/arende/status";
import { ANMALAN, exempelArende, testBetalning, testTjanster } from "@/lib/arende/testdata";
import { betalaToken, granskaToken, sidaToken, type Tjanster } from "@/lib/arende/tjanst";
import { UPPDRAG_MED_KRAV_VERSION } from "@/lib/arende/validering";
import type { StripeAnrop } from "@/lib/betalning/stripe";
import { POST as betala } from "./route";
import { POST as simulera } from "./simulera/route";

// Vanligtvis används de riktiga tjänsterna (testläge). De skarpa grenarna provas med överstyr.tjanster satt.
const overstyr = vi.hoisted(() => ({ tjanster: null as Tjanster | null }));
vi.mock("@/lib/arende/tjanst", async (importOriginal) => {
  const riktig = await importOriginal<typeof import("@/lib/arende/tjanst")>();
  return { ...riktig, hamtaTjanster: (...args: Parameters<typeof riktig.hamtaTjanster>) => overstyr.tjanster ?? riktig.hamtaTjanster(...args) };
});

let ip = 0;
const nastaIp = () => `10.7.${Math.floor(++ip / 250)}.${ip % 250}`;
const json = (handler: (r: Request) => Promise<Response>, body: unknown) =>
  handler(new Request("http://localhost:3000/api/x", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": nastaIp() }, body: JSON.stringify(body) }));

async function vantarBetalning() {
  vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
  const form = new FormData();
  form.set(
    "data",
    JSON.stringify({ ...ANMALAN, brist: "buller", temperatur: null, manadshyra: 9000, uppdrag: true, uppdragVersion: UPPDRAG_MED_KRAV_VERSION }),
  );
  const skapad = await (await skapa(new Request("http://localhost:3000/api/arende", { method: "POST", headers: { "x-forwarded-for": nastaIp() }, body: form }))).json();
  const token = (skapad.testlank as string).split("#")[1];
  const svar = await (await json(bekrafta, { token, skicka: true })).json();
  const g = svar.granskaLank.split("#")[1] as string;
  const sid = svar.sidaLank.split("#")[1] as string;
  const vy = await (await json(granska, { token: g, handling: "pris", pris: "900" })).json();
  return { g, sid, b: (vy.betalaLank as string).split("#")[1] };
}

const RUTA = "Kryssa i rutan om att vi får skicka anmälan direkt.";
const meddelande = async (svar: Response) => ((await svar.json()) as { meddelande: string }).meddelande;

afterEach(() => {
  overstyr.tjanster = null;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("betalningssidan", () => {
  it("visar pris, säljare och om det går att betala", async () => {
    const { b } = await vantarBetalning();
    const vy = await (await json(betala, { token: b })).json();
    expect(vy).toMatchObject({ status: "vantar_betalning", kanBetala: true, betald: false, pris: 900, saljare: { namn: "Testsäljare" }, testlage: true });
    expect(vy.manad).toEqual({ min: 900, max: 3150 });
  });
  it("sid- och granskningstoken fungerar inte på betalningssidan", async () => {
    const { g, sid } = await vantarBetalning();
    expect((await json(betala, { token: g })).status).toBe(404);
    expect((await json(betala, { token: sid })).status).toBe(404);
  });
  it("kräver rutan, och testläget använder simuleringen i stället för Stripe", async () => {
    const { b } = await vantarBetalning();
    const utanRuta = await json(betala, { token: b, handling: "betala" });
    expect(utanRuta.status).toBe(400);
    expect(await meddelande(utanRuta)).toBe(RUTA);
    const medRuta = await json(betala, { token: b, handling: "betala", direkt: true });
    expect(medRuta.status).toBe(400);
    expect(await meddelande(medRuta)).toBe("I testläget används knappen Simulera betalning.");
    const simuleraUtanRuta = await json(simulera, { token: b });
    expect(simuleraUtanRuta.status).toBe(400);
    expect(await meddelande(simuleraUtanRuta)).toBe(RUTA);
  });
  it("simulerad betalning skickar anmälan, och sedan går det inte att betala igen", async () => {
    const { b, sid } = await vantarBetalning();
    const svar = await (await json(simulera, { token: b, direkt: true })).json();
    expect(svar.ok).toBe(true);
    const vy = await (await json(betala, { token: b })).json();
    expect(vy).toMatchObject({ betald: true, kanBetala: false });
    // Betalningstoken ligger hos Stripe (återvändsadresserna) och får inte ge tillgång till ärendesidan.
    expect(vy).not.toHaveProperty("sidaLank");
    expect(JSON.stringify(vy)).not.toContain("/arende#");
    expect((await (await json(sida, { token: sid })).json()).status).toBe("skickad");
    expect((await json(betala, { token: b, handling: "betala", direkt: true })).status).toBe(409);
  });
  it("länken har gått ut efter sista betalningsdag", async () => {
    const { b } = await vantarBetalning();
    vi.useFakeTimers({ now: Date.now() + 16 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    expect(await (await json(betala, { token: b })).json()).toMatchObject({ kanBetala: false, betald: false });
    expect((await json(simulera, { token: b, direkt: true })).status).toBe(410);
  });
  it("hela vägen: betalt, åtgärdat, krav, ja med lägre belopp och återbetalning av mellanskillnaden", async () => {
    const { b, g, sid } = await vantarBetalning();
    await json(simulera, { token: b, direkt: true });
    // Tio dagar senare är bristen åtgärdad.
    vi.useFakeTimers({ now: Date.now() + 10 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    const idag = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
    const kund = await (await json(sida, { token: sid, handling: "atgardad", datum: idag })).json();
    expect(kund).toMatchObject({ status: "atgardad", kravStatus: "vantar_granskning", kanBegaraKrav: false });
    let vy = await (await json(granska, { token: g })).json();
    // Buller 10–35 %, 9 000 kr, 10 dagar: 300–1 050 kr.
    expect(vy.kravGranser).toEqual({ min: 300, max: 1050 });
    expect((await json(granska, { token: g, handling: "krav", belopp: "1051" })).status).toBe(400);
    vy = await (await json(granska, { token: g, handling: "krav", belopp: "1050" })).json();
    expect(vy).toMatchObject({ kravStatus: "skickat", kravBelopp: 1050 });
    vy = await (await json(granska, { token: g, handling: "utfall", utfall: "ja", belopp: "600" })).json();
    expect(vy).toMatchObject({ utfall: "ja", utfallBelopp: 600 });
    expect(vy.betalningar.map((r: { typ: string; belopp: number; orsak: string | null; status: string }) => [r.typ, r.belopp, r.orsak, r.status])).toEqual([
      ["betalning", 900, null, "klar"],
      ["aterbetalning", 300, "mellanskillnad", "klar"],
    ]);
    const meddelanden = (await (await json(sida, { token: sid })).json()).meddelanden.map((m: { typ: string }) => m.typ);
    expect(meddelanden).toEqual(["anmalan", "krav"]);
  });
  it("kunden kan begära krav för tiden hittills när bristen finns kvar", async () => {
    const { b, sid } = await vantarBetalning();
    await json(simulera, { token: b, direkt: true });
    // Samma dag som anmälan: inget att kräva än.
    expect((await (await json(sida, { token: sid })).json()).kanBegaraKrav).toBe(false);
    expect((await json(sida, { token: sid, handling: "krav" })).status).toBe(409);
    vi.useFakeTimers({ now: Date.now() + 5 * 24 * 60 * 60 * 1000, toFake: ["Date"] });
    expect((await (await json(sida, { token: sid })).json()).kanBegaraKrav).toBe(true);
    const efter = await (await json(sida, { token: sid, handling: "krav" })).json();
    expect(efter).toMatchObject({ kravStatus: "vantar_granskning", kanBegaraKrav: false });
    expect((await json(sida, { token: sid, handling: "krav" })).status).toBe(409);
  });
  it("åtgärdat samma dag som anmälan: ägaren avgör, och kan betala tillbaka allt", async () => {
    const { b, g, sid } = await vantarBetalning();
    await json(simulera, { token: b, direkt: true });
    const idag = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(new Date());
    const kund = await (await json(sida, { token: sid, handling: "atgardad", datum: idag })).json();
    expect(kund).toMatchObject({ status: "atgardad", kravStatus: "vantar_granskning" });
    let vy = await (await json(granska, { token: g })).json();
    // 0 dagar: inget krav kan skickas, ingen automatisk återbetalning.
    expect(vy.kravGranser).toEqual({ min: 1, max: 0 });
    expect(vy.betalningar.map((r: { typ: string }) => r.typ)).toEqual(["betalning"]);
    expect((await json(granska, { token: g, handling: "krav", belopp: "1" })).status).toBe(409);
    vy = await (await json(granska, { token: g, handling: "allt_tillbaka" })).json();
    expect(vy.status).toBe("avbruten");
    expect(vy.betalningar.map((r: { typ: string; belopp: number; orsak: string | null }) => [r.typ, r.belopp, r.orsak])).toEqual([
      ["betalning", 900, null],
      ["aterbetalning", 900, "manuell"],
    ]);
  });
});

/** Skarpt läge med låtsas-Stripe som loggar anropen, och ett ärende i minnet som väntar på betalning. */
async function skarpt(over: Partial<Arende> = {}, felPa?: (a: StripeAnrop) => boolean) {
  const logg: StripeAnrop[] = [];
  const t = testTjanster({ betalning: testBetalning(logg, felPa) });
  const a = exempelArende({ status: "vantar_betalning", pris: 900, prisSatt: "2026-12-01", betalaSenast: "2099-12-31", ...over });
  await t.lagring.skapa(a);
  overstyr.tjanster = t;
  return { t, a, logg, token: betalaToken(a.kortId, t.lankHemlighet) };
}

describe("betalningssidan med Stripe (skarpt läge)", () => {
  it("startar Checkout med priset från databasen, även om webbläsaren skickar ett annat belopp", async () => {
    const { a, logg, token } = await skarpt();
    const svar = await json(betala, { token, handling: "betala", direkt: true, belopp: 1, pris: 1 });
    expect(svar.status).toBe(200);
    expect(await svar.json()).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_test_1" });
    expect(logg).toEqual([
      {
        typ: "session",
        in_: {
          arendeId: a.id,
          kortId: a.kortId,
          belopp: 900,
          epost: a.kundEpost,
          lyckadUrl: `${brand.url}/betala?betald=1#${token}`,
          avbrytUrl: `${brand.url}/betala#${token}`,
        },
      },
    ]);
  });
  it("lyckadUrl byggs av den kanoniska betalningstoken, inte av det webbläsaren skickade", async () => {
    const { logg, token } = await skarpt();
    // Allt efter signaturen ignoreras av tokenläsaren, men får inte följa med in i Stripes återvändsadress.
    const svar = await json(betala, { token: `${token}.ignorerat`, handling: "betala", direkt: true });
    expect(svar.status).toBe(200);
    expect(logg).toHaveLength(1);
    expect(logg[0].typ === "session" && logg[0].in_.lyckadUrl).toBe(`${brand.url}/betala?betald=1#${token}`);
  });
  it("svarar 502 med ett lugnt meddelande när Stripe misslyckas, och loggar felet", async () => {
    const fellogg = vi.spyOn(console, "error").mockImplementation(() => {});
    const { logg, token } = await skarpt({}, (anrop) => anrop.typ === "session");
    const svar = await json(betala, { token, handling: "betala", direkt: true });
    expect(svar.status).toBe(502);
    expect(await meddelande(svar)).toBe("Betalningen kunde inte startas just nu. Försök igen om en stund.");
    expect(logg).toEqual([]);
    expect(fellogg).toHaveBeenCalledTimes(1);
  });
  it("startar inte Stripe utan ikryssad ruta", async () => {
    const { logg, token } = await skarpt();
    for (const direkt of [undefined, false, "true", 1]) {
      const svar = await json(betala, { token, handling: "betala", direkt });
      expect(svar.status).toBe(400);
      expect(await meddelande(svar)).toBe(RUTA);
    }
    expect(logg).toEqual([]);
  });
  it("startar inte Stripe för ett ärende som redan är betalt", async () => {
    const { logg, token } = await skarpt({ status: "skickad", betald: "2026-12-01T12:00:00.000Z" });
    const svar = await json(betala, { token, handling: "betala", direkt: true });
    expect(svar.status).toBe(409);
    expect(await meddelande(svar)).toBe("Ärendet är redan betalt.");
    expect(logg).toEqual([]);
  });
  it.each([
    ["sista betalningsdag har passerat", { betalaSenast: "2020-01-01" }],
    ["ärendet är avbrutet", { status: "avbruten" as const }],
  ])("startar inte Stripe när %s", async (_namn, over) => {
    const { logg, token } = await skarpt(over);
    const svar = await json(betala, { token, handling: "betala", direkt: true });
    expect(svar.status).toBe(410);
    expect(await meddelande(svar)).toBe("Länken har gått ut och ärendet är stängt.");
    expect(logg).toEqual([]);
  });
  it("sid- och granskningstoken startar ingen betalning", async () => {
    const { a, t, logg } = await skarpt();
    for (const token of [granskaToken(a.kortId, t.lankHemlighet), sidaToken(a.kortId, t.lankHemlighet)]) {
      expect((await json(betala, { token, handling: "betala", direkt: true })).status).toBe(404);
    }
    expect(logg).toEqual([]);
  });
  it("svarar 503 när betalning är av, i alla lägen", async () => {
    for (const tjanster of [testTjanster({ betalning: null }), testTjanster({ lage: "test", betalning: null }), { lage: "av" as const }]) {
      overstyr.tjanster = tjanster;
      const svar = await json(betala, { token: "abcde23456.x" });
      expect(svar.status).toBe(503);
      expect(await meddelande(svar)).toBe("Den här tjänsten är inte igång än.");
    }
  });
});

describe("simulerad betalning är bara till för testläget", () => {
  it("finns inte i skarpt läge, och ingenting registreras", async () => {
    const { a, t, token } = await skarpt();
    const svar = await json(simulera, { token, direkt: true });
    expect(svar.status).toBe(404);
    expect(await t.lagring.betalningar(a.id)).toEqual([]);
    expect((await t.lagring.hamtaViaId(a.id))?.betald).toBeFalsy();
  });
  it("finns inte i testläge när betalning är av, och ingenting registreras", async () => {
    const t = testTjanster({ lage: "test", betalning: null });
    const a = exempelArende({ status: "vantar_betalning", pris: 900, prisSatt: "2026-12-01", betalaSenast: "2099-12-31" });
    await t.lagring.skapa(a);
    overstyr.tjanster = t;
    const svar = await json(simulera, { token: betalaToken(a.kortId, t.lankHemlighet), direkt: true });
    expect(svar.status).toBe(404);
    expect(await t.lagring.betalningar(a.id)).toEqual([]);
    expect((await t.lagring.hamtaViaId(a.id))?.betald).toBeFalsy();
  });
  it("finns inte när tjänsten är avstängd", async () => {
    overstyr.tjanster = { lage: "av" };
    expect((await json(simulera, { token: "abcde23456.x", direkt: true })).status).toBe(404);
  });
});
