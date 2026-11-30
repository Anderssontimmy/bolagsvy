import { describe, expect, it } from "vitest";
import type { Mejl } from "@/lib/epost";
import { exempelArende, falskEpost, testBetalning, testTjanster } from "@/lib/arende/testdata";
import { taEmotBetalning } from "./betalning";
import type { StripeAnrop } from "./stripe";

const BAS = "https://halvhyra.se";
const vantar = () => exempelArende({ status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2026-12-15" });
const BETALNING = { sessionId: "cs_1", betalningsId: "pi_1", belopp: 600 };

async function med(a = vantar(), felPa?: (m: Mejl) => boolean) {
  const skickat: Mejl[] = [];
  const logg: StripeAnrop[] = [];
  const t = testTjanster({ epost: falskEpost(skickat, felPa), betalning: testBetalning(logg) });
  await t.lagring.skapa(a);
  return { t, a, skickat, logg };
}

describe("taEmotBetalning", () => {
  it("registrerar betalningen och skickar anmälan med kvitto till kunden", async () => {
    const { t, a, skickat } = await med();
    expect(await taEmotBetalning(t, a, BETALNING, BAS)).toBe("ny");
    const efter = await t.lagring.hamtaViaId(a.id);
    expect(efter?.status).toBe("skickad");
    expect(efter?.betald).toBeTruthy();
    expect(await t.lagring.betalningar(a.id)).toMatchObject([{ typ: "betalning", belopp: 600, orsak: null, stripeId: "cs_1", stripeBetalning: "pi_1", status: "klar" }]);
    expect(skickat[0]).toMatchObject({ till: [a.hyresvardEpost], idempotensnyckel: `anmalan-${a.id}` });
    expect(skickat[1].text).toContain("Kvitto");
    expect(skickat[1].text).toContain("TK innovations, Eskilstuna");
  });
  it("samma händelse två gånger gör ingenting andra gången", async () => {
    const { t, a, skickat } = await med();
    await taEmotBetalning(t, a, BETALNING, BAS);
    const efter = (await t.lagring.hamtaViaId(a.id))!;
    expect(await taEmotBetalning(t, efter, BETALNING, BAS)).toBe("redan");
    expect(skickat).toHaveLength(2);
  });
  it("en andra betalning för samma ärende betalas tillbaka direkt", async () => {
    const { t, a, logg } = await med();
    await taEmotBetalning(t, a, BETALNING, BAS);
    const efter = (await t.lagring.hamtaViaId(a.id))!;
    expect(await taEmotBetalning(t, efter, { sessionId: "cs_2", betalningsId: "pi_2", belopp: 600 }, BAS)).toBe("dubbel");
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_2", belopp: 600 } }]);
    const rader = await t.lagring.betalningar(a.id);
    expect(rader.map((r) => [r.typ, r.orsak])).toEqual([["betalning", null], ["betalning", "dubbel"], ["aterbetalning", "dubbel"]]);
  });
  it("betalningen sparas även om anmälan inte går iväg, och nästa försök skickar den", async () => {
    let fel = true;
    const { t, a, skickat } = await med(vantar(), (m) => fel && m.idempotensnyckel.startsWith("anmalan"));
    await expect(taEmotBetalning(t, a, BETALNING, BAS)).rejects.toThrow();
    const mellan = (await t.lagring.hamtaViaId(a.id))!;
    expect(mellan.status).toBe("vantar_betalning");
    expect(mellan.betald).toBeTruthy();
    fel = false;
    expect(await taEmotBetalning(t, mellan, BETALNING, BAS)).toBe("redan");
    expect((await t.lagring.hamtaViaId(a.id))?.status).toBe("skickad");
    expect(skickat.some((m) => m.idempotensnyckel === `anmalan-${a.id}`)).toBe(true);
  });
  it("godtar en betalning som kommer efter att ärendet stängts", async () => {
    const { t, a } = await med({ ...vantar(), status: "obetald" });
    expect(await taEmotBetalning(t, a, BETALNING, BAS)).toBe("ny");
    expect((await t.lagring.hamtaViaId(a.id))?.status).toBe("skickad");
  });
});
