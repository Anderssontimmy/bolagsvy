import { describe, expect, it } from "vitest";
import { minnesLagring, supabaseLagring, tomtMinne, type Betalningsrad, type Meddelande } from "./lagring";
import { exempelArende } from "./testdata";

const meddelande = (over: Partial<Meddelande> = {}): Meddelande => ({
  id: "m1",
  arendeId: exempelArende().id,
  riktning: "in",
  typ: "hyresvardssvar",
  fran: "hv@x.se",
  till: "arende-abcde23456@svar.halvhyra.se",
  kopia: null,
  amne: "Sv",
  text: "Hej",
  sha256: "s",
  leverantorId: "resend-1",
  aiSammanfattning: null,
  aiKategori: null,
  aiFraga: null,
  skapad: "2026-12-02T10:00:00.000Z",
  ...over,
});

const betalning = (over: Partial<Betalningsrad> = {}): Betalningsrad => ({
  id: "b1",
  arendeId: exempelArende().id,
  kortId: exempelArende().kortId,
  typ: "betalning",
  belopp: 900,
  orsak: null,
  stripeId: "cs_1",
  stripeBetalning: "pi_1",
  status: "klar",
  skapad: "2026-12-02T10:00:00.000Z",
  uppdaterad: "2026-12-02T10:00:00.000Z",
  ...over,
});

