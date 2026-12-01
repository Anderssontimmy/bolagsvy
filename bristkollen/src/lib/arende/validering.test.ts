import { describe, expect, it } from "vitest";
import { ANMALAN } from "./testdata";
import {
  arUppdragMedKrav,
  UPPDRAG_MED_KRAV_TEXT,
  UPPDRAG_MED_KRAV_VERSION,
  UPPDRAG_TEXT,
  UPPDRAG_VERSION,
  valideraAnmalan,
  valideraAtgardad,
  valideraAvvisning,
  valideraBelopp,
  valideraKundsvar,
} from "./validering";

const IDAG = "2026-11-25";
const indata = (andringar: Record<string, unknown> = {}) => ({ ...ANMALAN, uppdrag: true, ...andringar });

describe("valideraAnmalan", () => {
  it("godkänner giltiga uppgifter och normaliserar dem", () => {
    const r = valideraAnmalan(indata({ epost: " Anna@Exempel.SE ", postnummer: "123 45" }), IDAG);
    expect(r).toEqual({ ok: true, spam: false, data: { ...ANMALAN, epost: "anna@exempel.se" } });
  });

  it("tar bort radbrytningar i fält som ska vara en rad", () => {
    const r = valideraAnmalan(indata({ namn: "Anna\r\nBcc: x@y.se" }), IDAG);
    expect(r.ok && !r.spam && r.data.namn).toBe("Anna Bcc: x@y.se");
  });

  it("behåller radbrytningar i beskrivningen", () => {
    const r = valideraAnmalan(indata({ beskrivning: "Rad ett\r\nRad två är också här" }), IDAG);
    expect(r.ok && !r.spam && r.data.beskrivning).toBe("Rad ett\nRad två är också här");
  });

  it("gör telefon frivillig och struntar i temperatur för andra brister", () => {
    const r = valideraAnmalan(indata({ telefon: "", brist: "hiss", temperatur: 12 }), IDAG);
    expect(r.ok && !r.spam && [r.data.telefon, r.data.temperatur]).toEqual([null, null]);
  });

  it("kräver alla obligatoriska fält", () => {
    const r = valideraAnmalan({ uppdrag: true }, IDAG);
    if (r.ok) throw new Error("väntade fel");
    expect(Object.keys(r.fel).sort()).toEqual(
      [
        "beskrivning",
        "brist",
        "epost",
        "gatuadress",
        "hyresvardEpost",
        "hyresvardNamn",
        "lagenhetsnummer",
        "manadshyra",
        "namn",
        "ort",
        "postnummer",
        "sedan",
      ].sort(),
    );
  });

  it("kräver att hyresgästen ger oss uppdraget", () => {
    const r = valideraAnmalan(indata({ uppdrag: false }), IDAG);
    expect(!r.ok && r.fel.uppdrag).toBeTruthy();
  });

  it("avvisar samma e-post för hyresgäst och hyresvärd", () => {
    const r = valideraAnmalan(indata({ hyresvardEpost: "ANNA@exempel.se" }), IDAG);
    expect(!r.ok && r.fel.hyresvardEpost).toBeTruthy();
  });

  it("avvisar datum i framtiden och orimliga temperaturer", () => {
    const r = valideraAnmalan(indata({ sedan: "2026-11-26", temperatur: 60 }), IDAG);
    if (r.ok) throw new Error("väntade fel");
    expect(Object.keys(r.fel).sort()).toEqual(["sedan", "temperatur"]);
  });

  it("kräver en beskrivning på minst 10 tecken", () => {
    const r = valideraAnmalan(indata({ beskrivning: "Kallt" }), IDAG);
    expect(!r.ok && r.fel.beskrivning).toBeTruthy();
  });

  it("markerar ifyllt honeypot-fält som spam", () => {
    expect(valideraAnmalan(indata({ webbplats: "spam" }), IDAG)).toEqual({ ok: true, spam: true });
  });
});

describe("kundens svar", () => {
  it("godtar och trimmar text", () => {
    expect(valideraKundsvar("  Torsdag går bra.\r\n ")).toEqual({ ok: true, text: "Torsdag går bra." });
  });
  it("stoppar tomt och för långt", () => {
    expect(valideraKundsvar(" ").ok).toBe(false);
    expect(valideraKundsvar("a".repeat(4001)).ok).toBe(false);
    expect(valideraKundsvar(42).ok).toBe(false);
  });
});

