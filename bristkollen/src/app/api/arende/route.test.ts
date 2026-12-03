import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RESERV_TOLKNING } from "@/lib/ai/typer";
import { ANMALAN } from "@/lib/arende/testdata";
import { hamtaTjanster, idagSverige, sha256 } from "@/lib/arende/tjanst";
import { UPPDRAG_MED_KRAV_VERSION, UPPDRAG_VERSION } from "@/lib/arende/validering";
import { POST as bekrafta } from "./bekrafta/route";
import { POST as skapa } from "./route";
import { POST as granska } from "./granska/route";
import { POST as sida } from "./sida/route";
import { POST as simulera } from "./simulera/route";
import { POST as utkast } from "./utkast/route";

let ip = 0;
const nastaIp = () => `10.2.${Math.floor(++ip / 250)}.${ip % 250}`;
function json(handler: (r: Request) => Promise<Response>, body: unknown) {
  return handler(
    new Request("http://localhost:3000/api/arende/x", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": nastaIp() },
      body: JSON.stringify(body),
    }),
  );
}
const jpeg = async () => new Blob([new Uint8Array(await sharp({ create: { width: 20, height: 20, channels: 3, background: "#999" } }).jpeg().toBuffer())], { type: "image/jpeg" });
function skapaMed(data: unknown, foton: Blob[] = []) {
  const form = new FormData();
  form.set("data", JSON.stringify(data));
  foton.forEach((f, i) => form.append("foto", f, `foto-${i + 1}.jpg`));
  return skapa(new Request("http://localhost:3000/api/arende", { method: "POST", headers: { "x-forwarded-for": nastaIp() }, body: form }));
}
async function nyttArende(foton: Blob[] = [], extra: Record<string, unknown> = {}) {
  const svar = await skapaMed({ ...ANMALAN, uppdrag: true, beskrivningKund: ANMALAN.beskrivning, ...extra }, foton);
  expect(svar.status).toBe(200);
  const { testlank } = (await svar.json()) as { testlank: string };
  expect(testlank).toMatch(/^http:\/\/localhost:3000\/anmal\/bekrafta#/);
  return testlank.split("#")[1];
}

/** Ärendet som sparades, hämtat via bekräftelsetoken. */
async function lagrat(token: string) {
  const t = hamtaTjanster();
  if (t.lage === "av") throw new Error("tjänsten är avstängd");
  const a = await t.lagring.hamtaViaBekrafta(sha256(token));
  if (!a) throw new Error("ärendet saknas");
  return a;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("ärende i testläge", () => {
  it("hela vägen: skapa, bekräfta, svar, kundens svar och avslut", async () => {
    const token = await nyttArende([await jpeg()]);
    const visa = await (await json(bekrafta, { token })).json();
    expect(visa).toMatchObject({ status: "vantar_bekraftelse", utgangen: false, hyresvardEpost: ANMALAN.hyresvardEpost, kundEpost: ANMALAN.epost, bilagor: ["foto-1.jpg"], testlage: true });
    expect(visa.brevtext).toContain("Svara på det här mejlet");

    const skickad = await (await json(bekrafta, { token, skicka: true })).json();
    expect(skickad.sidaLank).toMatch(/^http:\/\/localhost:3000\/arende#[a-z0-9]{10}\./);
    expect((await (await json(bekrafta, { token, skicka: true })).json()).redanSkickad).toBe(true);
    const sidtoken = skickad.sidaLank.split("#")[1];

    let vy = await (await json(sida, { token: sidtoken })).json();
    expect(vy.status).toBe("skickad");
    expect(vy.meddelanden.map((m: { typ: string }) => m.typ)).toEqual(["anmalan"]);
    expect(vy.bilagor[0].lank).toMatch(/^data:image\/jpeg;base64,/);

    expect((await json(simulera, { token: sidtoken, text: "Vi kommer på torsdag. Är du hemma?" })).status).toBe(200);
    vy = await (await json(sida, { token: sidtoken })).json();
    expect(vy.status).toBe("besvarad");
    expect(vy.meddelanden.at(-1)).toMatchObject({ typ: "hyresvardssvar", aiSammanfattning: RESERV_TOLKNING.sammanfattning });

    const svarat = await json(sida, { token: sidtoken, handling: "svara", text: "Ja, mellan 8 och 12." });
    expect(svarat.status).toBe(200);
    expect((await svarat.json()).meddelanden.at(-1).typ).toBe("kundsvar");

    const avslut = await (await json(sida, { token: sidtoken, handling: "atgardad", datum: idagSverige(), manadshyra: "9000" })).json();
    expect(avslut.status).toBe("atgardad");
    expect((await json(sida, { token: sidtoken, handling: "svara", text: "Hej igen" })).status).toBe(409);
  });

  it("visar fel för ofullständiga uppgifter", async () => {
    const svar = await skapaMed({ ...ANMALAN, namn: "", uppdrag: true });
    expect(svar.status).toBe(400);
    expect((await svar.json()).fel.namn).toBeTruthy();
  });

  it("stoppar för många foton och sådant som inte är bilder", async () => {
    const bild = await jpeg();
    expect((await (await skapaMed({ ...ANMALAN, uppdrag: true }, Array(6).fill(bild))).json()).fel.foto).toMatch(/högst 5/);
    const falsk = new Blob(["inte en bild"], { type: "image/jpeg" });
    expect((await (await skapaMed({ ...ANMALAN, uppdrag: true }, [falsk])).json()).fel.foto).toMatch(/kunde inte läsas/);
  });

  it("ger 404 för okänd token och 410 för gammal bekräftelselänk", async () => {
    expect((await json(bekrafta, { token: "finns-inte" })).status).toBe(404);
    expect((await json(sida, { token: "abcde23456.fel" })).status).toBe(404);
    const token = await nyttArende();
    vi.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000, toFake: ["Date"] });
    expect((await json(bekrafta, { token })).status).toBe(200);
    expect((await json(bekrafta, { token, skicka: true })).status).toBe(410);
  });

  it("utkast ger tillbaka texten (reserv utan AI-nyckel) och stoppar fel", async () => {
    const svar = await (await json(utkast, { brist: "kyla", beskrivning: ANMALAN.beskrivning, temperatur: 16.5 })).json();
    expect(svar).toEqual({ ok: true, text: ANMALAN.beskrivning, ai: false });
    expect((await json(utkast, { brist: "kyla", beskrivning: "kort" })).status).toBe(400);
  });
});

describe("månadshyra och uppdragsversion", () => {
  const UPPDATERAD = "Sidan har uppdaterats. Ladda om sidan och skicka igen.";

  it("sparar månadshyran och den vanliga uppdragsversionen när betalning är av", async () => {
    const a = await lagrat(await nyttArende());
    expect(a.manadshyra).toBe(ANMALAN.manadshyra);
    expect(a.uppdragVersion).toBe(UPPDRAG_VERSION);
  });

  it("sparar uppdraget med krav och hela kronor när betalning är på", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const svar = await skapaMed({ ...ANMALAN, manadshyra: "8 500,90", uppdrag: true, uppdragVersion: UPPDRAG_MED_KRAV_VERSION });
    expect(svar.status).toBe(200);
    const { testlank } = (await svar.json()) as { testlank: string };
    expect(await lagrat(testlank.split("#")[1])).toMatchObject({ manadshyra: 8500, uppdragVersion: UPPDRAG_MED_KRAV_VERSION });
  });

  it("bekräftelsesidan får veta om ärendet har uppdraget med betalning, så att texterna stämmer", async () => {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    const token = await nyttArende([], { uppdragVersion: UPPDRAG_MED_KRAV_VERSION });
    expect((await (await json(bekrafta, { token })).json()).betalning).toBe(true);
    expect((await (await json(bekrafta, { token, skicka: true })).json()).betalning).toBe(true);
  });

  it("texterna följer ärendets uppdrag, inte om betalning är på just nu", async () => {
    // Gratisuppdraget kvar efter att betalning slagits på: inga texter om betalning.
    const gratis = await nyttArende();
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    expect((await (await json(bekrafta, { token: gratis })).json()).betalning).toBe(false);
    expect((await (await json(bekrafta, { token: gratis, skicka: true })).json()).betalning).toBe(false);
    // Uppdraget med krav kvar efter att betalning slagits av: texterna om betalning står kvar.
    const medKrav = await nyttArende([], { uppdragVersion: UPPDRAG_MED_KRAV_VERSION });
    vi.unstubAllEnvs();
    expect((await (await json(bekrafta, { token: medKrav })).json()).betalning).toBe(true);
    expect((await (await json(bekrafta, { token: medKrav, skicka: true })).json()).betalning).toBe(true);
  });

  it("stoppar en anmälan utan månadshyra", async () => {
    const svar = await skapaMed({ ...ANMALAN, manadshyra: "", uppdrag: true });
    expect(svar.status).toBe(400);
    expect((await svar.json()).fel.manadshyra).toBe("Skriv din månadshyra i kronor, till exempel 8 500.");
  });

  it("svarar 400, inte 500, när data inte är ett objekt", async () => {
    for (const data of [null, [], "text", 42]) {
      expect((await skapaMed(data)).status).toBe(400);
    }
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    expect((await skapaMed(null)).status).toBe(400);
  });

  it("stoppar när sidan visade ett annat uppdrag än det servern kräver", async () => {
    // Betalning av, men formuläret visade uppdraget med krav.
    let svar = await skapaMed({ ...ANMALAN, uppdrag: true, uppdragVersion: UPPDRAG_MED_KRAV_VERSION });
    expect(svar.status).toBe(409);
    expect((await svar.json()).meddelande).toBe(UPPDATERAD);

    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    // Betalning på, men formuläret visade det gamla uppdraget.
    svar = await skapaMed({ ...ANMALAN, uppdrag: true, uppdragVersion: UPPDRAG_VERSION });
    expect(svar.status).toBe(409);
    expect((await svar.json()).meddelande).toBe(UPPDATERAD);
    // Betalning på och ingen version alls: en gammal öppen flik.
    svar = await skapaMed({ ...ANMALAN, uppdrag: true });
    expect(svar.status).toBe(409);
  });
});

