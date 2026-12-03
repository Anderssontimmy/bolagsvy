import { describe, expect, it } from "vitest";
import { PRIS_MAX, PRIS_MIN, kravGranser, kravSpann, prisforslag } from "./pris";

describe("prisforslag", () => {
  it("är 50 % av mitten av en månads nedsättning, avrundat nedåt till tiotal", () => {
    // Buller 10–35 %, hyra 8 000: 8 000 × 22,5 % × 0,5 = 900.
    expect(prisforslag({ brist: "buller", temperatur: null, manadshyra: 8000 })).toEqual({
      pris: 900,
      manad: { min: 800, max: 2800 },
    });
    // Kyla 16–18 °C, 0–50 %, hyra 8 333: 8 333 × 25 % × 0,5 = 1 041,625 → 1 040.
    expect(prisforslag({ brist: "kyla", temperatur: 16.5, manadshyra: 8333 }).pris).toBe(1040);
  });
  it("är lägst 195 kr och högst 5 000 kr", () => {
    expect(prisforslag({ brist: "hiss", temperatur: null, manadshyra: 8000 }).pris).toBe(PRIS_MIN);
    expect(prisforslag({ brist: "kok_badrum", temperatur: null, manadshyra: 30000 }).pris).toBe(PRIS_MAX);
  });
  it("föreslår 195 kr utan spann vid vattenskada, varm kyla och saknad hyra", () => {
    expect(prisforslag({ brist: "vattenskada", temperatur: null, manadshyra: 8000 })).toEqual({ pris: 195, manad: null });
    expect(prisforslag({ brist: "kyla", temperatur: 20, manadshyra: 8000 })).toEqual({ pris: 195, manad: null });
    expect(prisforslag({ brist: "buller", temperatur: null, manadshyra: null })).toEqual({ pris: 195, manad: null });
  });
  it("föreslår 195 kr utan spann vid kyla utan temperatur, som kalkylatorn", () => {
    expect(prisforslag({ brist: "kyla", temperatur: null, manadshyra: 8000 })).toEqual({ pris: 195, manad: null });
  });
});

describe("kravSpann", () => {
  const a = { brist: "buller" as const, temperatur: null, manadshyra: 9000 };
  it("räknar som kalkylatorn från anmälan till slutdagen", () => {
    // 9 000 × 10–35 % × 30 dagar ÷ 30 = 900–3 150.
    expect(kravSpann(a, "2026-12-01", "2026-12-31")).toEqual({ min: 900, max: 3150 });
  });
  it("saknas vid vattenskada, varm kyla och saknad hyra", () => {
    expect(kravSpann({ ...a, brist: "vattenskada" }, "2026-12-01", "2026-12-31")).toBeNull();
    expect(kravSpann({ ...a, brist: "kyla", temperatur: 21 }, "2026-12-01", "2026-12-31")).toBeNull();
    expect(kravSpann({ ...a, brist: "kyla", temperatur: null }, "2026-12-01", "2026-12-31")).toBeNull();
    expect(kravSpann({ ...a, manadshyra: null }, "2026-12-01", "2026-12-31")).toBeNull();
  });
});

describe("kravGranser", () => {
  it("följer spannet, men aldrig under 1 kr", () => {
    expect(kravGranser({ kravMin: 900, kravMax: 3150, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-31" })).toEqual({ min: 900, max: 3150 });
    expect(kravGranser({ kravMin: 0, kravMax: 450, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-31" })).toEqual({ min: 1, max: 450 });
  });
  it("utan spann: från 1 kr till hela hyran för perioden", () => {
    expect(kravGranser({ kravMin: null, kravMax: null, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-31" })).toEqual({ min: 1, max: 9000 });
  });
  it("ger max 0 när perioden är 0 dagar, så att inget krav kan skickas", () => {
    expect(kravGranser({ kravMin: null, kravMax: null, manadshyra: 9000, kravFran: "2026-12-01", kravTill: "2026-12-01" })).toEqual({ min: 1, max: 0 });
  });
  it("ger max 0 när hyran saknas och spann saknas", () => {
    expect(kravGranser({ kravMin: null, kravMax: null, manadshyra: null, kravFran: "2026-12-01", kravTill: "2026-12-31" })).toEqual({ min: 1, max: 0 });
  });
  it("ger max 0 vid ogiltigt datum, så att inget krav kan skickas", () => {
    expect(kravGranser({ kravMin: null, kravMax: null, manadshyra: 9000, kravFran: "inget-datum", kravTill: "2026-12-31" })).toEqual({ min: 1, max: 0 });
  });
});
