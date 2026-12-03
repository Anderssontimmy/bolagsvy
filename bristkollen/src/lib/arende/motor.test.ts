import { describe, expect, it } from "vitest";
import { reservAi } from "@/lib/ai";
import type { StripeAnrop } from "@/lib/betalning/stripe";
import type { Mejl } from "@/lib/epost";
import { hantera, taEmotSvar } from "./motor";
import { exempelArende, falskEpost, testBetalning, testTjanster } from "./testdata";
import { UPPDRAG_MED_KRAV_VERSION } from "./validering";

const BAS = "https://halvhyra.se";
const BEKRAFTAD = { typ: "bekraftad" as const, nu: "2026-12-01T09:00:00.000Z", idag: "2026-12-01", granskning: false };

async function medFoto(t: ReturnType<typeof testTjanster>) {
  const a = exempelArende();
  await t.lagring.skapa(a);
  await t.filer.spara(`${a.id}/foto-1.jpg`, Buffer.from("jpg"), "image/jpeg");
  await t.lagring.laggTillBilaga({
    id: "b1", arendeId: a.id, meddelandeId: null, kalla: "kund", filnamn: "foto-1.jpg", mime: "image/jpeg",
    storlek: 3, sha256: "x", sokvag: `${a.id}/foto-1.jpg`, skapad: "2026-12-01T08:00:00.000Z",
  });
  return a;
}

describe("hantera", () => {
  it("skickar anmälan med foto, svarsadress och kopia, och sparar beviset", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat) });
    const a = await medFoto(t);
    const efter = await hantera(t, a, BEKRAFTAD, BAS);
    expect(efter?.status).toBe("skickad");
    const [anmalan, tillKund] = skickat;
    expect(anmalan).toMatchObject({
      fran: '"Anna Andersson via Halvhyra.se" <anmalan@halvhyra.se>',
      till: [a.hyresvardEpost],
      kopia: [a.kundEpost],
      svarTill: ["arende-abcde23456@svar.halvhyra.se"],
      amne: a.amne,
      text: a.brevtext,
      idempotensnyckel: `anmalan-${a.id}`,
    });
    expect(anmalan.bilagor).toEqual([{ filnamn: "foto-1.jpg", innehall: Buffer.from("jpg") }]);
    expect(tillKund.till).toEqual([a.kundEpost]);
    expect(tillKund.text).toContain(`${BAS}/arende#abcde23456.`);
    expect((await t.lagring.hamtaViaKortId(a.kortId))?.status).toBe("skickad");
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ riktning: "ut", typ: "anmalan", leverantorId: "e-1" }]);
  });
  it("sparar inget om anmälan inte kunde skickas", async () => {
    const t = testTjanster({ epost: falskEpost([], (m) => m.idempotensnyckel.startsWith("anmalan")) });
    const a = await medFoto(t);
    await expect(hantera(t, a, BEKRAFTAD, BAS)).rejects.toThrow();
    expect((await t.lagring.hamtaViaKortId(a.kortId))?.status).toBe("vantar_bekraftelse");
    expect(await t.lagring.meddelanden(a.id)).toEqual([]);
  });
  it("går vidare även om mejlet till kunden misslyckas", async () => {
    const a0 = exempelArende();
    const t = testTjanster({ epost: falskEpost([], (m) => m.till[0] === a0.kundEpost) });
    await t.lagring.skapa(a0);
    expect((await hantera(t, a0, BEKRAFTAD, BAS))?.status).toBe("skickad");
  });
  it("ger null för en händelse som inte är tillåten", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat) });
    const a = exempelArende();
    await t.lagring.skapa(a);
    expect(await hantera(t, a, { typ: "kundenSvarade", text: "Hej" }, BAS)).toBeNull();
    expect(skickat).toEqual([]);
  });
  it("skickar inget i testläge men sparar meddelandet", async () => {
    const t = testTjanster({ lage: "test", epost: null });
    const a = exempelArende();
    await t.lagring.skapa(a);
    await hantera(t, a, BEKRAFTAD, BAS);
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "anmalan", leverantorId: `test-anmalan-${a.id}` }]);
  });
});

