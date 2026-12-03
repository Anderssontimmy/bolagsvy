import { describe, expect, it } from "vitest";
import { PROCENTSATSER } from "@/data/procentsatser";
import { raknaUt, type KalkylIndata } from "./kalkylator";

const IDAG = "2026-11-25";

function indata(andringar: Partial<KalkylIndata> = {}): KalkylIndata {
  return {
    brist: "kyla",
    manadshyra: 9000,
    temperatur: 16,
    ytaTotal: null,
    ytaObrukbar: null,
    anmaldSkriftligt: true,
    anmalanDatum: "2026-11-01",
    atgardad: true,
    atgardDatum: "2026-11-16",
    idag: IDAG,
    ...andringar,
  };
}

describe("raknaUt – uppskattning", () => {
  it("räknar månadshyra × procent × dagar ÷ 30 för kyla 16–18 °C", () => {
    const r = raknaUt(indata());
    expect(r.typ).toBe("uppskattning");
    if (r.typ !== "uppskattning") return;
    expect(r.radId).toBe("kyla_16_18");
    expect(r.dagar).toBe(15);
    // 9000 × 0–50 % × 15 / 30
    expect(r.belopp).toEqual({ min: 0, max: 2250 });
    expect(r.pagaende).toBe(false);
  });

  it("avrundar lägsta beloppet nedåt och högsta uppåt till tiotal", () => {
    // Buller 10–35 %, 9 000 kr, 1 dag: 30 → 30 och 105 → 110.
    const r = raknaUt(indata({ brist: "buller", temperatur: null, atgardDatum: "2026-11-02" }));
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.belopp).toEqual({ min: 30, max: 110 });
  });

  it("ger exakt formelns värden när ingen avrundning behövs", () => {
    const r = raknaUt(
      indata({ brist: "buller", temperatur: null, anmalanDatum: "2026-10-01", atgardDatum: "2026-10-31" }),
    );
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.dagar).toBe(30);
    expect(r.belopp).toEqual({ min: 900, max: 3150 });
  });

  it("räknar dagarna fram till i dag när bristen inte är åtgärdad", () => {
    const r = raknaUt(indata({ atgardad: false, atgardDatum: "" }));
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.dagar).toBe(24);
    expect(r.till).toBe(IDAG);
    expect(r.pagaende).toBe(true);
    expect(r.belopp).toEqual({ min: 0, max: 3600 });
  });

  it("räknar aldrig dagar före anmälan", () => {
    const r = raknaUt(indata({ anmalanDatum: "2026-11-20", atgardad: false, atgardDatum: "" }));
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.dagar).toBe(5);
    expect(r.fran).toBe("2026-11-20");
  });

  it("använder 0–10 % mellan 18 och 20 °C", () => {
    const r = raknaUt(
      indata({ temperatur: 19, anmalanDatum: "2026-10-26", atgardad: false, atgardDatum: "" }),
    );
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.radId).toBe("kyla_18_20");
    expect(r.dagar).toBe(30);
    expect(r.belopp).toEqual({ min: 0, max: 900 });
  });

  it("använder 0–100 % under 16 °C", () => {
    const r = raknaUt(
      indata({ temperatur: 15, anmalanDatum: "2026-10-26", atgardad: false, atgardDatum: "" }),
    );
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.radId).toBe("kyla_under_16");
    expect(r.belopp).toEqual({ min: 0, max: 9000 });
  });

  it.each([
    [18, "kyla_18_20"],
    [17.9, "kyla_16_18"],
    [16, "kyla_16_18"],
    [15.9, "kyla_under_16"],
  ])("räknar %s °C som %s", (temperatur, radId) => {
    const r = raknaUt(indata({ temperatur }));
    expect(r.typ === "uppskattning" && r.radId).toBe(radId);
  });

  it("ger 0 dagar och 0 kr när bristen åtgärdades samma dag", () => {
    const r = raknaUt(indata({ atgardDatum: "2026-11-01" }));
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.dagar).toBe(0);
    expect(r.belopp).toEqual({ min: 0, max: 0 });
  });

  it("räknar rätt antal dagar över omställningen till vintertid", () => {
    const r = raknaUt(indata({ anmalanDatum: "2026-10-20", atgardDatum: "2026-11-03" }));
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.dagar).toBe(14);
  });
});