describe("åtgärdad", () => {
  it("godtar datum mellan anmälan och idag", () => {
    expect(valideraAtgardad({ datum: "2026-12-10" }, "2026-12-01", "2026-12-20")).toEqual({ ok: true, datum: "2026-12-10" });
  });
  it.each([
    { skal: "före anmälan", body: { datum: "2026-11-30" } },
    { skal: "i framtiden", body: { datum: "2026-12-21" } },
    { skal: "fel format", body: { datum: "nej" } },
  ])("stoppar datum $skal", ({ body }) => {
    expect(valideraAtgardad(body, "2026-12-01", "2026-12-20").ok).toBe(false);
  });
});

it("uppdraget säger att vi inte kräver pengar eller förhandlar", () => {
  expect(UPPDRAG_TEXT).toContain("kräver inga pengar och förhandlar inte åt mig");
});

describe("avvisning", () => {
  it("kräver en förklaring till kunden", () => {
    expect(valideraAvvisning("  Hyresvärdens adress verkar fel.  ")).toEqual({ ok: true, text: "Hyresvärdens adress verkar fel." });
    expect(valideraAvvisning("Nej").ok).toBe(false);
    expect(valideraAvvisning("a".repeat(2001)).ok).toBe(false);
    expect(valideraAvvisning(null).ok).toBe(false);
  });
});

describe("månadshyra i anmälan", () => {
  const med = (manadshyra: unknown) => valideraAnmalan({ ...ANMALAN, manadshyra, uppdrag: true }, "2026-12-20");
  it.each([
    { skal: "mellanslag", varde: "8 500" },
    { skal: "hårt mellanslag (U+00A0)", varde: `8${String.fromCharCode(0xa0)}500` },
    { skal: "smalt hårt mellanslag (U+202F)", varde: `8${String.fromCharCode(0x202f)}500` },
    { skal: "ören, som avrundas nedåt", varde: "8500,50" },
    { skal: "ett tal", varde: 8500 },
  ])("godtar $skal", ({ varde }) => {
    const r = med(varde);
    expect(r.ok && !r.spam && r.data.manadshyra).toBe(8500);
  });
  it.each([
    { varde: 499, ok: false },
    { varde: 500, ok: true },
    { varde: 100000, ok: true },
    { varde: 100001, ok: false },
  ])("gränsen: $varde kr ger ok=$ok", ({ varde, ok }) => {
    expect(med(varde).ok).toBe(ok);
  });
  it.each(["", "12", "200000", "åtta tusen"])("stoppar %s", (v) => {
    const r = med(v);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fel.manadshyra).toBe("Skriv din månadshyra i kronor, till exempel 8 500.");
  });
});

it("uppdraget med krav nämner kravet och att vi inte förhandlar", () => {
  expect(UPPDRAG_MED_KRAV_TEXT).toContain("skicka ett krav på hyresnedsättning i mitt namn");
  expect(UPPDRAG_MED_KRAV_TEXT).toContain("förhandlar inte åt mig och företräder mig inte i hyresnämnden");
});

it("uppdraget med krav säger att inget skickas före betalning", () => {
  expect(UPPDRAG_MED_KRAV_TEXT).toContain("Uppdraget börjar när jag har betalat priset jag får efter granskningen");
  expect(UPPDRAG_MED_KRAV_TEXT).toContain("inget skickas innan dess");
});

it("alla versioner av uppdraget med krav känns igen, och inga andra", () => {
  expect(arUppdragMedKrav(UPPDRAG_MED_KRAV_VERSION)).toBe(true);
  expect(arUppdragMedKrav("2027-02-01-utkast-krav")).toBe(true);
  expect(arUppdragMedKrav(UPPDRAG_VERSION)).toBe(false);
  expect(arUppdragMedKrav("")).toBe(false);
});

describe("valideraBelopp", () => {
  it("godtar hela kronor inom gränserna", () => {
    expect(valideraBelopp("1 200", 195, 5000, "Priset")).toEqual({ ok: true, belopp: 1200 });
    expect(valideraBelopp(195, 195, 5000, "Priset")).toEqual({ ok: true, belopp: 195 });
  });
  it.each([194, 5001, "12,5", "", null, "abc"])("stoppar %s", (v) => {
    const r = valideraBelopp(v, 195, 5000, "Priset");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fel).toMatch(/^Priset ska vara ett helt antal kronor mellan 195 kr och 5\s000 kr\.$/);
  });
});
