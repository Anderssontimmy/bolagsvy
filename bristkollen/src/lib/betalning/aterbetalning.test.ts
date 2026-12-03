import { describe, expect, it } from "vitest";
import type { Mejl } from "@/lib/epost";
import type { Betalningsrad } from "@/lib/arende/lagring";
import { exempelArende, falskEpost, testBetalning, testTjanster } from "@/lib/arende/testdata";
import { aterbetala, kvarAttAterbetala, skickaAterbetalning } from "./aterbetalning";
import type { StripeAnrop, StripeKlient } from "./stripe";

const BAS = "https://halvhyra.se";
const a = exempelArende({ status: "skickad", pris: 900, betald: "2026-12-02T10:00:00.000Z" });
const rad = (over: Partial<Betalningsrad>): Betalningsrad => ({
  id: "x", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 900, orsak: null, stripeId: "cs_1",
  // Tidigare än "nu", så att nya återbetalningsrader sorteras efter betalningen.
  stripeBetalning: "pi_1", status: "klar", skapad: "2026-11-01T10:00:00.000Z", uppdaterad: "2026-11-01T10:00:00.000Z", ...over,
});

describe("kvarAttAterbetala", () => {
  it("är betalt minus det som redan betalats tillbaka, utan dubbelbetalningar", () => {
    expect(kvarAttAterbetala([rad({})])).toBe(900);
    expect(kvarAttAterbetala([rad({}), rad({ id: "r", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: null })])).toBe(600);
    expect(kvarAttAterbetala([rad({}), rad({ id: "d", orsak: "dubbel", stripeId: "cs_2" }), rad({ id: "rd", typ: "aterbetalning", orsak: "dubbel", stripeId: null })])).toBe(900);
    expect(kvarAttAterbetala([rad({}), rad({ id: "r", typ: "aterbetalning", belopp: 900, orsak: "nej", stripeId: null, status: "misslyckad" })])).toBe(0);
  });
});

async function med(rader: Betalningsrad[], felPa?: (x: StripeAnrop) => boolean, redanGjorda?: Map<string, string>) {
  const logg: StripeAnrop[] = [];
  const skickat: Mejl[] = [];
  const t = testTjanster({ epost: falskEpost(skickat), betalning: testBetalning(logg, felPa, redanGjorda), granskareEpost: "agare@exempel.se" });
  await t.lagring.skapa(a);
  for (const r of rader) await t.lagring.laggTillBetalning(r);
  return { t, logg, skickat };
}

