import { describe, expect, it } from "vitest";
import { dagar, sammanstall } from "./statistik-vy";

const r = (dag: string, typ: string, namn: string, detalj: string, antal: number) => ({ dag, typ, namn, detalj, antal });

describe("sammanstall", () => {
  const rows = [
    r("2026-12-02", "sida", "/", "", 5),
    r("2026-12-02", "landning", "Google", "/artiklar/kallt", 2),
    r("2026-12-03", "sida", "/kalkylator", "", 3),
    r("2026-12-03", "landning", "Direkt", "/", 1),
    r("2026-12-03", "landning", "Google", "/", 1),
    r("2026-12-03", "enhet", "mobil", "", 2),
    r("2026-12-03", "handling", "kalkylator_klar", "kyla.uppskattning", 2),
  ];
  const s = sammanstall(rows, "2026-11-04", "2026-12-03");

  it("räknar besök som landningar och summerar sidvisningar", () => {
    expect(s.besok).toBe(4);
    expect(s.sidvisningar).toBe(8);
    expect(s.kallor).toEqual([
      { namn: "Google", antal: 3 },
      { namn: "Direkt", antal: 1 },
    ]);
    expect(s.landningssidor[0]).toEqual({ namn: "/", antal: 2 });
  });

  it("visar dagarna från den första träffen, senaste först", () => {
    expect(s.perDag).toEqual([
      { dag: "2026-12-03", besok: 2, sidvisningar: 3 },
      { dag: "2026-12-02", besok: 2, sidvisningar: 5 },
    ]);
  });

  it("ger varje handling i fast ordning med andel av besöken", () => {
    const klar = s.handlingar.find((h) => h.namn === "kalkylator_klar");
    expect(klar).toEqual({ namn: "kalkylator_klar", antal: 2, andel: 50, detaljer: [{ namn: "kyla.uppskattning", antal: 2 }] });
    expect(s.handlingar.map((h) => h.namn)).toEqual(["kalkylator_start", "kalkylator_klar", "vantelista_anmalan", "anmalan_skickad"]);
  });
});

describe("dagar", () => {
  it("räknar bakåt över månadsskiften", () => {
    expect(dagar("2026-11-29", "2026-12-01")).toEqual(["2026-12-01", "2026-11-30", "2026-11-29"]);
  });
});
