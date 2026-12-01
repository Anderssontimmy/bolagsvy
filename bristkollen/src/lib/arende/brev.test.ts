import { describe, expect, it } from "vitest";
import { skapaBekraftelse, skapaBrev, skapaKrav, skapaKundsvar, skapaPaminnelse } from "./brev";
import { ANMALAN, exempelArende } from "./testdata";

describe("skapaBrev", () => {
  const brev = skapaBrev(ANMALAN);

  it("har ett ämne med brist, adress och lägenhetsnummer", () => {
    expect(brev.amne).toBe("Anmälan om brist: Kallt i lägenheten – Storgatan 12, lgh 1102");
  });

  it("innehåller hyresgästens uppgifter, bristen och kravet", () => {
    for (const rad of [
      "Till Exempelbostäder AB",
      "Hyresgäst: Anna Andersson",
      "Adress: Storgatan 12, 123 45 Exempelstad",
      "Lägenhetsnummer: 1102",
      "Brist: Kallt i lägenheten",
      "Uppmätt temperatur inomhus: 16,5 °C",
      "Bristen har funnits sedan: 1 november 2026",
      "Elementen i vardagsrummet och sovrummet är kalla.",
      "Jag ber er att åtgärda bristen så snart som möjligt.",
      "Jag begär nedsättning av hyran från och med den dag ni tar emot den här anmälan",
    ]) {
      expect(brev.text).toContain(rad);
    }
  });

  it("säger att svar går till oss och vidare till hyresgästen", () => {
    expect(brev.text).toContain("Svara på det här mejlet, så når svaret mig.");
    expect(brev.text).toContain("Vid besök i lägenheten når ni mig också på 070-123 45 67.");
    expect(brev.text).toMatch(/skickas via Halvhyra\.se \(halvhyra\.se\) på uppdrag av Anna Andersson/);
    expect(brev.text).toContain("Svar på det här mejlet går till Halvhyra.se, som för det vidare till Anna Andersson.");
  });

  it("har ingen temperaturrad för andra brister och nämner inte telefon när den saknas", () => {
    const annan = skapaBrev({ ...ANMALAN, brist: "hiss", temperatur: null, telefon: null });
    expect(annan.text).not.toContain("temperatur");
    expect(annan.text).not.toContain("Vid besök");
  });
});

describe("skapaBekraftelse", () => {
  it("innehåller länken, mottagaren och hela anmälan", () => {
    const brev = skapaBrev(ANMALAN);
    const mejl = skapaBekraftelse(ANMALAN, brev, "https://exempel.se/anmal/bekrafta#abc", false);
    expect(mejl.amne).toBe("Bekräfta din anmälan till Exempelbostäder AB");
    expect(mejl.text).toContain("https://exempel.se/anmal/bekrafta#abc");
    expect(mejl.text).toContain("felanmalan@exempelbostader.se");
    expect(mejl.text).toContain("Ingenting har skickats än");
    expect(mejl.text).toContain(brev.text);
  });
  it("säger att man granskar och skickar anmälan när betalning är av", () => {
    const mejl = skapaBekraftelse(ANMALAN, skapaBrev(ANMALAN), "https://exempel.se/anmal/bekrafta#abc", false);
    expect(mejl.text).toContain("Öppna länken för att granska och skicka anmälan:");
    expect(mejl.text).not.toContain("förrän du har betalat");
  });
  it("säger att inget skickas före betalning när betalning är på", () => {
    const mejl = skapaBekraftelse(ANMALAN, skapaBrev(ANMALAN), "https://exempel.se/anmal/bekrafta#abc", true);
    expect(mejl.text).toContain(
      "Ingenting har skickats än. Öppna länken för att bekräfta anmälan. Sedan går vi igenom ärendet och mejlar dig ett pris – ingenting skickas till hyresvärden förrän du har betalat:\nhttps://exempel.se/anmal/bekrafta#abc",
    );
    expect(mejl.text).not.toContain("granska och skicka anmälan");
  });
});