describe("taEmotSvar", () => {
  const ai = { ...reservAi(), tolkaSvar: async () => ({ sammanfattning: "De kommer på torsdag.", kategori: "lovar_atgard" as const, fraga: "" }) };
  const skickatArende = () => exempelArende({ status: "skickad", skickad: BEKRAFTAD.nu, skickadDatum: BEKRAFTAD.idag, nastaPaminnelse: "2026-12-08" });
  const svar = { leverantorId: "r1", fran: "felanmalan@exempelbostader.se", amne: "Sv: Anmälan", text: "Vi kommer på torsdag.", franHyresvard: true };

  it("sparar svaret med tolkning och bilaga, och mejlar kunden", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), ai });
    const a = skickatArende();
    await t.lagring.skapa(a);
    const r = await taEmotSvar(t, a, { ...svar, bilagor: [{ filnamn: "Tid bokad.pdf", typ: "application/pdf", data: Buffer.from("pdf") }] }, BAS);
    expect(r).toBe("ny");
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([
      { riktning: "in", typ: "hyresvardssvar", aiSammanfattning: "De kommer på torsdag.", aiKategori: "lovar_atgard" },
    ]);
    expect(await t.lagring.bilagor(a.id)).toMatchObject([{ kalla: "hyresvard", filnamn: "Tid bokad.pdf", mime: "application/pdf" }]);
    expect((await t.lagring.hamtaViaKortId(a.kortId))?.status).toBe("besvarad");
    expect(skickat.map((m) => m.till[0])).toEqual([a.kundEpost]);
    expect(skickat[0].text).toContain("De kommer på torsdag.");
  });
  it("utan AI får kunden hyresvärdens hela svar i mejlet", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat) });
    const a = skickatArende();
    await t.lagring.skapa(a);
    await taEmotSvar(t, a, { ...svar, bilagor: [] }, BAS);
    expect(skickat[0].text).toContain("Vi kommer på torsdag.");
    expect(skickat[0].text).not.toMatch(/AI/);
  });
  it("stoppar dubbletter", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), ai });
    const a = skickatArende();
    await t.lagring.skapa(a);
    await taEmotSvar(t, a, { ...svar, bilagor: [] }, BAS);
    expect(await taEmotSvar(t, a, { ...svar, bilagor: [] }, BAS)).toBe("dubblett");
    expect(skickat).toHaveLength(1);
  });
  it("skickar inte vidare mejl från okänd avsändare", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), ai });
    const a = skickatArende();
    await t.lagring.skapa(a);
    const r = await taEmotSvar(t, a, { ...svar, fran: "x@annan.se", franHyresvard: false, bilagor: [{ filnamn: "a.exe", typ: "x", data: Buffer.from("x") }] }, BAS);
    expect(r).toBe("okand");
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "okand_avsandare", aiSammanfattning: null }]);
    expect(await t.lagring.bilagor(a.id)).toEqual([]);
    expect(skickat).toEqual([]);
    expect((await t.lagring.hamtaViaKortId(a.kortId))?.status).toBe("skickad");
  });

  describe("kundens svar på ett mejl till ärendeadressen", () => {
    const AGARE = "kontakt@exempel.se";
    const kundSvar = { leverantorId: "k1", fran: "Anna Andersson <anna@exempel.se>", amne: "Sv: Din anmälan är granskad", text: "Jag vill ångra mitt köp.", franHyresvard: false, franKund: true, bilagor: [] };

    it("sparas som förut och skickas vidare till ägaren, med svar direkt till kunden", async () => {
      const skickat: Mejl[] = [];
      const t = testTjanster({ epost: falskEpost(skickat), ai, kontaktTill: AGARE });
      const a = skickatArende();
      await t.lagring.skapa(a);
      expect(await taEmotSvar(t, a, kundSvar, BAS)).toBe("okand");
      expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ riktning: "in", typ: "okand_avsandare", aiSammanfattning: null, text: "Jag vill ångra mitt köp." }]);
      expect(skickat).toHaveLength(1);
      expect(skickat[0]).toMatchObject({
        fran: t.fran,
        till: [AGARE],
        svarTill: [a.kundEpost],
        amne: "Svar från kunden: Sv: Din anmälan är granskad",
        idempotensnyckel: "kund-svar-vidare-k1",
      });
      expect(skickat[0].text).toBe(
        `Kunden svarade på ett mejl i ärende ${a.kortId}. Det kan till exempel gälla ångerrätt – svara kunden direkt.\n\n----------\nJag vill ångra mitt köp.`,
      );
    });
    it("räknas inte som ett svar från hyresvärden: ingen tolkning, inget mejl till kunden, ärendet oförändrat", async () => {
      const skickat: Mejl[] = [];
      const t = testTjanster({ epost: falskEpost(skickat), ai, kontaktTill: AGARE });
      const a = skickatArende();
      await t.lagring.skapa(a);
      // Även om avsändaren skulle passera som hyresvärd (till exempel samma domän) går kundens eget mejl före.
      expect(await taEmotSvar(t, a, { ...kundSvar, franHyresvard: true, bilagor: [{ filnamn: "a.pdf", typ: "application/pdf", data: Buffer.from("x") }] }, BAS)).toBe("okand");
      expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "okand_avsandare", aiSammanfattning: null }]);
      expect(await t.lagring.bilagor(a.id)).toEqual([]);
      expect((await t.lagring.hamtaViaKortId(a.kortId))?.status).toBe("skickad");
      expect(skickat.map((m) => m.till)).toEqual([[AGARE]]);
      expect(skickat.some((m) => m.till.includes(a.hyresvardEpost) || m.till.includes(a.kundEpost))).toBe(false);
    });
    it("ämnet görs till en rad, så att ett radbrott inte kan lägga till rubriker", async () => {
      const skickat: Mejl[] = [];
      const t = testTjanster({ epost: falskEpost(skickat), ai, kontaktTill: AGARE });
      const a = skickatArende();
      await t.lagring.skapa(a);
      await taEmotSvar(t, a, { ...kundSvar, amne: "Hej\r\nBcc: x@y.se" }, BAS);
      expect(skickat[0].amne).toBe("Svar från kunden: Hej Bcc: x@y.se");
    });
    it("samma mejl skickas bara vidare en gång", async () => {
      const skickat: Mejl[] = [];
      const t = testTjanster({ epost: falskEpost(skickat), ai, kontaktTill: AGARE });
      const a = skickatArende();
      await t.lagring.skapa(a);
      await taEmotSvar(t, a, kundSvar, BAS);
      expect(await taEmotSvar(t, a, kundSvar, BAS)).toBe("dubblett");
      expect(skickat).toHaveLength(1);
      expect(await t.lagring.meddelanden(a.id)).toHaveLength(1);
    });
    it("går ägarmejlet inte iväg kastas felet och inget sparas, så att Resend skickar mejlet igen", async () => {
      const t = testTjanster({ epost: falskEpost([], () => true), ai, kontaktTill: AGARE });
      const a = skickatArende();
      await t.lagring.skapa(a);
      await expect(taEmotSvar(t, a, kundSvar, BAS)).rejects.toThrow();
      expect(await t.lagring.meddelanden(a.id)).toEqual([]);
    });
    it("sparas men skickas inte vidare utan kontaktadress eller i testläge", async () => {
      const skickat: Mejl[] = [];
      const utanAdress = testTjanster({ epost: falskEpost(skickat), ai, kontaktTill: null });
      const a = skickatArende();
      await utanAdress.lagring.skapa(a);
      expect(await taEmotSvar(utanAdress, a, kundSvar, BAS)).toBe("okand");
      const testlage = testTjanster({ lage: "test", epost: null, ai, kontaktTill: AGARE });
      expect(await taEmotSvar(testlage, a, { ...kundSvar, leverantorId: "k2" }, BAS)).toBe("okand");
      expect(skickat).toEqual([]);
      expect(await utanAdress.lagring.meddelanden(a.id)).toHaveLength(1);
    });
    it("andra okända avsändare skickas inte vidare till ägaren", async () => {
      const skickat: Mejl[] = [];
      const t = testTjanster({ epost: falskEpost(skickat), ai, kontaktTill: AGARE });
      const a = skickatArende();
      await t.lagring.skapa(a);
      await taEmotSvar(t, a, { ...svar, fran: "x@annan.se", franHyresvard: false, bilagor: [] }, BAS);
      expect(skickat).toEqual([]);
    });
  });
});