describe("aterbetala", () => {
  it("betalar tillbaka resten, loggar raden och mejlar kunden", async () => {
    const { t, logg, skickat } = await med([rad({})]);
    const r = await aterbetala(t, a, { orsak: "nej", belopp: "resten" }, BAS);
    expect(r).toMatchObject({ typ: "aterbetalning", belopp: 900, orsak: "nej", status: "klar", stripeBetalning: "pi_1" });
    expect(logg).toEqual([{ typ: "aterbetalning", in_: { betalning: "pi_1", belopp: 900, nyckel: `aterbetalning-${r!.id}` } }]);
    expect((await t.lagring.betalningar(a.id)).map((b) => [b.typ, b.status])).toEqual([["betalning", "klar"], ["aterbetalning", "klar"]]);
    expect(skickat).toHaveLength(1);
    expect(skickat[0]).toMatchObject({ till: [a.kundEpost], amne: "Vi betalar tillbaka 900 kr" });
  });
  it("betalar aldrig tillbaka mer än det som finns kvar", async () => {
    const { t, logg } = await med([rad({}), rad({ id: "r1", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: "re_1" })]);
    expect((await aterbetala(t, a, { orsak: "manuell", belopp: 5000 }, BAS))?.belopp).toBe(600);
    expect(await aterbetala(t, a, { orsak: "utgatt", belopp: "resten" }, BAS)).toBeNull();
    expect(logg).toHaveLength(1);
  });
  it("gör ingenting utan betalning, eller när betalning är av och ärendet inte är betalt", async () => {
    const { t, logg } = await med([]);
    expect(await aterbetala(t, a, { orsak: "nej", belopp: "resten" }, BAS)).toBeNull();
    expect(await aterbetala({ ...t, betalning: null }, { ...a, betald: null }, { orsak: "nej", belopp: "resten" }, BAS)).toBeNull();
    expect(logg).toEqual([]);
  });
  it("kastar när betalning är av men ärendet är betalt, så att inget besked sparas utan återbetalning", async () => {
    const { t, logg } = await med([rad({})]);
    await expect(aterbetala({ ...t, betalning: null }, a, { orsak: "nej", belopp: "resten" }, BAS)).rejects.toThrow(
      "Betalning är avstängd men ärendet är betalt",
    );
    expect(logg).toEqual([]);
    expect((await t.lagring.betalningar(a.id)).filter((b) => b.typ === "aterbetalning")).toEqual([]);
  });
  it("misslyckas Stripe: raden blir misslyckad och ägaren får ett mejl", async () => {
    const { t, skickat } = await med([rad({})], (x) => x.typ === "aterbetalning");
    const r = await aterbetala(t, a, { orsak: "nej", belopp: "resten" }, BAS);
    expect(r?.status).toBe("misslyckad");
    expect((await t.lagring.misslyckadeAterbetalningar()).map((b) => b.id)).toEqual([r!.id]);
    expect(skickat.map((m) => m.till[0])).toEqual(["agare@exempel.se"]);
    expect(skickat[0].text).toContain(`${BAS}/granska#`);
  });
  // En Stripe som avvisar återbetalningen för gott, med Stripes felkod i meddelandet.
  const avvisar = (kod: string): StripeKlient => ({
    async skapaSession() {
      throw new Error("oväntat");
    },
    async hittaAterbetalning() {
      return null;
    },
    async aterbetala() {
      throw new Error(`Stripe svarade 400 (${kod})`);
    },
  });
  it.each(["charge_already_refunded", "amount_too_large", "charge_disputed", "resource_missing"])(
    "Stripe avvisar för gott (%s): ägaren mejlas, raden blir stoppad och nattjobbet tar inte med raden",
    async (kod) => {
      const { t, skickat } = await med([rad({})]);
      const tt = { ...t, betalning: { ...testBetalning(), stripe: avvisar(kod) } };
      const r = await aterbetala(tt, a, { orsak: "nej", belopp: "resten" }, BAS);
      expect(r?.status).toBe("stoppad");
      expect((await t.lagring.betalningar(a.id)).find((b) => b.id === r!.id)?.status).toBe("stoppad");
      expect(await t.lagring.misslyckadeAterbetalningar()).toEqual([]);
      expect(await t.lagring.misslyckadeAterbetalningar("2999-01-01T00:00:00.000Z")).toEqual([]);
      expect(skickat).toHaveLength(1);
      expect(skickat[0].till).toEqual(["agare@exempel.se"]);
      expect(skickat[0].text).toContain("Vi försöker inte igen");
      expect(skickat[0].text).not.toContain("Vi försöker igen i morgon");
      // Eget nyckelnamn utan datum: mejlet om en stoppad återbetalning kan aldrig skickas två gånger.
      expect(skickat[0].idempotensnyckel).toBe(`aterbetalning-stoppad-${r!.id}`);
    },
  );
  it("Stripe avvisar för gott men ägarens mejl går inte iväg: raden blir misslyckad, och stoppas först när mejlet gått fram", async () => {
    const { t, skickat } = await med([rad({})]);
    const trasigtMejl = { ...t, epost: falskEpost([], () => true), betalning: { ...testBetalning(), stripe: avvisar("charge_already_refunded") } };
    const r = await aterbetala(trasigtMejl, a, { orsak: "nej", belopp: "resten" }, BAS);
    expect(r?.status).toBe("misslyckad");
    const [kvar] = await t.lagring.misslyckadeAterbetalningar();
    expect(kvar).toMatchObject({ id: r!.id, status: "misslyckad" });
    // Nästa natt: Stripe avvisar igen, mejlet går fram, och först då stoppas raden.
    const fungerandeMejl = { ...t, betalning: { ...testBetalning(), stripe: avvisar("charge_already_refunded") } };
    expect((await skickaAterbetalning(fungerandeMejl, a, kvar, BAS, true)).status).toBe("stoppad");
    expect(skickat).toHaveLength(1);
    expect(skickat[0].text).toContain("Vi försöker inte igen");
    expect(skickat[0].idempotensnyckel).toBe(`aterbetalning-stoppad-${r!.id}`);
    expect(await t.lagring.misslyckadeAterbetalningar()).toEqual([]);
  });
  it("ett fel som kan lösa sig (inte avvisat för gott) lämnar raden misslyckad och mejlar att vi försöker igen", async () => {
    const { t, skickat } = await med([rad({})], (x) => x.typ === "aterbetalning");
    const r = await aterbetala(t, a, { orsak: "nej", belopp: "resten" }, BAS);
    expect(r?.status).toBe("misslyckad");
    expect(skickat[0].text).toContain("Vi försöker igen i morgon");
    // Ett fel som kan lösa sig mejlas högst en gång per dag.
    expect(skickat[0].idempotensnyckel).toMatch(new RegExp(`^aterbetalning-fel-${r!.id}-\\d{4}-\\d{2}-\\d{2}$`));
  });
  it("ett nytt försök använder radens nyckel och en ny försöksnyckel", async () => {
    const { t, logg } = await med([rad({}), rad({ id: "r9", typ: "aterbetalning", belopp: 900, orsak: "nej", stripeId: null, status: "misslyckad" })]);
    const [misslyckad] = await t.lagring.misslyckadeAterbetalningar();
    expect((await skickaAterbetalning(t, a, misslyckad, BAS, true)).status).toBe("klar");
    expect(logg[0]).toMatchObject({ in_: { nyckel: "aterbetalning-r9", forsok: misslyckad.uppdaterad } });
    expect(await t.lagring.misslyckadeAterbetalningar()).toEqual([]);
  });
  it("ett nytt försök som hittar återbetalningen hos Stripe skapar ingen ny", async () => {
    const { t, logg } = await med(
      [rad({}), rad({ id: "r9", typ: "aterbetalning", belopp: 900, orsak: "nej", stripeId: null, status: "misslyckad" })],
      undefined,
      new Map([["aterbetalning-r9", "re_gammal"]]),
    );
    const [misslyckad] = await t.lagring.misslyckadeAterbetalningar();
    expect(await skickaAterbetalning(t, a, misslyckad, BAS, true)).toMatchObject({ status: "klar", stripeId: "re_gammal" });
    expect(logg).toEqual([]);
  });
  it("en dubblett vars rad är misslyckad skickas nu, efter en sökning hos Stripe, utan att en ny rad skapas", async () => {
    const { t, logg } = await med([
      rad({}),
      rad({ id: "r7", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: null, status: "misslyckad" }),
    ]);
    const r = await aterbetala(t, a, { orsak: "mellanskillnad", belopp: 300 }, BAS);
    expect(r).toMatchObject({ id: "r7", status: "klar" });
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { nyckel: "aterbetalning-r7", belopp: 300, forsok: rad({}).uppdaterad } }]);
    expect((await t.lagring.betalningar(a.id)).filter((b) => b.typ === "aterbetalning")).toHaveLength(1);
  });
  it("en dubblett som redan finns hos Stripe skickas inte en gång till", async () => {
    const { t, logg } = await med(
      [rad({}), rad({ id: "r7", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: null, status: "misslyckad" })],
      undefined,
      new Map([["aterbetalning-r7", "re_gammal"]]),
    );
    expect(await aterbetala(t, a, { orsak: "mellanskillnad", belopp: 300 }, BAS)).toMatchObject({ id: "r7", status: "klar", stripeId: "re_gammal" });
    expect(logg).toEqual([]);
  });
  it("en dubblett vars rad väntar (kan vara på väg i ett annat anrop) skickas inte, den tas av nattjobbet", async () => {
    const { t, logg } = await med([
      rad({}),
      rad({ id: "r7", typ: "aterbetalning", belopp: 300, orsak: "mellanskillnad", stripeId: null, status: "vantar" }),
    ]);
    expect(await aterbetala(t, a, { orsak: "mellanskillnad", belopp: 300 }, BAS)).toBeNull();
    expect(logg).toEqual([]);
    expect((await t.lagring.betalningar(a.id)).filter((b) => b.typ === "aterbetalning")).toMatchObject([{ id: "r7", status: "vantar" }]);
  });
  it("två anrop samtidigt (dubbelklick): bara ett når Stripe, även när Stripe är långsamt", async () => {
    const anrop: string[] = [];
    let slapp!: () => void;
    const vantan = new Promise<void>((klart) => (slapp = klart));
    const stripe: StripeKlient = {
      async skapaSession() {
        throw new Error("oväntat");
      },
      async hittaAterbetalning() {
        return null;
      },
      async aterbetala(in_) {
        anrop.push(in_.nyckel);
        await vantan;
        return { id: "re_1", status: "succeeded" };
      },
    };
    const { t } = await med([rad({})]);
    const tt = { ...t, betalning: { ...testBetalning(), stripe } };
    const forsta = aterbetala(tt, a, { orsak: "mellanskillnad", belopp: 300 }, BAS);
    await new Promise((klart) => setTimeout(klart, 0)); // släpp fram allt som kan köras, tills första anropet väntar på Stripe
    expect(anrop).toHaveLength(1);
    const andra = aterbetala(tt, a, { orsak: "mellanskillnad", belopp: 300 }, BAS);
    await new Promise((klart) => setTimeout(klart, 0));
    slapp();
    const [r1, r2] = await Promise.all([forsta, andra]);
    expect(r2).toBeNull();
    expect(r1).toMatchObject({ status: "klar", stripeId: "re_1" });
    expect(anrop).toHaveLength(1);
    expect((await t.lagring.betalningar(a.id)).filter((b) => b.typ === "aterbetalning")).toHaveLength(1);
  });
  it("Stripe lyckas men raden kan inte sparas som klar: felet kastas, raden förblir väntande och ägaren mejlas inte", async () => {
    const redan = new Map<string, string>();
    const { t, logg, skickat } = await med(
      [rad({}), rad({ id: "r9", typ: "aterbetalning", belopp: 900, orsak: "nej", stripeId: null, status: "vantar" })],
      undefined,
      redan,
    );
    const trasig = {
      ...t,
      lagring: {
        ...t.lagring,
        uppdateraBetalning: async (id: string, andring: Partial<Betalningsrad>) => {
          if (andring.status === "klar") throw new Error("Supabase svarade 503");
          return t.lagring.uppdateraBetalning(id, andring);
        },
      },
    };
    const vantande = (await t.lagring.betalningar(a.id)).find((b) => b.id === "r9")!;
    await expect(skickaAterbetalning(trasig, a, vantande, BAS)).rejects.toThrow("503");
    expect(logg).toHaveLength(1);
    expect((await t.lagring.betalningar(a.id)).find((b) => b.id === "r9")?.status).toBe("vantar");
    expect(skickat).toEqual([]);
    // Nattjobbet: sökningen hos Stripe hittar återbetalningen, så ingen ny görs, och raden blir klar.
    expect(await skickaAterbetalning(t, a, vantande, BAS, true)).toMatchObject({ status: "klar", stripeId: "re_test_1" });
    expect(logg).toHaveLength(1);
  });
  it("dubbelbetalning: betalar tillbaka just den betalningen", async () => {
    const { t, logg } = await med([rad({})]);
    const r = await aterbetala(t, a, { orsak: "dubbel", belopp: 900, betalningsId: "pi_2" }, BAS);
    expect(r).toMatchObject({ orsak: "dubbel", belopp: 900, stripeBetalning: "pi_2" });
    expect(logg[0]).toMatchObject({ in_: { betalning: "pi_2", belopp: 900 } });
  });
});