describe("raknaUt – inte anmält skriftligt", () => {
  it("ger ingen nedsättning men visar vad varje dag kan kosta", () => {
    const r = raknaUt(indata({ anmaldSkriftligt: false, anmalanDatum: "", atgardad: null, atgardDatum: "" }));
    expect(r.typ).toBe("ej_anmald");
    if (r.typ !== "ej_anmald") return;
    // 16 °C: 9000 × 0 % / 30 = 0 kr och 9000 × 50 % / 30 = 150 kr per dag
    expect(r.perDag).toEqual({ min: 0, max: 150 });
  });

  it("struntar i datumen när bristen inte är anmäld", () => {
    const r = raknaUt(
      indata({ anmaldSkriftligt: false, anmalanDatum: "2099-01-01", atgardad: true, atgardDatum: "1999-01-01" }),
    );
    expect(r.typ).toBe("ej_anmald");
  });

  it("har inget belopp per dag för brister utan procentsats", () => {
    const r = raknaUt(indata({ brist: "hiss", temperatur: null, anmaldSkriftligt: false }), UTAN_HISSVARDE);
    if (r.typ !== "ej_anmald") throw new Error(r.typ);
    expect(r.perDag).toBeNull();
  });
});

/** Tabell där hissen saknar värde – för att testa texten "Vi kan inte uppskatta beloppet än". */
const UTAN_HISSVARDE = { ...PROCENTSATSER, hiss: { ...PROCENTSATSER.hiss, procent: null } };

describe("raknaUt – hiss, tvättstuga och mögel", () => {
  const trettioDagar = { temperatur: null, anmalanDatum: "2026-10-01", atgardDatum: "2026-10-31" };

  it.each([
    ["hiss", { min: 0, max: 450 }],
    ["tvattstuga", { min: 450, max: 900 }],
    ["mogel", { min: 900, max: 3150 }],
  ])("%s ger ett belopp", (brist, belopp) => {
    const r = raknaUt(indata({ brist, ...trettioDagar }));
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    expect(r.belopp).toEqual(belopp);
  });

  it("visar texten om att vi inte kan uppskatta när en brist saknar värde", () => {
    const r = raknaUt(indata({ brist: "hiss", ...trettioDagar }), UTAN_HISSVARDE);
    expect(r.typ).toBe("inget_varde");
  });
});

describe("raknaUt – vattenskada räknas på ytan som inte går att använda", () => {
  const vatten = { brist: "vattenskada", temperatur: null, anmalanDatum: "2026-10-01", atgardDatum: "2026-10-31" };

  it("räknar 0–100 % för andelen av lägenheten som inte går att använda", () => {
    const r = raknaUt(indata({ ...vatten, ytaTotal: 60, ytaObrukbar: 12 }));
    if (r.typ !== "uppskattning") throw new Error(r.typ);
    // 12 av 60 kvm = 20 %. 9 000 kr × 0–20 % × 30 dagar ÷ 30
    expect(r.procent).toEqual({ min: 0, max: 20 });
    expect(r.belopp).toEqual({ min: 0, max: 1800 });
    expect(r.yta).toEqual({ obrukbar: 12, total: 60 });
  });

  it("använder ytan även för kostnaden per dag", () => {
    const r = raknaUt(indata({ ...vatten, ytaTotal: 60, ytaObrukbar: 12, anmaldSkriftligt: false }));
    if (r.typ !== "ej_anmald") throw new Error(r.typ);
    expect(r.perDag).toEqual({ min: 0, max: 60 });
  });

  it("kräver lägenhetens yta och ytan som inte går att använda", () => {
    const r = raknaUt(indata(vatten));
    if (r.typ !== "fel") throw new Error(r.typ);
    expect(r.fel.ytaTotal).toBeDefined();
    expect(r.fel.ytaObrukbar).toBeDefined();
  });

  it("avvisar en obrukbar yta som är större än lägenheten eller 0", () => {
    const storre = raknaUt(indata({ ...vatten, ytaTotal: 40, ytaObrukbar: 50 }));
    const noll = raknaUt(indata({ ...vatten, ytaTotal: 40, ytaObrukbar: 0 }));
    expect(storre.typ === "fel" && storre.fel.ytaObrukbar).toBeTruthy();
    expect(noll.typ === "fel" && noll.fel.ytaObrukbar).toBeTruthy();
  });

  it("kräver inte yta för andra brister", () => {
    expect(raknaUt(indata({ brist: "mogel", temperatur: null })).typ).toBe("uppskattning");
  });
});