describe("granskning av ägaren", () => {
  const AGARE = "agare@exempel.se";
  const GRANSKNING = { ...BEKRAFTAD, granskning: true };

  it("skickar ärendet till granskaren med foto och länk, och inget till hyresvärden", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE });
    const a = await medFoto(t);
    expect((await hantera(t, a, GRANSKNING, BAS))?.status).toBe("vantar_granskning");
    const [tillAgare, tillKund] = skickat;
    expect(tillAgare).toMatchObject({ till: [AGARE], svarTill: [a.kundEpost], idempotensnyckel: `granska-${a.id}` });
    expect(tillAgare.text).toContain(`${BAS}/granska#abcde23456.`);
    expect(tillAgare.bilagor).toEqual([{ filnamn: "foto-1.jpg", innehall: Buffer.from("jpg") }]);
    expect(tillKund.till).toEqual([a.kundEpost]);
    expect(tillKund.amne).toBe("Vi går igenom din anmälan");
    expect(skickat.some((m) => m.till.includes(a.hyresvardEpost))).toBe(false);
    expect(await t.lagring.meddelanden(a.id)).toEqual([]);
  });
  it("med betalning på går svar på granskarmejlet inte till kunden (länken i mejlet ger full tillgång)", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE, betalning: testBetalning() });
    const a = await medFoto(t);
    await hantera(t, a, GRANSKNING, BAS);
    expect(skickat[0]).toMatchObject({ till: [AGARE], idempotensnyckel: `granska-${a.id}` });
    expect(skickat[0].svarTill).toBeUndefined();
  });
  it("ett ärende med uppdraget med krav får ingen svarsadress till kunden, ens när betalning är av", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE });
    const a = await medFoto(t);
    await t.lagring.uppdatera(a.id, { uppdragVersion: UPPDRAG_MED_KRAV_VERSION });
    await hantera(t, { ...a, uppdragVersion: UPPDRAG_MED_KRAV_VERSION }, GRANSKNING, BAS);
    expect(skickat[0]).toMatchObject({ till: [AGARE], idempotensnyckel: `granska-${a.id}` });
    expect(skickat[0].svarTill).toBeUndefined();
  });
  it("ett gratisärende utan betalning får svarsadressen till kunden", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE });
    const a = await medFoto(t);
    await hantera(t, a, GRANSKNING, BAS);
    expect(skickat[0].svarTill).toEqual([a.kundEpost]);
  });
  it("sparar inget om mejlet till granskaren misslyckas", async () => {
    const t = testTjanster({ epost: falskEpost([], (m) => m.till[0] === AGARE), granskareEpost: AGARE });
    const a = await medFoto(t);
    await expect(hantera(t, a, GRANSKNING, BAS)).rejects.toThrow();
    expect((await t.lagring.hamtaViaKortId(a.kortId))?.status).toBe("vantar_bekraftelse");
  });
  it("skickar anmälan till hyresvärden när ägaren godkänner", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE });
    const a = await medFoto(t);
    const vantar = (await hantera(t, a, GRANSKNING, BAS))!;
    skickat.length = 0;
    const efter = await hantera(t, vantar, { typ: "godkand", nu: "2026-12-01T13:00:00.000Z", idag: "2026-12-01" }, BAS);
    expect(efter?.status).toBe("skickad");
    expect(skickat[0]).toMatchObject({ till: [a.hyresvardEpost], kopia: [a.kundEpost], idempotensnyckel: `anmalan-${a.id}` });
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "anmalan" }]);
  });
});