describe("minnesLagring", () => {
  it("sparar, hittar, uppdaterar och raderar", async () => {
    const l = minnesLagring(tomtMinne());
    const a = exempelArende();
    await l.skapa(a);
    expect(await l.hamtaViaBekrafta(a.bekraftaHash)).toEqual(a);
    await l.uppdatera(a.id, { status: "skickad" });
    expect((await l.hamtaViaKortId(a.kortId))?.status).toBe("skickad");
    expect(await l.aktiva()).toHaveLength(1);
    await l.laggTillMeddelande(meddelande());
    await l.radera(a.id);
    expect(await l.hamtaViaKortId(a.kortId)).toBeNull();
    expect(await l.meddelanden(a.id)).toEqual([]);
  });
  it("stoppar dubbletter med samma leverantörs-id", async () => {
    const l = minnesLagring(tomtMinne());
    expect(await l.laggTillMeddelande(meddelande())).toBe("ny");
    expect(await l.laggTillMeddelande(meddelande({ id: "m2" }))).toBe("dubblett");
  });
  it("hittar obekräftade ärenden vars länk har gått ut", async () => {
    const l = minnesLagring(tomtMinne());
    await l.skapa(exempelArende({ bekraftaGiltigTill: "2026-12-02T12:00:00.000Z" }));
    expect(await l.utgangna("2026-12-02T11:00:00.000Z")).toHaveLength(0);
    expect(await l.utgangna("2026-12-02T13:00:00.000Z")).toHaveLength(1);
  });
  it("sparar betalningar, stoppar dubbletter på Stripe-id och hittar misslyckade återbetalningar", async () => {
    const l = minnesLagring(tomtMinne());
    const a = exempelArende();
    await l.skapa(a);
    expect(await l.laggTillBetalning(betalning())).toBe("ny");
    expect(await l.laggTillBetalning(betalning({ id: "b2" }))).toBe("dubblett");
    // Återbetalningar utan Stripe-id får finnas flera av.
    await l.laggTillBetalning(betalning({ id: "r1", typ: "aterbetalning", stripeId: null, status: "vantar", orsak: "nej" }));
    await l.laggTillBetalning(betalning({ id: "r2", typ: "aterbetalning", stripeId: null, status: "vantar", orsak: "manuell" }));
    await l.uppdateraBetalning("r1", { status: "misslyckad" });
    expect((await l.betalningar(a.id)).map((b) => b.id)).toEqual(["b1", "r1", "r2"]);
    expect((await l.misslyckadeAterbetalningar()).map((b) => b.id)).toEqual(["r1"]);
    // r2 har väntat sedan 2026-12-02 10:00 – med en gräns efter det räknas den som fastnad.
    expect((await l.misslyckadeAterbetalningar("2026-12-01T00:00:00.000Z")).map((b) => b.id)).toEqual(["r1"]);
    expect((await l.misslyckadeAterbetalningar("2026-12-03T00:00:00.000Z")).map((b) => b.id)).toEqual(["r1", "r2"]);
    expect((await l.hamtaViaId(a.id))?.kortId).toBe(a.kortId);
  });
  it("en sen händelse markerar bara en klar återbetalning med samma Stripe-id som misslyckad", async () => {
    const l = minnesLagring(tomtMinne());
    const ater = (id: string, status: Betalningsrad["status"], stripeId: string | null, orsak: Betalningsrad["orsak"]) =>
      betalning({ id, typ: "aterbetalning", stripeId, status, orsak });
    await l.laggTillBetalning(ater("r1", "klar", "re_B", "nej"));
    await l.laggTillBetalning(ater("r2", "stoppad", "re_S", "manuell"));
    await l.laggTillBetalning(ater("r3", "vantar", null, "utgatt"));
    const status = async (id: string) => (await l.betalningar(exempelArende().id)).find((b) => b.id === id)?.status;
    // Fel återbetalnings-id (en sen händelse om ett tidigare försök): raden är orörd.
    expect(await l.markeraAterbetalningMisslyckad("r1", "re_A", "2026-12-03T10:00:00.000Z")).toBe(false);
    expect(await status("r1")).toBe("klar");
    // Stoppade och väntande rader ändras inte.
    expect(await l.markeraAterbetalningMisslyckad("r2", "re_S", "2026-12-03T10:00:00.000Z")).toBe(false);
    expect(await l.markeraAterbetalningMisslyckad("r3", "re_X", "2026-12-03T10:00:00.000Z")).toBe(false);
    expect(await status("r2")).toBe("stoppad");
    expect(await status("r3")).toBe("vantar");
    // Rad som inte finns.
    expect(await l.markeraAterbetalningMisslyckad("saknas", "re_B", "2026-12-03T10:00:00.000Z")).toBe(false);
    // Rätt rad, rätt id, klar: blir misslyckad och uppdaterad.
    expect(await l.markeraAterbetalningMisslyckad("r1", "re_B", "2026-12-03T10:00:00.000Z")).toBe(true);
    expect((await l.betalningar(exempelArende().id)).find((b) => b.id === "r1")).toMatchObject({ status: "misslyckad", uppdaterad: "2026-12-03T10:00:00.000Z" });
  });
  it("samma sorts återbetalning kan bara göras en gång per ärende, utom för dubbelbetalningar", async () => {
    const l = minnesLagring(tomtMinne());
    const ater = (id: string, orsak: Betalningsrad["orsak"]) =>
      betalning({ id, typ: "aterbetalning", stripeId: null, status: "vantar", orsak });
    expect(await l.laggTillBetalning(ater("r1", "nej"))).toBe("ny");
    expect(await l.laggTillBetalning(ater("r2", "nej"))).toBe("dubblett");
    expect(await l.laggTillBetalning(ater("r3", "manuell"))).toBe("ny");
    expect(await l.laggTillBetalning({ ...ater("r4", "dubbel"), stripeBetalning: "pi_4" })).toBe("ny");
    expect(await l.laggTillBetalning({ ...ater("r5", "dubbel"), stripeBetalning: "pi_5" })).toBe("ny");
    expect(await l.laggTillBetalning({ ...ater("r6", "nej"), arendeId: "annat-arende" })).toBe("ny");
  });
  it("en dubbelbetalning återbetalas bara en gång, per betalning hos Stripe", async () => {
    const l = minnesLagring(tomtMinne());
    const dubbel = (id: string, stripeBetalning: string, arendeId = exempelArende().id) =>
      betalning({ id, arendeId, typ: "aterbetalning", stripeId: null, status: "vantar", orsak: "dubbel", stripeBetalning });
    expect(await l.laggTillBetalning(dubbel("r1", "pi_2"))).toBe("ny");
    expect(await l.laggTillBetalning(dubbel("r2", "pi_2"))).toBe("dubblett");
    expect(await l.laggTillBetalning(dubbel("r3", "pi_3"))).toBe("ny");
    // Samma betalning i ett annat ärende är samma betalning hos Stripe: indexet gäller över alla ärenden.
    expect(await l.laggTillBetalning(dubbel("r4", "pi_2", "annat-arende"))).toBe("dubblett");
  });
  it("bara en betalning per ärende räknas som ärendets egen, fler är dubbelbetalningar", async () => {
    const l = minnesLagring(tomtMinne());
    expect(await l.laggTillBetalning(betalning())).toBe("ny");
    expect(await l.laggTillBetalning(betalning({ id: "b2", stripeId: "cs_2", stripeBetalning: "pi_2" }))).toBe("dubblett");
    expect(await l.laggTillBetalning(betalning({ id: "b3", stripeId: "cs_3", stripeBetalning: "pi_3", orsak: "dubbel" }))).toBe("ny");
    expect(await l.laggTillBetalning(betalning({ id: "b4", stripeId: "cs_4", stripeBetalning: "pi_4", arendeId: "annat-arende" }))).toBe("ny");
  });
  it("behåller betalningarna när ärendet raderas, utan koppling till ärendet", async () => {
    const minne = tomtMinne();
    const l = minnesLagring(minne);
    const a = exempelArende();
    await l.skapa(a);
    await l.laggTillBetalning(betalning());
    await l.radera(a.id);
    expect(await l.betalningar(a.id)).toEqual([]);
    expect(await l.hamtaViaId(a.id)).toBeNull();
    // Raden finns kvar, bara utan koppling till ärendet.
    expect(minne.betalningar).toHaveLength(1);
    expect(minne.betalningar[0]).toMatchObject({ id: "b1", arendeId: null, kortId: a.kortId, belopp: 900 });
  });
  it("nekar en återbetalning utan orsak", async () => {
    const l = minnesLagring(tomtMinne());
    const utanOrsak = betalning({ id: "r1", typ: "aterbetalning", stripeId: null, status: "vantar", orsak: null });
    await expect(l.laggTillBetalning(utanOrsak)).rejects.toThrow("Återbetalning saknar orsak");
    expect(await l.betalningar(exempelArende().id)).toEqual([]);
  });
  it("aktiva ärenden: öppna, väntar på betalning, och betalda som inte är klara", async () => {
    const l = minnesLagring(tomtMinne());
    const ett = (id: string, over: Parameters<typeof exempelArende>[0]) => l.skapa(exempelArende({ id, kortId: id.padEnd(10, "a").slice(0, 10), ...over }));
    await ett("a1", { status: "skickad" });
    await ett("a2", { status: "vantar_betalning" });
    await ett("a3", { status: "atgardad", betald: "x", utfall: null });
    await ett("a4", { status: "atgardad", betald: "x", utfall: "ja" });
    await ett("a5", { status: "atgardad", betald: null });
    await ett("a6", { status: "obetald", betald: "x" });
    await ett("a7", { status: "obetald", betald: null });
    await ett("a8", { status: "avbruten", betald: "x" });
    expect((await l.aktiva()).map((a) => a.id).sort()).toEqual(["a1", "a2", "a3", "a6"]);
  });
});