describe("raknaUt – varma lägenheter", () => {
  it("räknar inte 20 °C eller mer som kallt", () => {
    expect(raknaUt(indata({ temperatur: 20 })).typ).toBe("inte_kallt");
    expect(raknaUt(indata({ temperatur: 22.5 })).typ).toBe("inte_kallt");
  });
});

describe("raknaUt – felaktiga uppgifter", () => {
  function fel(andringar: Partial<KalkylIndata>) {
    const r = raknaUt(indata(andringar));
    if (r.typ !== "fel") throw new Error(`väntade fel, fick ${r.typ}`);
    return r.fel;
  }

  it("kräver en bristtyp", () => {
    expect(fel({ brist: "" }).brist).toBeDefined();
    expect(fel({ brist: "påhittad" }).brist).toBeDefined();
  });

  it("avvisar hyra som är 0, negativ eller saknas", () => {
    expect(fel({ manadshyra: 0 }).manadshyra).toBeDefined();
    expect(fel({ manadshyra: -500 }).manadshyra).toBeDefined();
    expect(fel({ manadshyra: null }).manadshyra).toBeDefined();
    expect(fel({ manadshyra: Number.NaN }).manadshyra).toBeDefined();
  });

  it("kräver temperatur för kyla", () => {
    expect(fel({ temperatur: null }).temperatur).toBeDefined();
  });

  it("avvisar orimliga temperaturer", () => {
    expect(fel({ temperatur: 55 }).temperatur).toBeDefined();
    expect(fel({ temperatur: -5 }).temperatur).toBeDefined();
  });

  it("kräver inte temperatur för andra brister", () => {
    expect(raknaUt(indata({ brist: "buller", temperatur: null })).typ).toBe("uppskattning");
  });

  it("kräver svar på om bristen är anmäld", () => {
    expect(fel({ anmaldSkriftligt: null }).anmaldSkriftligt).toBeDefined();
  });

  it("kräver ett giltigt anmälningsdatum", () => {
    expect(fel({ anmalanDatum: "" }).anmalanDatum).toBeDefined();
    expect(fel({ anmalanDatum: "2026-02-30" }).anmalanDatum).toBeDefined();
    expect(fel({ anmalanDatum: "1/11/2026" }).anmalanDatum).toBeDefined();
  });

  it("avvisar anmälningsdatum i framtiden", () => {
    expect(fel({ anmalanDatum: "2026-11-26", atgardad: false }).anmalanDatum).toBeDefined();
  });

  it("avvisar åtgärdsdatum i framtiden", () => {
    expect(fel({ atgardDatum: "2027-01-01" }).atgardDatum).toBeDefined();
  });

  it("avvisar åtgärdsdatum före anmälningsdatum", () => {
    expect(fel({ anmalanDatum: "2026-11-10", atgardDatum: "2026-11-05" }).atgardDatum).toBeDefined();
  });

  it("kräver svar på om bristen är åtgärdad när den är anmäld", () => {
    expect(fel({ atgardad: null }).atgardad).toBeDefined();
  });

  it("kräver åtgärdsdatum när bristen är åtgärdad", () => {
    expect(fel({ atgardDatum: "" }).atgardDatum).toBeDefined();
  });

  it("samlar alla fel på en gång", () => {
    const f = fel({ brist: "", manadshyra: 0, anmaldSkriftligt: null });
    expect(Object.keys(f).sort()).toEqual(["anmaldSkriftligt", "brist", "manadshyra"]);
  });
});