describe("betalning, krav och återbetalning", () => {
  const AGARE = "agare@exempel.se";
  const betaltSkickat = () =>
    exempelArende({
      status: "atgardad",
      brist: "buller",
      temperatur: null,
      manadshyra: 9000,
      pris: 900,
      betald: "2026-12-01T08:00:00.000Z",
      skickad: "2026-12-01T09:00:00.000Z",
      skickadDatum: "2026-12-01",
      atgardad: "2026-12-31",
      kravStatus: "vantar_granskning",
      kravBegart: "2027-01-02",
      kravFran: "2026-12-01",
      kravTill: "2026-12-31",
      kravMin: 900,
      kravMax: 3150,
    });
  async function tjanster(felPa?: (x: StripeAnrop) => boolean) {
    const skickat: Mejl[] = [];
    const logg: StripeAnrop[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE, betalning: testBetalning(logg, felPa) });
    const a = betaltSkickat();
    await t.lagring.skapa(a);
    await t.lagring.laggTillBetalning({
      id: "b1", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 900, orsak: null, stripeId: "cs_1",
      stripeBetalning: "pi_1", status: "klar", skapad: "2026-12-01T08:00:00.000Z", uppdaterad: "2026-12-01T08:00:00.000Z",
    });
    return { t, a, skickat, logg };
  }

  it("skickar kravet till hyresvärden med kopia, sparar det och mejlar kunden", async () => {
    const { t, a, skickat } = await tjanster();
    const efter = await hantera(t, a, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-03" }, BAS);
    expect(efter?.kravStatus).toBe("skickat");
    const [krav, tillKund] = skickat;
    expect(krav).toMatchObject({ till: [a.hyresvardEpost], kopia: [a.kundEpost], idempotensnyckel: `krav-${a.id}` });
    expect(krav.amne).toMatch(/^Krav på hyresnedsättning: /);
    expect(krav.text).toContain("12 kap. 11 § jordabalken");
    expect(tillKund.till).toEqual([a.kundEpost]);
    expect(tillKund.amne).toMatch(/^Vi har skickat ett krav/);
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "krav", riktning: "ut" }]);
  });
  it("sparar inte kravet om utskicket misslyckas", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat, (m) => m.idempotensnyckel.startsWith("krav-")), granskareEpost: AGARE, betalning: testBetalning() });
    const a = betaltSkickat();
    await t.lagring.skapa(a);
    await expect(hantera(t, a, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-03" }, BAS)).rejects.toThrow();
    expect((await t.lagring.hamtaViaId(a.id))?.kravStatus).toBe("vantar_granskning");
  });
  it("nej: sparar utfallet, betalar tillbaka hela beloppet och mejlar kunden två gånger", async () => {
    const { t, a, skickat, logg } = await tjanster();
    const efter = await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    expect(efter?.utfall).toBe("nej");
    expect((await t.lagring.hamtaViaId(a.id))?.utfall).toBe("nej");
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_1", belopp: 900 } }]);
    // Återbetalningen görs före sparandet, så dess mejl kommer först.
    expect(skickat.map((m) => m.amne)).toEqual(["Vi betalar tillbaka 900 kr", "Hyresvärden har inte gått med på sänkt hyra"]);
  });
  it("utfallet sparas även när återbetalningen misslyckas, och ägaren får veta", async () => {
    const { t, a, skickat } = await tjanster((x) => x.typ === "aterbetalning");
    await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    expect((await t.lagring.hamtaViaId(a.id))?.utfall).toBe("nej");
    expect((await t.lagring.misslyckadeAterbetalningar())).toHaveLength(1);
    expect(skickat.some((m) => m.till[0] === AGARE && m.amne.startsWith("Återbetalning misslyckades"))).toBe(true);
  });
  it("samma besked två gånger samtidigt (gammal kopia av ärendet) betalar bara tillbaka en gång", async () => {
    const { t, a, logg } = await tjanster();
    await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    // Andra anropet har läst ärendet innan det första sparades.
    await hantera(t, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS);
    expect(logg.filter((x) => x.typ === "aterbetalning")).toHaveLength(1);
    expect((await t.lagring.betalningar(a.id)).filter((b) => b.typ === "aterbetalning")).toHaveLength(1);
  });
  it("sparar inte beskedet om återbetalningen inte kan sparas i databasen", async () => {
    const { t, a, logg } = await tjanster();
    const trasig = { ...t, lagring: { ...t.lagring, laggTillBetalning: async () => { throw new Error("Supabase svarade 503"); } } };
    await expect(hantera(trasig, a, { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" }, BAS)).rejects.toThrow();
    expect((await t.lagring.hamtaViaId(a.id))?.utfall).toBeNull();
    expect(logg).toEqual([]);
  });
  it("kravet att granska mejlas till ägaren med länk till granskningssidan", async () => {
    const { t, skickat } = await tjanster();
    const a = exempelArende({ id: "22222222-2222-4222-8222-222222222222", kortId: "fghjk23456", status: "besvarad", pris: 900, betald: "x", skickadDatum: "2026-12-01", skickad: "2026-12-01T09:00:00.000Z", manadshyra: 9000, brist: "buller", temperatur: null });
    await t.lagring.skapa(a);
    await hantera(t, a, { typ: "kravBegart", idag: "2026-12-31" }, BAS);
    expect(skickat[0]).toMatchObject({ till: [AGARE] });
    expect(skickat[0].amne).toMatch(/^Krav att granska: /);
    expect(skickat[0].text).toContain(`${BAS}/granska#fghjk23456.`);
    // Ägarens svar på mejlet ska aldrig gå till kunden.
    expect(skickat[0].svarTill).toBeUndefined();
  });
  it("varningen innan garantin går ut måste gå iväg innan den sparas som skickad", async () => {
    const skickatAgare = (m: Mejl) => m.till[0] === AGARE;
    const arende = () =>
      exempelArende({
        ...betaltSkickat(),
        status: "skickad",
        atgardad: null,
        kravStatus: "skickat",
        kravBelopp: 3150,
        kravSkickad: "2027-01-03",
        garantiSlut: "2027-03-04",
        garantiVarnad: false,
      });
    const handelse = { typ: "dagligKontroll" as const, idag: "2027-02-25", nu: "2027-02-25T06:00:00.000Z" };

    const fel = testTjanster({ epost: falskEpost([], skickatAgare), granskareEpost: AGARE, betalning: testBetalning() });
    await fel.lagring.skapa(arende());
    await expect(hantera(fel, arende(), handelse, BAS)).rejects.toThrow();
    expect((await fel.lagring.hamtaViaId(arende().id))?.garantiVarnad).toBe(false);

    const skickat: Mejl[] = [];
    const ok = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE, betalning: testBetalning() });
    await ok.lagring.skapa(arende());
    expect((await hantera(ok, arende(), handelse, BAS))?.garantiVarnad).toBe(true);
    expect((await ok.lagring.hamtaViaId(arende().id))?.garantiVarnad).toBe(true);
    const varning = skickat.find((m) => m.till[0] === AGARE)!;
    expect(varning.text).toContain(`${BAS}/granska#abcde23456.`);
    expect(varning.svarTill).toBeUndefined();
  });
  it("återbetalningen görs före utskicket till hyresvärden, så att ett fel där inte stoppar den", async () => {
    const skickat: Mejl[] = [];
    const logg: StripeAnrop[] = [];
    const t = testTjanster({
      epost: falskEpost(skickat, (m) => m.idempotensnyckel.startsWith("paminnelse-")),
      granskareEpost: AGARE,
      betalning: testBetalning(logg),
    });
    // Dag 60: garantin går ut (återbetalning) samma dag som en påminnelse till hyresvärden ska skickas.
    const a = exempelArende({
      ...betaltSkickat(),
      status: "skickad",
      atgardad: null,
      nastaPaminnelse: "2027-01-10",
      kravStatus: "skickat",
      kravBelopp: 3150,
      kravSkickad: "2027-01-03",
      garantiSlut: "2027-03-04",
    });
    await t.lagring.skapa(a);
    await t.lagring.laggTillBetalning({
      id: "b1", arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 900, orsak: null, stripeId: "cs_1",
      stripeBetalning: "pi_1", status: "klar", skapad: "2026-12-01T08:00:00.000Z", uppdaterad: "2026-12-01T08:00:00.000Z",
    });
    await expect(hantera(t, a, { typ: "dagligKontroll", idag: "2027-03-04", nu: "2027-03-04T06:00:00.000Z" }, BAS)).rejects.toThrow();
    expect(logg).toMatchObject([{ typ: "aterbetalning", in_: { betalning: "pi_1", belopp: 900 } }]);
  });
  it("skickar aldrig anmälan eller krav en andra gång, även om Resends 24 timmar har gått", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE, betalning: testBetalning() });
    const betald = exempelArende({ status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2026-12-15", betald: "2026-12-02T08:00:00.000Z" });
    await t.lagring.skapa(betald);
    await t.lagring.laggTillMeddelande({
      id: "m1", arendeId: betald.id, riktning: "ut", typ: "anmalan", fran: "x", till: betald.hyresvardEpost, kopia: null, amne: betald.amne,
      text: betald.brevtext, sha256: "s", leverantorId: "e-0", aiSammanfattning: null, aiKategori: null, aiFraga: null, skapad: "2026-12-02T08:01:00.000Z",
    });
    const efter = await hantera(t, betald, { typ: "betald", nu: "2026-12-05T08:00:00.000Z", idag: "2026-12-05" }, BAS);
    expect(efter?.status).toBe("skickad");
    expect(skickat.some((m) => m.till.includes(betald.hyresvardEpost))).toBe(false);
    expect(await t.lagring.meddelanden(betald.id)).toHaveLength(1);

    const { t: t2, a } = await tjanster();
    await t2.lagring.laggTillMeddelande({
      id: "m2", arendeId: a.id, riktning: "ut", typ: "krav", fran: "x", till: a.hyresvardEpost, kopia: null, amne: "Krav",
      text: "Krav", sha256: "s", leverantorId: "e-9", aiSammanfattning: null, aiKategori: null, aiFraga: null, skapad: "2027-01-03T08:00:00.000Z",
    });
    const sparat: Mejl[] = [];
    const t3 = { ...t2, epost: falskEpost(sparat) };
    expect((await hantera(t3, a, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-04" }, BAS))?.kravStatus).toBe("skickat");
    expect(sparat.some((m) => m.till.includes(a.hyresvardEpost))).toBe(false);
    expect(await t2.lagring.meddelanden(a.id)).toHaveLength(1);
  });
  it("betalningslänken i mejlet leder till /betala", async () => {
    const skickat: Mejl[] = [];
    const t = testTjanster({ epost: falskEpost(skickat), granskareEpost: AGARE, betalning: testBetalning() });
    const a = exempelArende({ status: "vantar_granskning" });
    await t.lagring.skapa(a);
    await hantera(t, a, { typ: "prisSatt", pris: 600, idag: "2026-12-01" }, BAS);
    expect(skickat[0].text).toContain(`${BAS}/betala#abcde23456.`);
    expect(skickat[0].amne).toBe("Din anmälan är granskad – pris 600 kr");
  });
});
