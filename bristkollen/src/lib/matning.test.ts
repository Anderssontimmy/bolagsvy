import { describe, expect, it } from "vitest";
import { isBot, kalla, normPath, rader, stockholmDay } from "./matning";

describe("normPath", () => {
  it("tar bort fråga, kod efter # och snedstreck sist", () => {
    expect(normPath("/artiklar/kallt?x=1")).toBe("/artiklar/kallt");
    expect(normPath("/betala#hemlig.kod")).toBe("/betala");
    expect(normPath("/kalkylator/")).toBe("/kalkylator");
    expect(normPath("/")).toBe("/");
  });
  it("avvisar allt annat än små bokstäver, siffror, - och /", () => {
    for (const p of ["artiklar", "/Artiklar", "/a b", "/a//b", "/%C3%A5", 42, null, `/${"a".repeat(90)}`]) {
      expect(normPath(p), String(p)).toBeNull();
    }
  });
});

describe("kalla", () => {
  it("grupperar värdnamn och sparar aldrig godtyckliga adresser", () => {
    expect(kalla("")).toBe("Direkt");
    expect(kalla("www.google.se")).toBe("Google");
    expect(kalla("google.co.uk")).toBe("Google");
    expect(kalla("gemini.google.com")).toBe("Gemini");
    expect(kalla("chatgpt.com")).toBe("ChatGPT");
    expect(kalla("www.bing.com")).toBe("Bing");
    expect(kalla("exempel.se")).toBe("Annan sajt");
  });
});

describe("isBot", () => {
  it("känner igen robotar och tom user-agent", () => {
    expect(isBot("")).toBe(true);
    expect(isBot("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBot("Mozilla/5.0 HeadlessChrome/120")).toBe(true);
    expect(isBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1")).toBe(false);
  });
});

describe("rader", () => {
  it("en sidvisning inifrån sajten blir bara en sidrad", () => {
    expect(rader({ k: "sida", p: "/kalkylator" })).toEqual([{ typ: "sida", namn: "/kalkylator", detalj: "" }]);
    expect(rader({ k: "sida", p: "/", r: "halvhyra.se", e: "mobil" })).toEqual([{ typ: "sida", namn: "/", detalj: "" }]);
  });
  it("den första sidvisningen utifrån blir också en landning med källa och skärm", () => {
    expect(rader({ k: "sida", p: "/artiklar/kallt", r: "www.google.se", e: "mobil" })).toEqual([
      { typ: "sida", namn: "/artiklar/kallt", detalj: "" },
      { typ: "landning", namn: "Google", detalj: "/artiklar/kallt" },
      { typ: "enhet", namn: "mobil", detalj: "" },
    ]);
    expect(rader({ k: "sida", p: "/", r: "", e: "surfplatta" })).toEqual([
      { typ: "sida", namn: "/", detalj: "" },
      { typ: "landning", namn: "Direkt", detalj: "/" },
    ]);
  });
  it("en handling räknas bara om den finns i listan, med en kort detalj", () => {
    expect(rader({ k: "handling", h: "kalkylator_klar", d: "kyla.uppskattning" })).toEqual([
      { typ: "handling", namn: "kalkylator_klar", detalj: "kyla.uppskattning" },
    ]);
    expect(rader({ k: "handling", h: "anmalan_skickad", d: "<script>" })).toEqual([
      { typ: "handling", namn: "anmalan_skickad", detalj: "" },
    ]);
    expect(rader({ k: "handling", h: "nagot_annat" })).toEqual([]);
  });
  it("trasiga träffar ger inga rader", () => {
    for (const t of [null, "sida", {}, { k: "sida" }, { k: "sida", p: "/a b" }]) expect(rader(t)).toEqual([]);
  });
});

describe("stockholmDay", () => {
  it("ger dagen i svensk tid", () => {
    expect(stockholmDay(new Date("2026-12-03T23:30:00Z"))).toBe("2026-12-04");
    expect(stockholmDay(new Date("2026-12-03T12:00:00Z"))).toBe("2026-12-03");
  });
});
