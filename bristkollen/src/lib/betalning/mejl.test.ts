import { describe, expect, it } from "vitest";
import { exempelArende } from "@/lib/arende/testdata";
import { kronor, kronorSpann, tidText } from "@/lib/format";
import {
  kvittoText,
  mejlAterbetalning,
  mejlAterbetalningMisslyckades,
  mejlAtgardadBetald,
  mejlAtgardadSammaDag,
  mejlBetalningPaminnelse,
  mejlBetalningslank,
  mejlBetaltEjSkickat,
  mejlGranskareKrav,
  mejlGranskareVarning,
  mejlKravSkickat,
  mejlObetaldStangd,
  mejlUtfallJa,
  mejlUtfallNej,
} from "./mejl";

const LANK = "https://halvhyra.se/arende#abc";
const BETALA = "https://halvhyra.se/betala#xyz";
const a = exempelArende({
  status: "atgardad",
  pris: 900,
  prisSatt: "2026-12-01",
  betalaSenast: "2026-12-15",
  betald: "2026-12-02T10:00:00.000Z",
  atgardad: "2026-12-31",
  kravStatus: "skickat",
  kravFran: "2026-12-01",
  kravTill: "2026-12-31",
  kravMin: 900,
  kravMax: 3150,
  kravBelopp: 3150,
  kravSkickad: "2027-01-03",
  garantiSlut: "2027-03-04",
  utfallBelopp: 600,
});

describe("mejl till kunden om betalning", () => {
  const alla = [
    mejlBetalningslank(a, LANK, BETALA),
    mejlBetalningPaminnelse(a, LANK, BETALA),
    mejlObetaldStangd(a, LANK),
    mejlAtgardadBetald(a, LANK),
    mejlAtgardadSammaDag(a, LANK),
    mejlKravSkickat(a, LANK),
    mejlUtfallJa(a, LANK),
    mejlUtfallNej(a, LANK),
    mejlAterbetalning(a, 300, "mellanskillnad", LANK),
  ];
  it("har hälsning, ämne och länk till ärendesidan", () => {
    for (const m of alla) {
      expect(m.text.startsWith("Hej Anna Andersson!")).toBe(true);
      expect(m.amne.length).toBeGreaterThan(5);
      expect(m.text).toContain(LANK);
    }
  });
  it("lovar aldrig ett visst utfall och råder aldrig att hålla inne hyran", () => {
    for (const m of alla) {
      expect(m.text).not.toMatch(/garanterar|vi lovar|du får sänkt hyra/i);
      expect(m.text).not.toMatch(/håll inne hyran|hålla inne hyran/i);
      expect(m.text).not.toMatch(/§|jordabalken|hyresgästföreningen/i);
    }
  });
  it("betalningslänken har pris utan moms, vad som ingår, garantin och sista dag", () => {
    const m = mejlBetalningslank(a, LANK, BETALA);
    expect(m.amne).toBe("Din anmälan är granskad – pris 900 kr");
    for (const del of [BETALA, "900 kr", "Ingen moms tillkommer.", "uppskattning", "60 dagar", "mellanskillnaden", "15 december 2026", "Håll aldrig inne hyran", "Vi kan inte lova att hyresvärden går med på sänkt hyra"]) {
      expect(m.text).toContain(del);
    }
  });
  it("påminnelsen har länken och sista dag", () => {
    const m = mejlBetalningPaminnelse(a, LANK, BETALA);
    expect(m.text).toContain(BETALA);
    expect(m.amne).toContain("15 december 2026");
  });
  it("åtgärdat samma dag förklarar att ingen period finns och lovar inget", () => {
    const m = mejlAtgardadSammaDag(a, LANK);
    expect(m.text).toContain("samma dag som vi skickade anmälan");
    expect(m.text).toContain("31 december 2026");
    expect(m.text).toContain("Vi går igenom ärendet och hör av oss.");
  });
  it("kravet: belopp, period och garantins sista dag", () => {
    const m = mejlKravSkickat(a, LANK);
    for (const del of [kronor(3150), "1 december 2026", "31 december 2026", "4 mars 2027", "före 4 mars 2027"]) expect(m.text).toContain(del);
    expect(m.text).toContain("3\xa0150 kr");
  });
  it("utfall ja nämner nedsättningen och att hyran ska betalas som vanligt", () => {
    const m = mejlUtfallJa(a, LANK);
    expect(m.text).toContain("en nedsättning av hyran på 600 kr");
    expect(m.text).toContain("Håll aldrig inne hyran");
  });
  it("nej nämner hyresnämnden och återbetalningen", () => {
    expect(mejlUtfallNej(a, LANK).text).toMatch(/hyresnämnden/);
    expect(mejlUtfallNej(a, LANK).text).toMatch(/betalar vi tillbaka hela beloppet/);
  });
  it("nej: återbetalningsmejlet skickas först, så beskedet lovar ett mejl om återbetalningen och inte att pengarna är på väg", () => {
    const text = mejlUtfallNej(a, LANK).text;
    expect(text).toContain("Du får ett separat mejl om återbetalningen.");
    expect(text).not.toContain("när pengarna är på väg");
  });
  it("återbetalningen förklarar orsaken", () => {
    expect(mejlAterbetalning(a, 300, "mellanskillnad", LANK).text).toContain("mellanskillnaden, 300 kr");
    expect(mejlAterbetalning(a, 900, "utgatt", LANK).text).toContain("inom 60 dagar");
    expect(mejlAterbetalning(a, 900, "dubbel", LANK).text).toContain("två gånger");
    expect(mejlAterbetalning(a, 900, "nej", LANK).amne).toBe("Vi betalar tillbaka 900 kr");
  });
});

