import { describe, expect, it } from "vitest";
import type { Mejl } from "@/lib/epost";
import type { Betalningsrad } from "@/lib/arende/lagring";
import type { Arende } from "@/lib/arende/status";
import { exempelArende, falskEpost, testBetalning, testTjanster } from "@/lib/arende/testdata";
import { kvarAttAterbetala } from "./aterbetalning";
import { taEmotBetalning } from "./betalning";
import type { StripeAnrop } from "./stripe";

const BAS = "https://halvhyra.se";
const vantar = () => exempelArende({ status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2026-12-15" });
const BETALNING = { sessionId: "cs_1", betalningsId: "pi_1", belopp: 600 };
const vanta = (ms: number) => new Promise((klart) => setTimeout(klart, ms));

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
  it("betalningen finns men betald kunde inte sparas: nästa försök med samma session sätter betald och skickar anmälan", async () => {
    const { t: t0, a, skickat } = await med();
    let fel = true;
    const t = {
      ...t0,
      lagring: {
        ...t0.lagring,
        uppdatera: async (id: string, andring: Partial<Arende>) => {
          if (fel && "betald" in andring) throw new Error("Supabase svarade 503");
          return t0.lagring.uppdatera(id, andring);
        },
      },
    };
    await expect(taEmotBetalning(t, a, BETALNING, BAS)).rejects.toThrow("503");
    const mellan = (await t.lagring.hamtaViaId(a.id))!;
    expect(mellan).toMatchObject({ status: "vantar_betalning", betald: null });
    expect(skickat).toEqual([]);
    fel = false;
    expect(await taEmotBetalning(t, mellan, BETALNING, BAS)).toBe("redan");
    const efter = (await t.lagring.hamtaViaId(a.id))!;
    expect(efter.status).toBe("skickad");
    expect(efter.betald).toBe((await t.lagring.betalningar(a.id))[0].skapad);
    expect(skickat.filter((m) => m.idempotensnyckel === `anmalan-${a.id}`)).toHaveLength(1);
  });
  it("samma webhook två gånger samtidigt: en registrering och en anmälan", async () => {
    const { t, a, skickat } = await med();
    const svar = await Promise.all([taEmotBetalning(t, a, BETALNING, BAS), taEmotBetalning(t, a, BETALNING, BAS)]);
    expect(svar.sort()).toEqual(["ny", "redan"]);
    expect((await t.lagring.betalningar(a.id)).filter((r) => r.typ === "betalning")).toHaveLength(1);
    expect(skickat.filter((m) => m.till[0] === a.hyresvardEpost)).toHaveLength(1);
  });
  it("två sessioner på samma obetalda ärende (gammal kopia): den andra betalas tillbaka mot sin egen betalning", async () => {
    const { t, a, logg } = await med();
    expect(await taEmotBetalning(t, a, BETALNING, BAS)).toBe("ny");
    // Andra webhooken har läst ärendet innan det första hann sparas: betald är fortfarande null.
    expect(await taEmotBetalning(t, a, { sessionId: "cs_2", betalningsId: "pi_2", belopp: 600 }, BAS)).toBe("dubbel");
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_2", belopp: 600 } }]);
    const rader = await t.lagring.betalningar(a.id);
    expect(rader.map((r) => [r.typ, r.orsak, r.stripeBetalning])).toEqual([
      ["betalning", null, "pi_1"],
      ["betalning", "dubbel", "pi_2"],
      ["aterbetalning", "dubbel", "pi_2"],
    ]);
    expect(kvarAttAterbetala(rader)).toBe(600);
    expect((await t.lagring.hamtaViaId(a.id))?.status).toBe("skickad");
  });
  it("två sessioner samtidigt: en blir ärendets betalning, den andra betalas tillbaka", async () => {
    const { t, a, logg } = await med();
    const svar = await Promise.all([
      taEmotBetalning(t, a, BETALNING, BAS),
      taEmotBetalning(t, a, { sessionId: "cs_2", betalningsId: "pi_2", belopp: 600 }, BAS),
    ]);
    expect(svar.sort()).toEqual(["dubbel", "ny"]);
    expect(logg.filter((x) => x.typ === "aterbetalning")).toHaveLength(1);
    expect((await t.lagring.betalningar(a.id)).filter((r) => r.typ === "betalning" && r.orsak === null)).toHaveLength(1);
  });
  it("samma session samtidigt: första anropet får fel när betald sparas, det andra (dubbletten) räddar betalningen", async () => {
    const { t: t0, a, skickat } = await med();
    // A: raden sparas direkt men betald misslyckas efter en paus. B läste raderna före A:s rad och försöker spara efter.
    const tA = {
      ...t0,
      lagring: {
        ...t0.lagring,
        uppdatera: async (id: string, andring: Partial<Arende>) => {
          await vanta(30);
          if ("betald" in andring) throw new Error("Supabase svarade 503");
          return t0.lagring.uppdatera(id, andring);
        },
      },
    };
    const tB = {
      ...t0,
      lagring: {
        ...t0.lagring,
        laggTillBetalning: async (rad: Betalningsrad) => {
          await vanta(10);
          return t0.lagring.laggTillBetalning(rad);
        },
      },
    };
    const [ra, rb] = await Promise.allSettled([taEmotBetalning(tA, a, BETALNING, BAS), taEmotBetalning(tB, a, BETALNING, BAS)]);
    expect(ra.status).toBe("rejected");
    expect(rb).toMatchObject({ status: "fulfilled", value: "redan" });
    const efter = (await t0.lagring.hamtaViaId(a.id))!;
    expect(efter.status).toBe("skickad");
    expect(efter.betald).toBe((await t0.lagring.betalningar(a.id))[0].skapad);
    expect((await t0.lagring.betalningar(a.id)).filter((r) => r.typ === "betalning")).toHaveLength(1);
    expect(skickat.filter((m) => m.idempotensnyckel === `anmalan-${a.id}`)).toHaveLength(1);
  });
  it("samma dubbelbetalning samtidigt: första anropet får fel när återbetalningsraden sparas, dubbletten betalar tillbaka", async () => {
    const { t: t0, a, logg } = await med();
    await taEmotBetalning(t0, a, BETALNING, BAS);
    const betald = (await t0.lagring.hamtaViaId(a.id))!;
    const dubbel = { sessionId: "cs_2", betalningsId: "pi_2", belopp: 600 };
    const tA = {
      ...t0,
      lagring: {
        ...t0.lagring,
        laggTillBetalning: async (rad: Betalningsrad) => {
          if (rad.typ === "aterbetalning") {
            await vanta(30);
            throw new Error("Supabase svarade 503");
          }
          return t0.lagring.laggTillBetalning(rad);
        },
      },
    };
    const tB = {
      ...t0,
      lagring: {
        ...t0.lagring,
        laggTillBetalning: async (rad: Betalningsrad) => {
          if (rad.typ === "betalning") await vanta(10);
          return t0.lagring.laggTillBetalning(rad);
        },
      },
    };
    const [ra, rb] = await Promise.allSettled([taEmotBetalning(tA, betald, dubbel, BAS), taEmotBetalning(tB, betald, dubbel, BAS)]);
    expect(ra.status).toBe("rejected");
    expect(rb).toMatchObject({ status: "fulfilled", value: "redan" });
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_2", belopp: 600 } }]);
    expect((await t0.lagring.betalningar(a.id)).filter((r) => r.typ === "aterbetalning")).toMatchObject([{ orsak: "dubbel", stripeBetalning: "pi_2", status: "klar" }]);
  });
  it("dubbelbetalningen finns men återbetalningsraden kunde inte sparas: nästa försök betalar tillbaka en gång, därefter aldrig mer", async () => {
    const { t: t0, a, logg } = await med();
    await taEmotBetalning(t0, a, BETALNING, BAS);
    let fel = true;
    const t = {
      ...t0,
      lagring: {
        ...t0.lagring,
        laggTillBetalning: async (rad: Betalningsrad) => {
          if (fel && rad.typ === "aterbetalning") throw new Error("Supabase svarade 503");
          return t0.lagring.laggTillBetalning(rad);
        },
      },
    };
    const dubbel = { sessionId: "cs_2", betalningsId: "pi_2", belopp: 600 };
    const efter = (await t.lagring.hamtaViaId(a.id))!;
    await expect(taEmotBetalning(t, efter, dubbel, BAS)).rejects.toThrow("503");
    expect(logg).toEqual([]);
    fel = false;
    expect(await taEmotBetalning(t, efter, dubbel, BAS)).toBe("redan");
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_2", belopp: 600 } }]);
    expect(await taEmotBetalning(t, efter, dubbel, BAS)).toBe("redan");
    expect(logg).toHaveLength(1);
    expect((await t.lagring.betalningar(a.id)).filter((r) => r.typ === "aterbetalning")).toHaveLength(1);
  });
});
