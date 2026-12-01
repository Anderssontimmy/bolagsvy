import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as bekrafta } from "@/app/api/arende/bekrafta/route";
import { POST as granska } from "@/app/api/arende/granska/route";
import { POST as skapa } from "@/app/api/arende/route";
import { POST as sida } from "@/app/api/arende/sida/route";
import { ANMALAN } from "@/lib/arende/testdata";
import { UPPDRAG_MED_KRAV_VERSION } from "@/lib/arende/validering";
import { POST as betala } from "./route";
import { POST as simulera } from "./simulera/route";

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

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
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
    expect((await json(betala, { token: b, handling: "betala" })).status).toBe(400);
    expect((await json(betala, { token: b, handling: "betala", direkt: true })).status).toBe(400);
    expect((await json(simulera, { token: b })).status).toBe(400);
  });
  it("simulerad betalning skickar anmälan, och sedan går det inte att betala igen", async () => {
    const { b, sid } = await vantarBetalning();
    const svar = await (await json(simulera, { token: b, direkt: true })).json();
    expect(svar.ok).toBe(true);
    const vy = await (await json(betala, { token: b })).json();
    expect(vy).toMatchObject({ betald: true, kanBetala: false });
    expect(vy.sidaLank).toMatch(/\/arende#/);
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
