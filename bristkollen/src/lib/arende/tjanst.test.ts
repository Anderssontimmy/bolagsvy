import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  betalaToken,
  betalningPa,
  granskaToken,
  hamtaTjanster,
  lasBetalaToken,
  lasGranskaToken,
  lasSidaToken,
  saljare,
  sidaToken,
  skapaKortId,
  utskickLage,
} from "./tjanst";

const SKARP = {
  RESEND_API_KEY: "re", UTSKICK_FRAN: "a@b.se", SUPABASE_URL: "https://x", SUPABASE_SECRET_KEY: "s",
  SVAR_DOMAN: "svar.b.se", RESEND_WEBHOOK_SECRET: "whsec_x", CRON_SECRET: "c", LANK_HEMLIGHET: "l",
};

describe("läge", () => {
  it("är skarpt bara när alla nycklar finns", () => {
    expect(utskickLage(SKARP)).toBe("skarp");
    expect(utskickLage({ ...SKARP, LANK_HEMLIGHET: undefined, NODE_ENV: "production" })).toBe("av");
  });
  it("är test lokalt och med HALVHYRA_TESTLAGE=ja", () => {
    expect(utskickLage({ NODE_ENV: "development" })).toBe("test");
    expect(utskickLage({ NODE_ENV: "production", HALVHYRA_TESTLAGE: "ja" })).toBe("test");
    expect(utskickLage({ NODE_ENV: "production" })).toBe("av");
  });
});

describe("token och kortId", () => {
  it("kortId har 10 tecken utan lättförväxlade tecken", () => {
    for (let i = 0; i < 50; i++) expect(skapaKortId()).toMatch(/^[a-km-np-z2-9]{10}$/);
  });
  it("sidtoken går att läsa med rätt hemlighet men inte ändras", () => {
    const token = sidaToken("abcde23456", "hemlis");
    expect(lasSidaToken(token, "hemlis")).toBe("abcde23456");
    expect(lasSidaToken(token, "annan")).toBeNull();
    expect(lasSidaToken(token.replace("abcde23456", "abcde23457"), "hemlis")).toBeNull();
    expect(lasSidaToken("skräp", "hemlis")).toBeNull();
  });
});

describe("granskningslänk", () => {
  it("går att läsa men kan inte användas som sidlänk, eller tvärtom", () => {
    const g = granskaToken("abcde23456", "hemlis");
    expect(lasGranskaToken(g, "hemlis")).toBe("abcde23456");
    expect(lasGranskaToken(g, "annan")).toBeNull();
    expect(lasSidaToken(g, "hemlis")).toBeNull();
    expect(lasGranskaToken(sidaToken("abcde23456", "hemlis"), "hemlis")).toBeNull();
  });
});