describe("kvitto", () => {
  it("har belopp, ingen moms, ärende och säljare", () => {
    const k = kvittoText(a, { namn: "TK innovations", adress: "Eskilstuna" });
    for (const del of ["Kvitto", "900 kr", "Ingen moms tillkommer.", "abcde23456", "TK innovations, Eskilstuna"]) expect(k).toContain(del);
  });
  it("utan säljaruppgifter står ingen säljarrad", () => {
    expect(kvittoText(a, null)).not.toContain("Säljare");
  });
});

describe("mejl till ägaren", () => {
  it("kravet att granska har period, spann och länk", () => {
    const vantar = exempelArende({ ...a, kravStatus: "vantar_granskning" });
    const m = mejlGranskareKrav(vantar, "https://halvhyra.se/granska#g");
    for (const del of ["Ingenting har skickats", "1 december 2026", "31 december 2026", kronorSpann({ min: 900, max: 3150 }), "https://halvhyra.se/granska#g"]) {
      expect(m.text).toContain(del);
    }
  });
  it("utan spann står högsta tillåtna belopp", () => {
    const m = mejlGranskareKrav({ ...a, kravMin: null, kravMax: null, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-16" }, "x");
    expect(m.text).toContain(`högst ${kronor(4500)}`);
  });
  it("utan spann och med en period på 0 dagar står att perioden är för kort", () => {
    const m = mejlGranskareKrav({ ...a, kravMin: null, kravMax: null, kravFran: "2026-12-01", kravTill: "2026-12-01" }, "x");
    expect(m.text).toContain("Perioden är för kort för ett krav");
    expect(m.text).not.toContain("högst");
  });
  it("med spann 0–0 för en period på 0 dagar står att perioden är för kort, inget spann", () => {
    const m = mejlGranskareKrav({ ...a, kravMin: 0, kravMax: 0, kravFran: "2026-12-01", kravTill: "2026-12-01" }, "x");
    expect(m.text).toContain("Perioden är för kort för ett krav");
    expect(m.text).not.toContain("0–0");
    expect(m.text).not.toContain("Spann från kalkylatorn");
  });
  it("varningen nämner sista dagen och beloppet som betalas tillbaka", () => {
    const m = mejlGranskareVarning(a, "x");
    expect(m.text).toContain("4 mars 2027");
    expect(m.text).toContain("900 kr");
  });
  it("misslyckad återbetalning nämner belopp och ärende", () => {
    const m = mejlAterbetalningMisslyckades(a, 300, "x");
    expect(m.text).toContain("300 kr");
    expect(m.amne).toContain("abcde23456");
    expect(m.text).toContain("Vi försöker igen i morgon");
    expect(m.text).toContain("Händer det igen: kontrollera betalningen i Stripe.");
  });
  it("en återbetalning som Stripe avvisar för gott säger att vi inte försöker igen, utan ett överflödigt sista stycke", () => {
    const m = mejlAterbetalningMisslyckades(a, 300, "x", true);
    expect(m.text).toContain("Vi försöker inte igen");
    expect(m.text).toContain("Stripe avvisar återbetalningen för gott – kontrollera i Stripe.");
    expect(m.text).not.toContain("Vi försöker igen i morgon");
    expect(m.text).not.toContain("Händer det igen");
    expect(m.text).toContain("Vidarebefordra inte det här mejlet");
  });
  it("betalt ärende som inte kunde skickas: ämne, vad som hänt, att vi försöker igen och vägen till full återbetalning", () => {
    const m = mejlBetaltEjSkickat(a, "https://halvhyra.se/granska#g");
    expect(m.amne).toBe(`Betalt ärende kunde inte skickas: ${a.amne}`);
    expect(m.text).toContain(`Ärende abcde23456 (Anna Andersson) är betalt sedan ${tidText(a.betald as string)} men anmälan till Exempelbostäder AB har inte gått att skicka.`);
    expect(m.text).toContain("Vi försöker igen varje natt.");
    expect(m.text).toContain("om det inte går att skicka kan du betala tillbaka allt på granskningssidan.");
    expect(m.text).toContain("https://halvhyra.se/granska#g");
  });
  it("alla mejl med granskningslänk varnar för att vidarebefordra dem, före länken", () => {
    const lank = "https://halvhyra.se/granska#g";
    const varning = "Vidarebefordra inte det här mejlet – länken ger full tillgång till ärendet.";
    const mejl = [
      mejlGranskareKrav(exempelArende({ ...a, kravStatus: "vantar_granskning" }), lank),
      mejlGranskareVarning(a, lank),
      mejlAterbetalningMisslyckades(a, 300, lank),
      mejlBetaltEjSkickat(a, lank),
    ];
    for (const m of mejl) {
      expect(m.text).toContain(varning);
      expect(m.text.indexOf(varning)).toBeLessThan(m.text.indexOf(lank));
    }
  });
});