describe("supabaseLagring", () => {
  type Anrop = { url: string; method: string; body: unknown; prefer?: string };
  function falsk(svar: unknown = []) {
    const anrop: Anrop[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      anrop.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null, prefer: h.Prefer });
      return new Response(JSON.stringify(svar), { status: 200 });
    }) as unknown as typeof fetch;
    return { anrop, l: supabaseLagring("https://p.supabase.co", "sb_secret", fetchFn) };
  }
  it("sparar ärendet med snake_case", async () => {
    const { anrop, l } = falsk(null);
    await l.skapa(exempelArende());
    expect(anrop[0].url).toBe("https://p.supabase.co/rest/v1/halvhyra_arende");
    expect(anrop[0].body).toMatchObject({ kort_id: "abcde23456", brev_sha256: "brev-sha", inget_svar_meddelat: false });
  });
  it("hämtar via kortId och gör om till camelCase", async () => {
    const { anrop, l } = falsk([{ id: "1", kort_id: "abcde23456", skickad_datum: "2026-12-01" }]);
    const a = await l.hamtaViaKortId("abcde23456");
    expect(anrop[0].url).toBe("https://p.supabase.co/rest/v1/halvhyra_arende?kort_id=eq.abcde23456&select=*&limit=1");
    expect(a).toMatchObject({ kortId: "abcde23456", skickadDatum: "2026-12-01" });
  });
  it("känner igen dubbletter när inget kommer tillbaka", async () => {
    const { anrop, l } = falsk([]);
    expect(await l.laggTillMeddelande(meddelande())).toBe("dubblett");
    expect(anrop[0].url).toContain("/halvhyra_meddelande?on_conflict=leverantor_id");
    expect(anrop[0].prefer).toBe("resolution=ignore-duplicates,return=representation");
  });
  it("uppdaterar med PATCH och kastar vid fel", async () => {
    const { anrop, l } = falsk(null);
    await l.uppdatera("id-1", { status: "besvarad" });
    expect(anrop[0]).toMatchObject({ method: "PATCH", url: "https://p.supabase.co/rest/v1/halvhyra_arende?id=eq.id-1", body: { status: "besvarad" } });
    const trasig = supabaseLagring("https://p.supabase.co", "k", (async () => new Response("", { status: 500 })) as unknown as typeof fetch);
    await expect(trasig.aktiva()).rejects.toThrow(/500/);
  });
  it("hämtar aktiva ärenden med ett filter som motsvarar minnesvarianten", async () => {
    const { anrop, l } = falsk([]);
    await l.aktiva();
    expect(decodeURIComponent(anrop[0].url)).toBe(
      "https://p.supabase.co/rest/v1/halvhyra_arende?or=(status.in.(skickad,besvarad,vantar_betalning),and(status.eq.atgardad,betald.not.is.null,utfall.is.null),and(status.eq.obetald,betald.not.is.null))&select=*&order=id.asc&limit=1000&offset=0",
    );
  });
  // Ett fetch som svarar med de givna sidorna i ordning, och sedan med en tom sida.
  function sidvis(antalPerSida: number[]) {
    const anrop: string[] = [];
    let nasta = 0;
    const fetchFn = (async (url: string) => {
      anrop.push(url);
      const antal = antalPerSida[anrop.length - 1] ?? 0;
      const rader = Array.from({ length: antal }, (_, i) => ({ id: `a${nasta + i}`, kort_id: `k${nasta + i}` }));
      nasta += antal;
      return new Response(JSON.stringify(rader), { status: 200 });
    }) as unknown as typeof fetch;
    return { anrop, l: supabaseLagring("https://p.supabase.co", "sb_secret", fetchFn) };
  }
  const limitOchOffset = (anrop: string[]) => anrop.map((u) => u.match(/limit=(\d+)&offset=(\d+)$/)?.slice(1));
  it("hämtar aktiva ärenden sida för sida tills en sida är tom (1000, 3, 0 rader)", async () => {
    const { anrop, l } = sidvis([1000, 3, 0]);
    const alla = await l.aktiva();
    expect(alla).toHaveLength(1003);
    expect(alla[0]).toMatchObject({ id: "a0", kortId: "k0" });
    expect(anrop).toHaveLength(3);
    expect(limitOchOffset(anrop)).toEqual([["1000", "0"], ["1000", "1000"], ["1000", "1003"]]);
  });
  it("en server som ger färre än 1000 rader per sida (lägre max_rows) kapar inte listan: 500, 500, 0 rader ger 1000 ärenden", async () => {
    const { anrop, l } = sidvis([500, 500, 0]);
    expect(await l.aktiva()).toHaveLength(1000);
    expect(limitOchOffset(anrop)).toEqual([["1000", "0"], ["1000", "500"], ["1000", "1000"]]);
  });
  it("sparar betalningar med on_conflict på stripe_id och känner igen dubbletter", async () => {
    const ny = falsk([{ id: "b1" }]);
    expect(await ny.l.laggTillBetalning(betalning())).toBe("ny");
    expect(ny.anrop[0]).toMatchObject({
      url: "https://p.supabase.co/rest/v1/halvhyra_betalning?on_conflict=stripe_id",
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
    });
    expect(ny.anrop[0].body).toMatchObject({ arende_id: exempelArende().id, stripe_betalning: "pi_1", belopp: 900 });
    expect(await falsk([]).l.laggTillBetalning(betalning())).toBe("dubblett");
  });
  it("409 från databasen (samma sorts återbetalning finns) räknas som dubblett, andra fel kastas", async () => {
    const med = (status: number, kropp: object) =>
      supabaseLagring("https://p.supabase.co", "sb_secret", (async () => new Response(JSON.stringify(kropp), { status })) as unknown as typeof fetch);
    const rad = betalning({ id: "r1", typ: "aterbetalning", stripeId: null, status: "vantar", orsak: "nej" });
    expect(await med(409, { code: "23505" }).laggTillBetalning(rad)).toBe("dubblett");
    // 409 av annan orsak (till exempel ett ärende som raderats samtidigt, 23503) är ett riktigt fel.
    await expect(med(409, { code: "23503" }).laggTillBetalning(rad)).rejects.toThrow(/409/);
    await expect(med(500, {}).laggTillBetalning(rad)).rejects.toThrow(/500/);
  });
  it("hämtar misslyckade återbetalningar och uppdaterar en rad", async () => {
    const { anrop, l } = falsk([]);
    await l.misslyckadeAterbetalningar();
    await l.uppdateraBetalning("r1", { status: "klar", stripeId: "re_1" });
    expect(anrop[0].url).toBe("https://p.supabase.co/rest/v1/halvhyra_betalning?typ=eq.aterbetalning&status=eq.misslyckad&select=*&order=skapad.asc");
    expect(anrop[1]).toMatchObject({ url: "https://p.supabase.co/rest/v1/halvhyra_betalning?id=eq.r1", method: "PATCH", body: { status: "klar", stripe_id: "re_1" } });
  });
  it("markerar en återbetalning som misslyckad bara om raden är klar och har samma Stripe-id", async () => {
    const traff = falsk([{ id: "r1" }]);
    expect(await traff.l.markeraAterbetalningMisslyckad("r1", "re_B", "2026-12-03T10:00:00.000Z")).toBe(true);
    expect(traff.anrop[0]).toMatchObject({
      url: "https://p.supabase.co/rest/v1/halvhyra_betalning?id=eq.r1&stripe_id=eq.re_B&status=eq.klar",
      method: "PATCH",
      prefer: "return=representation",
      body: { status: "misslyckad", uppdaterad: "2026-12-03T10:00:00.000Z" },
    });
    // Ingen rad kom tillbaka: villkoren stämde inte.
    expect(await falsk([]).l.markeraAterbetalningMisslyckad("r1", "re_A", "2026-12-03T10:00:00.000Z")).toBe(false);
    expect(await falsk(null).l.markeraAterbetalningMisslyckad("r1", "re_A", "2026-12-03T10:00:00.000Z")).toBe(false);
  });
  it("tar med återbetalningar som fastnat som väntande före en viss tid, med tidsvärdet citerat", async () => {
    const { anrop, l } = falsk([]);
    await l.misslyckadeAterbetalningar("2026-12-01T10:00:00+01:00");
    // Rå url: tidsvärdet står inom %22 (citattecken) och kolon och plus är kodade, så att PostgREST läser det som ett värde.
    expect(anrop[0].url).toBe(
      "https://p.supabase.co/rest/v1/halvhyra_betalning?typ=eq.aterbetalning&or=(status.eq.misslyckad,and(status.eq.vantar,uppdaterad.lt.%222026-12-01T10%3A00%3A00%2B01%3A00%22))&select=*&order=skapad.asc",
    );
  });
  it("nekar en gräns som inte är ett datum, utan att fråga databasen", async () => {
    const { anrop, l } = falsk([]);
    await expect(l.misslyckadeAterbetalningar("inte-ett-datum")).rejects.toThrow();
    expect(anrop).toHaveLength(0);
  });
});
