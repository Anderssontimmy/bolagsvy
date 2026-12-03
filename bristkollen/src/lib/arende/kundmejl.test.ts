import { describe, expect, it } from "vitest";
import { RESERV_TOLKNING } from "@/lib/ai/typer";
import { kronorSpann } from "@/lib/format";
import { kundMejl, mejlGranskare, mejlSvar, uppskattningText } from "./kundmejl";
import { exempelArende } from "./testdata";
import { UPPDRAG_MED_KRAV_VERSION } from "./validering";

const LANK = "https://halvhyra.se/arende#abc";
const a = exempelArende({ status: "skickad", skickad: "2026-12-01T09:00:00.000Z", skickadDatum: "2026-12-01" });

describe("mejl till kunden", () => {
  it.each(["granskas", "avvisad", "skickad", "paminnelse1", "paminnelse2", "ingetSvar", "arAtgardad", "avslutat"] as const)(
    "%s har ämne, länk och hälsning",
    (typ) => {
      const m = kundMejl(typ, a, LANK, "2026-12-20");
      expect(m.amne.length).toBeGreaterThan(5);
      expect(m.text).toContain(LANK);
      expect(m.text.startsWith("Hej Anna Andersson!")).toBe(true);
    },
  );
  it("påminner om att betala hyran när anmälan är skickad", () => {
    expect(kundMejl("skickad", a, LANK, "2026-12-01").text).toContain("Håll aldrig inne hyran");
  });
  it("visar hela svaret och nämner inte AI när ingen AI har sammanfattat", () => {
    const m = mejlSvar(a, RESERV_TOLKNING, LANK, "Hej Anna! Vi skickar en tekniker på torsdag.");
    expect(m.amne).toBe("Exempelbostäder AB har svarat på din anmälan");
    expect(m.text).toContain("Hej Anna! Vi skickar en tekniker på torsdag.");
    expect(m.text).not.toMatch(/AI/);
    expect(m.text).not.toContain(RESERV_TOLKNING.sammanfattning);
    expect(m.text).toContain(LANK);
  });
  it("kortar mycket långa svar och hänvisar till ärendesidan", () => {
    const m = mejlSvar(a, RESERV_TOLKNING, LANK, "x".repeat(10_000));
    expect(m.text.length).toBeLessThan(5000);
    expect(m.text).toContain("Hela svaret finns på ärendesidan.");
  });
  it("visar AI-sammanfattningen och hyresvärdens fråga", () => {
    const m = mejlSvar(a, { sammanfattning: "De kommer på torsdag.", kategori: "fragar", fraga: "Är du hemma?" }, LANK, "Originaltext");
    expect(m.amne).toBe("Exempelbostäder AB har svarat på din anmälan");
    expect(m.text).toContain("De kommer på torsdag.");
    expect(m.text).toContain("gjord av AI");
    expect(m.text).toContain("Hyresvärden frågar: Är du hemma?");
  });
});

describe("uppskattning", () => {
  const avslutat = exempelArende({
    status: "atgardad",
    brist: "kyla",
    temperatur: 16,
    skickadDatum: "2026-12-01",
    atgardad: "2026-12-31",
    manadshyra: 9000,
  });
  it("räknar som kalkylatorn: 9 000 kr × 5–25 % × 30 dagar ÷ 30", () => {
    expect(uppskattningText(avslutat, "2027-01-02")).toBe(
      `Uppskattning – ingen garanti: hyran kan sänkas med ungefär ${kronorSpann({ min: 450, max: 2250 })} för 30 dagar (5–25 % av månadshyran).`,
    );
  });
  it("ger null utan månadshyra eller när kalkylatorn inte kan räkna", () => {
    expect(uppskattningText({ ...avslutat, manadshyra: null }, "2027-01-02")).toBeNull();
    expect(uppskattningText({ ...avslutat, temperatur: null }, "2027-01-02")).toBeNull();
  });
});

describe("granskning", () => {
  it("berättar för kunden att vi går igenom anmälan och att det är bråttom", () => {
    const m = kundMejl("granskas", a, LANK, "2026-12-01");
    expect(m.amne).toBe("Vi går igenom din anmälan");
    expect(m.text).toContain("Du får ett mejl när den är skickad.");
    expect(m.text).toContain("Håll aldrig inne hyran");
  });
  it("lovar inget utskick före betalning när kunden godkänt uppdraget med krav", () => {
    const saljare = { namn: "TK innovations", adress: "Eskilstuna" };
    const m = kundMejl("granskas", { ...a, uppdragVersion: UPPDRAG_MED_KRAV_VERSION }, LANK, "2026-12-01", { betalaLank: "", saljare });
    expect(m.amne).toBe("Vi går igenom din anmälan");
    expect(m.text).toContain(
      "Tack för din anmälan. Vi går igenom den och mejlar dig ett pris. Ingenting skickas till Exempelbostäder AB förrän du har betalat.",
    );
    expect(m.text).not.toContain("Du får ett mejl när den är skickad.");
    expect(m.text).not.toContain("så snart vi har kontrollerat den");
    expect(m.text).toContain("Håll aldrig inne hyran");
    expect(m.text).toContain(LANK);
  });
  it("texten följer kundens uppdrag, inte om betalning råkar vara på eller av just nu", () => {
    const saljare = { namn: "TK innovations", adress: "Eskilstuna" };
    // Gratisuppdraget: skickas utan betalning, även om betalning har slagits på sedan dess.
    const gratis = kundMejl("granskas", a, LANK, "2026-12-01", { betalaLank: "", saljare });
    expect(gratis.text).toContain("Du får ett mejl när den är skickad.");
    expect(gratis.text).not.toContain("mejlar dig ett pris");
    // Uppdraget med krav: betalning först, även om betalning har slagits av sedan dess.
    const medKrav = kundMejl("granskas", { ...a, uppdragVersion: UPPDRAG_MED_KRAV_VERSION }, LANK, "2026-12-01");
    expect(medKrav.text).toContain("mejlar dig ett pris");
    expect(medKrav.text).not.toContain("Du får ett mejl när den är skickad.");
  });
  it("skickar ägarens förklaring när anmälan avvisas", () => {
    const m = kundMejl("avvisad", { ...a, avvisadOrsak: "Hyresvärdens adress verkar fel." }, LANK, "2026-12-01");
    expect(m.amne).toBe("Vi kan inte skicka din anmälan");
    expect(m.text).toContain("Hyresvärdens adress verkar fel.");
    expect(m.text).toContain("/anmal");
  });
  it("ger granskaren allt som behövs och länken", () => {
    const m = mejlGranskare(a, 2, "https://halvhyra.se/granska#abc");
    expect(m.amne).toBe(`Ny anmälan att granska: ${a.amne}`);
    for (const del of [a.kundNamn, a.kundEpost, a.hyresvardNamn, a.hyresvardEpost, "2 foton", "https://halvhyra.se/granska#abc", a.brevtext]) {
      expect(m.text).toContain(del);
    }
  });
  it("varnar granskaren för att vidarebefordra mejlet, före länken", () => {
    const m = mejlGranskare(a, 0, "https://halvhyra.se/granska#abc");
    const varning = "Vidarebefordra inte det här mejlet – länken ger full tillgång till ärendet.";
    expect(m.text).toContain(varning);
    expect(m.text.indexOf(varning)).toBeLessThan(m.text.indexOf("https://halvhyra.se/granska#abc"));
  });
});