describe("avstängd i drift utan nycklar", () => {
  it("svarar 503 och simulering finns inte", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect((await skapaMed({ ...ANMALAN, uppdrag: true })).status).toBe(503);
    expect((await json(utkast, { brist: "kyla", beskrivning: ANMALAN.beskrivning })).status).toBe(503);
    expect((await json(simulera, { token: "x" })).status).toBe(404);
  });
});

describe("granskning av ägaren (testläge)", () => {
  it("väntar på granskning, och ägaren kan avvisa eller godkänna", async () => {
    vi.stubEnv("GRANSKARE_EPOST", "agare@exempel.se");

    const token1 = await nyttArende();
    const svar1 = await (await json(bekrafta, { token: token1, skicka: true })).json();
    expect(svar1.granskas).toBe(true);
    expect(svar1.granskaLank).toMatch(/^http:\/\/localhost:3000\/granska#[a-z0-9]{10}\./);
    const sid1 = svar1.sidaLank.split("#")[1];
    const g1 = svar1.granskaLank.split("#")[1];
    expect((await (await json(sida, { token: sid1 })).json()).status).toBe("vantar_granskning");
    expect((await (await json(bekrafta, { token: token1 })).json()).granskaLank).toBe(svar1.granskaLank);

    const vy1 = await (await json(granska, { token: g1 })).json();
    expect(vy1).toMatchObject({ status: "vantar_granskning", kundEpost: ANMALAN.epost, hyresvardEpost: ANMALAN.hyresvardEpost });
    expect(vy1.brevtext).toContain("Svara på det här mejlet");
    expect((await json(granska, { token: g1, handling: "avvisa", orsak: "x" })).status).toBe(400);
    const avvisad = await (await json(granska, { token: g1, handling: "avvisa", orsak: "Hyresvärdens adress verkar fel." })).json();
    expect(avvisad.status).toBe("avvisad");
    expect(await (await json(sida, { token: sid1 })).json()).toMatchObject({
      status: "avvisad",
      avvisadOrsak: "Hyresvärdens adress verkar fel.",
    });
    expect((await json(granska, { token: g1, handling: "godkann" })).status).toBe(409);

    const token2 = await nyttArende();
    const svar2 = await (await json(bekrafta, { token: token2, skicka: true })).json();
    const g2 = svar2.granskaLank.split("#")[1];
    expect((await (await json(granska, { token: g2, handling: "godkann" })).json()).status).toBe("skickad");
    const vy2 = await (await json(sida, { token: svar2.sidaLank.split("#")[1] })).json();
    expect(vy2.meddelanden.map((m: { typ: string }) => m.typ)).toEqual(["anmalan"]);
  });

  it("granskningslänken fungerar inte som sidlänk, och tvärtom", async () => {
    vi.stubEnv("GRANSKARE_EPOST", "agare@exempel.se");
    const token = await nyttArende();
    const svar = await (await json(bekrafta, { token, skicka: true })).json();
    expect((await json(granska, { token: svar.sidaLank.split("#")[1] })).status).toBe(404);
    expect((await json(sida, { token: svar.granskaLank.split("#")[1] })).status).toBe(404);
  });
});

describe("betalning på (testläge)", () => {
  async function granskasMedBetalning() {
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    // Med betalning på måste formuläret ha visat uppdraget med krav, annars svarar servern 409.
    const token = await nyttArende([], { uppdragVersion: UPPDRAG_MED_KRAV_VERSION });
    const svar = await (await json(bekrafta, { token, skicka: true })).json();
    expect(svar.granskas).toBe(true);
    return { token, g: svar.granskaLank.split("#")[1] as string, sid: svar.sidaLank.split("#")[1] as string };
  }
  /**
   * Ett prissatt, betalt och skickat ärende. Betalningen går inte att simulera än, så den läggs in direkt i lagringen
   * (med en betalningsrad så att en återbetalning har något att betala tillbaka).
   */
  async function betaltArende() {
    const { token, g, sid } = await granskasMedBetalning();
    expect((await json(granska, { token: g, handling: "pris", pris: "600" })).status).toBe(200);
    const t = hamtaTjanster();
    if (t.lage === "av") throw new Error("tjänsten är avstängd");
    const a = await lagrat(token);
    const nu = new Date().toISOString();
    await t.lagring.uppdatera(a.id, { status: "skickad", betald: nu, skickad: nu, skickadDatum: idagSverige() });
    await t.lagring.laggTillBetalning({
      id: crypto.randomUUID(), arendeId: a.id, kortId: a.kortId, typ: "betalning", belopp: 600, orsak: null,
      stripeId: `cs_test_${a.id}`, stripeBetalning: `pi_test_${a.id}`, status: "klar", skapad: nu, uppdaterad: nu,
    });
    return { t, a, g, sid };
  }

  it("granskas alltid när betalning är på, även utan GRANSKARE_EPOST", async () => {
    const { g } = await granskasMedBetalning();
    const vy = await (await json(granska, { token: g })).json();
    expect(vy).toMatchObject({ status: "vantar_granskning", betalningPa: true, uppdragMedKrav: true, manadshyra: 8000 });
    // Kyla 16,5 °C (0–50 %), hyra 8 000: 8 000 × 25 % × 0,5 = 1 000.
    expect(vy.prisforslag).toEqual({ pris: 1000, manad: { min: 0, max: 4000 } });
  });
  it("Skicka till hyresvärden går inte när betalning är på", async () => {
    const { g } = await granskasMedBetalning();
    expect((await json(granska, { token: g, handling: "godkann" })).status).toBe(409);
  });
  it("ett ärende från före betalningen (gratisuppdraget) skickas gratis och kan inte prissättas", async () => {
    // Skapat utan betalning, granskas sedan när betalning har slagits på.
    vi.stubEnv("GRANSKARE_EPOST", "agare@exempel.se");
    const token = await nyttArende();
    const svar = await (await json(bekrafta, { token, skicka: true })).json();
    const g = svar.granskaLank.split("#")[1] as string;
    vi.stubEnv("HALVHYRA_TESTBETALNING", "ja");
    expect(await (await json(granska, { token: g })).json()).toMatchObject({ betalningPa: false, uppdragMedKrav: false });
    expect((await json(granska, { token: g, handling: "pris", pris: "600" })).status).toBe(409);
    expect((await (await json(granska, { token: g, handling: "godkann" })).json()).status).toBe("skickad");
  });
  it("priset måste ligga mellan 195 och 5 000 kr", async () => {
    const { g } = await granskasMedBetalning();
    expect((await json(granska, { token: g, handling: "pris", pris: "194" })).status).toBe(400);
    expect((await json(granska, { token: g, handling: "pris", pris: "5001" })).status).toBe(400);
    expect((await json(granska, { token: g, handling: "pris", pris: "abc" })).status).toBe(400);
  });
  it.each([195, 5000])("priset %s kr godtas", async (pris) => {
    const { g } = await granskasMedBetalning();
    const vy = await (await json(granska, { token: g, handling: "pris", pris: String(pris) })).json();
    expect(vy).toMatchObject({ status: "vantar_betalning", pris });
  });
  it("ett ärende med uppdraget med krav skickas aldrig gratis, inte ens när betalning slagits av", async () => {
    const { g } = await granskasMedBetalning();
    vi.unstubAllEnvs();
    // Betalning är av igen, men kunden har godkänt uppdraget med krav: vyn säger det så att knappen kan döljas.
    expect(await (await json(granska, { token: g })).json()).toMatchObject({ betalningPa: false, uppdragMedKrav: true });
    const svar = await json(granska, { token: g, handling: "godkann" });
    expect(svar.status).toBe(409);
    expect((await svar.json()).meddelande).toBe(
      "Kunden har godkänt ett uppdrag med betalning. Ärendet kan inte skickas gratis – avvisa det eller vänta tills betalning är på igen.",
    );
    const avvisad = await (await json(granska, { token: g, handling: "avvisa", orsak: "Vi kan tyvärr inte ta ärendet." })).json();
    expect(avvisad.status).toBe("avvisad");
  });
  it("Skicka till hyresvärden-meddelandet pekar på priset när betalning är på", async () => {
    const { g } = await granskasMedBetalning();
    expect((await (await json(granska, { token: g, handling: "godkann" })).json()).meddelande).toBe(
      "Sätt ett pris och skicka betalningslänken i stället.",
    );
  });
  it("med ett pris väntar ärendet på betalning, och länken visas i testläge", async () => {
    const { g, sid } = await granskasMedBetalning();
    const vy = await (await json(granska, { token: g, handling: "pris", pris: "600" })).json();
    expect(vy).toMatchObject({ status: "vantar_betalning", pris: 600, betald: null });
    expect(vy.betalaLank).toMatch(/^http:\/\/localhost:3000\/betala#[a-z0-9]{10}\./);
    expect((await json(granska, { token: g, handling: "pris", pris: "700" })).status).toBe(409);
    const kund = await (await json(sida, { token: sid })).json();
    expect(kund).toMatchObject({ status: "vantar_betalning", pris: 600, betald: false });
    expect(kund.betalaLank).toBe(vy.betalaLank);
  });
  it("krav, utfall och återbetalning kräver ett betalt ärende", async () => {
    const { g } = await granskasMedBetalning();
    const svar = async (body: Record<string, unknown>) => {
      const r = await json(granska, { token: g, ...body });
      return { status: r.status, meddelande: (await r.json()).meddelande };
    };
    expect(await svar({ handling: "krav", belopp: "100" })).toEqual({ status: 409, meddelande: "Inget krav väntar på granskning." });
    expect(await svar({ handling: "utfall", utfall: "nej" })).toEqual({ status: 409, meddelande: "Ärendet är inte betalt än." });
    expect(await svar({ handling: "utfall", utfall: "ja", belopp: "500" })).toEqual({ status: 409, meddelande: "Ärendet är inte betalt än." });
    expect(await svar({ handling: "allt_tillbaka" })).toEqual({ status: 409, meddelande: "Ärendet är inte betalt än." });
    expect((await svar({ handling: "utfall", utfall: "kanske" })).status).toBe(400);
  });
  it("ett krav som redan är skickat kan inte godkännas igen", async () => {
    const { t, a, g } = await betaltArende();
    await t.lagring.uppdatera(a.id, { kravStatus: "skickat", kravBelopp: 300, kravSkickad: idagSverige() });
    const svar = await json(granska, { token: g, handling: "krav", belopp: "300" });
    expect(svar.status).toBe(409);
    expect((await svar.json()).meddelande).toBe("Kravet är redan skickat.");
  });
  it("utfallet Nej på ett betalt ärende betalar tillbaka hela priset", async () => {
    const { g } = await betaltArende();
    const vy = await (await json(granska, { token: g, handling: "utfall", utfall: "nej" })).json();
    expect(vy).toMatchObject({ utfall: "nej" });
    expect(vy.betalningar.find((b: { typ: string }) => b.typ === "aterbetalning")).toMatchObject({ belopp: 600, orsak: "nej", status: "klar" });
  });
  it("ett andra, identiskt klick på Betala tillbaka allt ger 409 och ingen andra återbetalning", async () => {
    const { g } = await betaltArende();
    const forsta = await (await json(granska, { token: g, handling: "allt_tillbaka" })).json();
    expect(forsta.status).toBe("avbruten");
    expect(forsta.betalningar.filter((b: { typ: string }) => b.typ === "aterbetalning")).toHaveLength(1);
    const andra = await json(granska, { token: g, handling: "allt_tillbaka" });
    expect(andra.status).toBe(409);
    const vy = await (await json(granska, { token: g })).json();
    expect(vy.betalningar.filter((b: { typ: string }) => b.typ === "aterbetalning")).toHaveLength(1);
  });
  it("kundens vy innehåller varken prisförslag eller betalningsrader", async () => {
    const { sid } = await betaltArende();
    const kund = await (await json(sida, { token: sid })).json();
    expect(kund).toMatchObject({ betald: true, pris: 600 });
    expect(kund).not.toHaveProperty("prisforslag");
    expect(kund).not.toHaveProperty("betalningar");
    expect(kund).not.toHaveProperty("manadshyra");
  });
});