describe("påminnelse", () => {
  const a = exempelArende({ status: "skickad", skickadDatum: "2026-12-01" });
  it("hänvisar till anmälan och bifogar den", () => {
    const p = skapaPaminnelse(a, 1);
    expect(p.amne).toBe(`Påminnelse: ${a.amne}`);
    expect(p.text).toContain("den 1 december 2026 och har inte fått något svar.");
    expect(p.text).not.toContain("andra påminnelse");
    expect(p.text).toContain(a.brevtext);
  });
  it("säger att det är andra påminnelsen", () => {
    const p = skapaPaminnelse(a, 2);
    expect(p.amne).toBe(`Påminnelse 2: ${a.amne}`);
    expect(p.text).toContain("Det här är min andra påminnelse.");
  });
});

it("skickar kundens svar oförändrat med namn och sidfot", () => {
  const a = exempelArende({ status: "besvarad" });
  const s = skapaKundsvar(a, "Torsdag mellan 8 och 12 går bra.");
  expect(s.amne).toBe(`Sv: ${a.amne}`);
  expect(s.text.startsWith("Torsdag mellan 8 och 12 går bra.\n\nVänliga hälsningar\nAnna Andersson")).toBe(true);
  expect(s.text).toContain("på uppdrag av Anna Andersson");
});

describe("skapaKrav", () => {
  const a = exempelArende({
    status: "atgardad",
    skickadDatum: "2026-12-01",
    atgardad: "2026-12-31",
    kravFran: "2026-12-01",
    kravTill: "2026-12-31",
    kravBelopp: 3150,
    kravSkickad: "2027-01-03",
  });
  const krav = skapaKrav(a);

  it("har ett ämne med brist, adress och lägenhetsnummer", () => {
    expect(krav.amne).toBe("Krav på hyresnedsättning: Kallt i lägenheten – Storgatan 12, lgh 1102");
  });
  it("säger när bristen anmäldes och åtgärdades, belopp, period och sista svarsdag", () => {
    expect(krav.text).toContain("Den 1 december 2026 anmälde jag en brist i min lägenhet: Kallt i lägenheten.");
    expect(krav.text).toContain("Bristen åtgärdades den 31 december 2026.");
    expect(krav.text).toMatch(/Jag begär nedsättning av hyran med 3\s150 kr för tiden 1 december 2026 till och med 31 december 2026\./);
    expect(krav.text).toContain("senast 17 januari 2027");
    expect(krav.text).toContain("Till Exempelbostäder AB");
    expect(krav.text).toContain("Vänliga hälsningar\nAnna Andersson");
  });
  it("säger att bristen finns kvar när den inte är åtgärdad", () => {
    expect(skapaKrav({ ...a, atgardad: null }).text).toContain("Bristen finns fortfarande kvar.");
  });
  it("nämner bara 12 kap. 11 § jordabalken och aldrig att hålla inne hyran", () => {
    // Bara mallen räknas. Den ursprungliga anmälan nedanför är kundens egen text.
    const mall = krav.text.split("---------- Anmälan som skickades")[0];
    expect(mall).toContain("12 kap. 11 § jordabalken");
    expect(mall.match(/§/g)).toHaveLength(1);
    expect(mall).not.toMatch(/inne hyran|innehålla|hyresgästföreningen/i);
  });
  it("kastar ett fel i stället för att skicka ett krav med luckor", () => {
    expect(() => skapaKrav({ ...a, kravBelopp: null })).toThrow("Kravet saknar uppgifter");
    expect(() => skapaKrav({ ...a, kravSkickad: null })).toThrow("Kravet saknar uppgifter");
    expect(() => skapaKrav({ ...a, kravFran: null })).toThrow("Kravet saknar uppgifter");
  });
  it("har sidfoten och den ursprungliga anmälan", () => {
    expect(krav.text).toContain("på uppdrag av Anna Andersson");
    expect(krav.text).toContain(`Ämne: ${a.amne}`);
    expect(krav.text).toContain(a.brevtext);
  });
});