describe("betalning", () => {
  const SKARP = {
    NODE_ENV: "production",
    RESEND_API_KEY: "re",
    UTSKICK_FRAN: "Halvhyra.se <anmalan@halvhyra.se>",
    SUPABASE_URL: "https://p.supabase.co",
    SUPABASE_SECRET_KEY: "sb",
    SVAR_DOMAN: "halvhyra.se",
    RESEND_WEBHOOK_SECRET: "wh",
    CRON_SECRET: "cr",
    LANK_HEMLIGHET: "lh",
  };
  const STRIPE = {
    STRIPE_SECRET_KEY: "sk_live_x",
    STRIPE_WEBHOOK_SECRET: "whsec_x",
    SALJARE_NAMN: "TK innovations",
    SALJARE_ADRESS: "Eskilstuna",
    GRANSKARE_EPOST: "agare@exempel.se",
  };

  // Varningen vid halv inställning ska inte skräpa ner testutskriften.
  let varna: MockInstance<typeof console.warn>;
  beforeEach(() => {
    varna = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("är av i skarpt läge utan Stripe-nycklar eller granskare", () => {
    const t = hamtaTjanster(SKARP);
    expect(t.lage === "skarp" && t.betalning).toBeNull();
    expect(betalningPa(SKARP)).toBe(false);
    expect(betalningPa({ ...SKARP, ...STRIPE, GRANSKARE_EPOST: "" })).toBe(false);
  });
  it("är på utan säljaruppgifter: då visas inga (ägarens val 2026-12-03)", () => {
    const utan = { ...SKARP, ...STRIPE, SALJARE_NAMN: undefined, SALJARE_ADRESS: undefined };
    expect(betalningPa(utan)).toBe(true);
    expect(saljare(utan)).toBeNull();
    const t = hamtaTjanster(utan);
    expect(t.lage === "skarp" && t.betalning?.webhookHemlighet).toBe("whsec_x");
    expect(t.lage === "skarp" && t.betalning?.saljare).toBeNull();
    // Bara den ena räcker inte för att visa dem.
    expect(saljare({ ...SKARP, ...STRIPE, SALJARE_ADRESS: "  " })).toBeNull();
  });
  it("är på i skarpt läge när allt finns", () => {
    const t = hamtaTjanster({ ...SKARP, ...STRIPE });
    expect(t.lage === "skarp" && t.betalning?.saljare).toEqual({ namn: "TK innovations", adress: "Eskilstuna" });
    expect(t.lage === "skarp" && t.betalning?.webhookHemlighet).toBe("whsec_x");
    expect(betalningPa({ ...SKARP, ...STRIPE })).toBe(true);
    expect(saljare({ ...SKARP, ...STRIPE })).toEqual({ namn: "TK innovations", adress: "Eskilstuna" });
  });
  it("testläge: på bara med HALVHYRA_TESTBETALNING=ja, med låtsas-Stripe och testsäljare", () => {
    const av = hamtaTjanster({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production" });
    expect(av.lage === "test" && av.betalning).toBeNull();
    const pa = hamtaTjanster({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production", HALVHYRA_TESTBETALNING: "ja" });
    expect(pa.lage === "test" && pa.betalning?.webhookHemlighet).toBe("whsec_test");
    expect(betalningPa({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production", HALVHYRA_TESTBETALNING: "ja" })).toBe(true);
    expect(saljare({ HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production", HALVHYRA_TESTBETALNING: "ja" })?.namn).toBe("Testsäljare");
  });
  it("trimmar värdena när de används, så att till exempel ett radbrytningstecken efter en hemlighet inte följer med", () => {
    const env = { ...SKARP, ...STRIPE, SALJARE_NAMN: "  TK innovations ", SALJARE_ADRESS: " Eskilstuna\n", STRIPE_WEBHOOK_SECRET: "whsec_x\n", STRIPE_SECRET_KEY: " sk_live_x\n" };
    expect(saljare(env)).toEqual({ namn: "TK innovations", adress: "Eskilstuna" });
    const t = hamtaTjanster(env);
    expect(t.lage === "skarp" && t.betalning?.saljare).toEqual({ namn: "TK innovations", adress: "Eskilstuna" });
    expect(t.lage === "skarp" && t.betalning?.webhookHemlighet).toBe("whsec_x");
  });
  it("är av om någon av de tre variablerna saknas eller bara är blank", () => {
    for (const namn of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "GRANSKARE_EPOST"]) {
      expect(betalningPa({ ...SKARP, ...STRIPE, [namn]: undefined }), `${namn} saknas`).toBe(false);
      expect(betalningPa({ ...SKARP, ...STRIPE, [namn]: "   " }), `${namn} är blank`).toBe(false);
    }
    const t = hamtaTjanster({ ...SKARP, ...STRIPE, GRANSKARE_EPOST: undefined });
    expect(t.lage === "skarp" && t.betalning).toBeNull();
  });
  it("varnar en gång, med bara namnen på det som saknas, när inställningen är halv", async () => {
    vi.resetModules(); // ny modul, så att varningen inte redan är utskriven av ett tidigare test
    const { betalningPa: pa } = await import("./tjanst");
    const halv = { ...SKARP, ...STRIPE, STRIPE_WEBHOOK_SECRET: "   ", GRANSKARE_EPOST: undefined };
    expect(pa(halv)).toBe(false);
    expect(pa(halv)).toBe(false);
    expect(varna).toHaveBeenCalledTimes(1);
    const text = String(varna.mock.calls[0][0]);
    expect(text).toBe("Betalning är avstängd – saknas: STRIPE_WEBHOOK_SECRET, GRANSKARE_EPOST");
    for (const varde of ["sk_live_x", "whsec_x", "TK innovations", "Eskilstuna", "agare@exempel.se"]) {
      expect(text).not.toContain(varde);
    }
  });
  it("varnar inte när betalning aldrig har ställts in, och inte när allt finns", async () => {
    vi.resetModules();
    const { betalningPa: pa } = await import("./tjanst");
    expect(pa(SKARP)).toBe(false);
    // Bara säljaruppgifter, inga Stripe-nycklar: ingen har försökt slå på betalning.
    expect(pa({ ...SKARP, SALJARE_NAMN: "TK innovations", SALJARE_ADRESS: "Eskilstuna" })).toBe(false);
    expect(pa({ ...SKARP, ...STRIPE })).toBe(true);
    expect(varna).not.toHaveBeenCalled();
  });
  it("testläget använder samma låtsas-Stripe i varje anrop, så att den minns mellan förfrågningar", () => {
    const env = { HALVHYRA_TESTLAGE: "ja", NODE_ENV: "production", HALVHYRA_TESTBETALNING: "ja" };
    const stripe = (t: ReturnType<typeof hamtaTjanster>) => (t.lage === "test" ? t.betalning?.stripe : undefined);
    const forsta = stripe(hamtaTjanster(env));
    expect(forsta).toBeDefined();
    expect(stripe(hamtaTjanster(env))).toBe(forsta);
  });
  it("betalningstoken fungerar inte som sid- eller granskningstoken, och tvärtom", () => {
    const b = betalaToken("abcde23456", "hemlis");
    expect(lasBetalaToken(b, "hemlis")).toBe("abcde23456");
    expect(lasBetalaToken(sidaToken("abcde23456", "hemlis"), "hemlis")).toBeNull();
    expect(lasBetalaToken(granskaToken("abcde23456", "hemlis"), "hemlis")).toBeNull();
    expect(lasBetalaToken(b, "annan")).toBeNull();
  });
});
