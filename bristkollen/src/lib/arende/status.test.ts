import { describe, expect, it } from "vitest";
import { arBetaldEjSkickad, dagarMellan, kanBegaraKravIdag, nastaSteg, plusDagar, type Arende } from "./status";
import { exempelArende } from "./testdata";

const SKICKAD = "2026-12-01";
function skickat(over: Partial<Arende> = {}): Arende {
  return exempelArende({
    status: "skickad",
    skickad: `${SKICKAD}T09:00:00.000Z`,
    skickadDatum: SKICKAD,
    nastaPaminnelse: "2026-12-08",
    ...over,
  });
}
const kontroll = (a: Arende, idag: string) => nastaSteg(a, { typ: "dagligKontroll", idag, nu: `${idag}T07:00:00.000Z` });

describe("datum", () => {
  it("lägger till dagar över månadsskifte", () => {
    expect(plusDagar("2026-12-28", 7)).toBe("2027-01-04");
  });
  it("räknar dagar mellan två datum", () => {
    expect(dagarMellan("2026-12-01", "2026-12-15")).toBe(14);
  });
});

describe("betalt men inte skickat", () => {
  const BETALD = "2026-12-01T10:00:00.000Z";
  it("gäller ett betalt ärende som väntar på betalning eller har hunnit stängas som obetalt", () => {
    expect(arBetaldEjSkickad({ status: "vantar_betalning", betald: BETALD })).toBe(true);
    expect(arBetaldEjSkickad({ status: "obetald", betald: BETALD })).toBe(true);
    // Kundens sida får betald som ja eller nej.
    expect(arBetaldEjSkickad({ status: "obetald", betald: true })).toBe(true);
  });
  it("gäller inte obetalda ärenden eller ärenden där anmälan har gått iväg", () => {
    expect(arBetaldEjSkickad({ status: "vantar_betalning", betald: null })).toBe(false);
    expect(arBetaldEjSkickad({ status: "obetald", betald: false })).toBe(false);
    for (const status of ["skickad", "besvarad", "atgardad", "avbruten", "vantar_granskning"]) {
      expect(arBetaldEjSkickad({ status, betald: BETALD })).toBe(false);
    }
  });
});

describe("bekräftad", () => {
  it("skickar anmälan, mejlar kunden och planerar påminnelsen", () => {
    const steg = nastaSteg(exempelArende(), { typ: "bekraftad", nu: "2026-12-01T09:00:00.000Z", idag: SKICKAD, granskning: false });
    expect(steg?.arende).toMatchObject({
      status: "skickad",
      skickad: "2026-12-01T09:00:00.000Z",
      skickadDatum: SKICKAD,
      nastaPaminnelse: "2026-12-08",
    });
    expect(steg?.atgarder).toEqual([{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }]);
  });
  it("går inte att bekräfta två gånger", () => {
    expect(nastaSteg(skickat(), { typ: "bekraftad", nu: "x", idag: SKICKAD, granskning: false })).toBeNull();
  });
});

describe("påminnelser", () => {
  it("gör inget före påminnelsedagen", () => {
    expect(kontroll(skickat(), "2026-12-07")?.atgarder).toEqual([]);
  });
  it("skickar påminnelse 1 efter 7 dagar", () => {
    const steg = kontroll(skickat(), "2026-12-08");
    expect(steg?.arende).toMatchObject({ paminnelser: 1, nastaPaminnelse: "2026-12-15" });
    expect(steg?.atgarder).toEqual([
      { typ: "skickaPaminnelse", nummer: 1 },
      { typ: "mejlaKund", mejl: "paminnelse1" },
    ]);
  });
  it("skickar påminnelse 2 och frågar kunden efter 14 dagar", () => {
    const steg = kontroll(skickat({ paminnelser: 1, nastaPaminnelse: "2026-12-15" }), "2026-12-15");
    expect(steg?.arende).toMatchObject({ paminnelser: 2, nastaPaminnelse: "2026-12-22", kundfragor: 1 });
    expect(steg?.atgarder).toEqual([
      { typ: "skickaPaminnelse", nummer: 2 },
      { typ: "mejlaKund", mejl: "paminnelse2" },
      { typ: "mejlaKund", mejl: "arAtgardad" },
    ]);
  });
  it("berättar om nästa steg efter två påminnelser utan svar, och sedan inget mer", () => {
    const a = skickat({ paminnelser: 2, nastaPaminnelse: "2026-12-22", kundfragor: 1 });
    const steg = kontroll(a, "2026-12-22");
    expect(steg?.arende).toMatchObject({ ingetSvarMeddelat: true, nastaPaminnelse: null });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "ingetSvar" }]);
    expect(kontroll(steg!.arende, "2026-12-29")?.atgarder).toEqual([]);
  });
});

describe("hyresvärden svarar", () => {
  it("blir besvarat, stoppar påminnelser och mejlar kunden", () => {
    const steg = nastaSteg(skickat(), { typ: "hyresvardSvarade", meddelandeId: "m1" });
    expect(steg?.arende).toMatchObject({ status: "besvarad", nastaPaminnelse: null });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKundOmSvar", meddelandeId: "m1" }]);
    expect(kontroll(steg!.arende, "2026-12-09")?.atgarder).toEqual([]);
  });
  it("mejlar kunden även när ärendet redan är avslutat", () => {
    const a = skickat({ status: "atgardad", atgardad: "2026-12-05" });
    const steg = nastaSteg(a, { typ: "hyresvardSvarade", meddelandeId: "m2" });
    expect(steg?.arende.status).toBe("atgardad");
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKundOmSvar", meddelandeId: "m2" }]);
  });
  it("ignoreras innan anmälan är skickad", () => {
    expect(nastaSteg(exempelArende(), { typ: "hyresvardSvarade", meddelandeId: "m" })).toBeNull();
  });
});

describe("frågor till kunden", () => {
  it("frågar dag 14 och dag 30, sedan inte mer", () => {
    const a = skickat({ status: "besvarad", nastaPaminnelse: null });
    const dag14 = kontroll(a, "2026-12-15")!;
    expect(dag14.atgarder).toEqual([{ typ: "mejlaKund", mejl: "arAtgardad" }]);
    expect(kontroll(dag14.arende, "2026-12-20")?.atgarder).toEqual([]);
    const dag30 = kontroll(dag14.arende, "2026-12-31")!;
    expect(dag30.arende.kundfragor).toBe(2);
    expect(kontroll(dag30.arende, "2027-02-01")?.atgarder).toEqual([]);
  });
});

describe("kunden", () => {
  it("kan svara hyresvärden när ärendet är öppet", () => {
    expect(nastaSteg(skickat({ status: "besvarad" }), { typ: "kundenSvarade", text: "Torsdag går bra." })?.atgarder).toEqual([
      { typ: "skickaKundsvar", text: "Torsdag går bra." },
    ]);
  });
  it("kan inte svara när ärendet är avslutat", () => {
    expect(nastaSteg(skickat({ status: "atgardad" }), { typ: "kundenSvarade", text: "Hej" })).toBeNull();
  });
  it("avslutar ärendet när bristen är åtgärdad", () => {
    const steg = nastaSteg(skickat(), { typ: "kundenAtgardad", datum: "2026-12-10", idag: "2026-12-12" });
    expect(steg?.arende).toMatchObject({ status: "atgardad", atgardad: "2026-12-10", nastaPaminnelse: null, kravStatus: null });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "avslutat" }]);
    expect(kontroll(steg!.arende, "2027-01-30")?.atgarder).toEqual([]);
  });
  it("kan inte avsluta innan anmälan är skickad", () => {
    expect(nastaSteg(exempelArende(), { typ: "kundenAtgardad", datum: "2026-12-10", idag: "2026-12-12" })).toBeNull();
  });
});

describe("granskning av ägaren", () => {
  const bekraftad = (granskning: boolean) =>
    nastaSteg(exempelArende(), { typ: "bekraftad", nu: "2026-12-01T09:00:00.000Z", idag: SKICKAD, granskning });
  const vantar = () => bekraftad(true)!.arende;

  it("väntar på granskning i stället för att skicka när granskning är påslagen", () => {
    const steg = bekraftad(true);
    expect(steg?.arende).toMatchObject({ status: "vantar_granskning", skickad: null, nastaPaminnelse: null });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaGranskare" }, { typ: "mejlaKund", mejl: "granskas" }]);
  });
  it("skickar anmälan när ägaren godkänner", () => {
    const steg = nastaSteg(vantar(), { typ: "godkand", nu: "2026-12-01T13:00:00.000Z", idag: "2026-12-01" });
    expect(steg?.arende).toMatchObject({
      status: "skickad",
      skickad: "2026-12-01T13:00:00.000Z",
      skickadDatum: "2026-12-01",
      nastaPaminnelse: "2026-12-08",
    });
    expect(steg?.atgarder).toEqual([{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }]);
  });
  it("meddelar kunden när ägaren avvisar", () => {
    const steg = nastaSteg(vantar(), { typ: "avvisad", orsak: "Hyresvärdens adress verkar fel." });
    expect(steg?.arende).toMatchObject({ status: "avvisad", avvisadOrsak: "Hyresvärdens adress verkar fel." });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "avvisad" }]);
  });
  it("kan bara godkänna eller avvisa en gång, och bara ärenden som väntar", () => {
    const skickatArende = nastaSteg(vantar(), { typ: "godkand", nu: "x", idag: SKICKAD })!.arende;
    expect(nastaSteg(skickatArende, { typ: "godkand", nu: "x", idag: SKICKAD })).toBeNull();
    expect(nastaSteg(skickatArende, { typ: "avvisad", orsak: "Nej" })).toBeNull();
    expect(nastaSteg(exempelArende(), { typ: "godkand", nu: "x", idag: SKICKAD })).toBeNull();
  });
  it("ignorerar svar, påminnelser och kundens åtgärder innan anmälan är skickad", () => {
    const a = vantar();
    expect(nastaSteg(a, { typ: "hyresvardSvarade", meddelandeId: "m" })).toBeNull();
    expect(nastaSteg(a, { typ: "kundenSvarade", text: "Hej" })).toBeNull();
    expect(nastaSteg(a, { typ: "dagligKontroll", idag: "2026-12-30", nu: "2026-12-30T07:00:00.000Z" })?.atgarder).toEqual([]);
    const avvisat = nastaSteg(a, { typ: "avvisad", orsak: "Nej" })!.arende;
    expect(nastaSteg(avvisat, { typ: "hyresvardSvarade", meddelandeId: "m" })).toBeNull();
  });
});

describe("betalning", () => {
  const granskas = () => exempelArende({ status: "vantar_granskning" });
  const vantarBetalning = () => nastaSteg(granskas(), { typ: "prisSatt", pris: 600, idag: "2026-12-01" })!.arende;

  it("ägaren sätter priset: väntar på betalning i 14 dagar och mejlar länken", () => {
    const steg = nastaSteg(granskas(), { typ: "prisSatt", pris: 600, idag: "2026-12-01" });
    expect(steg?.arende).toMatchObject({ status: "vantar_betalning", pris: 600, prisSatt: "2026-12-01", betalaSenast: "2026-12-15", betalPaminnelse: false });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "betalningslank" }]);
  });
  it("priset kan bara sättas på ärenden som väntar på granskning", () => {
    expect(nastaSteg(exempelArende(), { typ: "prisSatt", pris: 600, idag: "2026-12-01" })).toBeNull();
    expect(nastaSteg(vantarBetalning(), { typ: "prisSatt", pris: 700, idag: "2026-12-01" })).toBeNull();
  });
  it("skickar anmälan när betalningen är registrerad", () => {
    const betald = { ...vantarBetalning(), betald: "2026-12-02T10:00:00.000Z" };
    const steg = nastaSteg(betald, { typ: "betald", nu: "2026-12-02T10:00:01.000Z", idag: "2026-12-02" });
    expect(steg?.arende).toMatchObject({ status: "skickad", skickadDatum: "2026-12-02", nastaPaminnelse: "2026-12-09" });
    expect(steg?.atgarder).toEqual([{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }]);
  });
  it("skickar ingenting om betalningen inte är registrerad", () => {
    expect(nastaSteg(vantarBetalning(), { typ: "betald", nu: "2026-12-02T10:00:01.000Z", idag: "2026-12-02" })).toBeNull();
  });
  it("godtar en betalning som kommer efter att ärendet stängts", () => {
    const stangt = { ...vantarBetalning(), status: "obetald" as const, betald: "2026-12-16T10:00:00.000Z" };
    expect(nastaSteg(stangt, { typ: "betald", nu: "2026-12-16T10:00:01.000Z", idag: "2026-12-16" })?.arende.status).toBe("skickad");
  });
  it("påminner kunden dag 7, en gång", () => {
    expect(kontroll(vantarBetalning(), "2026-12-07")?.atgarder).toEqual([]);
    const dag8 = kontroll(vantarBetalning(), "2026-12-08")!;
    expect(dag8.arende.betalPaminnelse).toBe(true);
    expect(dag8.atgarder).toEqual([{ typ: "mejlaKund", mejl: "betalningPaminnelse" }]);
    expect(kontroll(dag8.arende, "2026-12-09")?.atgarder).toEqual([]);
  });
  it("stänger ärendet dagen efter sista betalningsdag, utan att skicka något", () => {
    expect(kontroll({ ...vantarBetalning(), betalPaminnelse: true }, "2026-12-15")?.atgarder).toEqual([]);
    const stangt = kontroll({ ...vantarBetalning(), betalPaminnelse: true }, "2026-12-16")!;
    expect(stangt.arende.status).toBe("obetald");
    expect(stangt.atgarder).toEqual([{ typ: "mejlaKund", mejl: "obetaldStangd" }]);
    expect(kontroll(stangt.arende, "2026-12-30")?.atgarder).toEqual([]);
  });
  it("försöker skicka igen om ärendet är betalt men anmälan inte gick iväg", () => {
    const betaldEjSkickad = { ...vantarBetalning(), betald: "2026-12-02T10:00:00.000Z" };
    const steg = kontroll(betaldEjSkickad, "2026-12-03");
    expect(steg?.arende.status).toBe("skickad");
    expect(steg?.atgarder).toEqual([{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }]);
  });
  it("försöker skicka igen även om ärendet hann stängas som obetalt innan betalningen registrerades", () => {
    const stangtMenBetalt = { ...vantarBetalning(), status: "obetald" as const, betald: "2026-12-16T10:00:00.000Z" };
    const steg = kontroll(stangtMenBetalt, "2026-12-17");
    expect(steg?.arende.status).toBe("skickad");
    expect(steg?.atgarder).toEqual([{ typ: "skickaAnmalan" }, { typ: "mejlaKund", mejl: "skickad" }]);
  });
  it("godtar bara hela priser mellan 195 och 5 000 kr", () => {
    expect(nastaSteg(granskas(), { typ: "prisSatt", pris: 194, idag: "2026-12-01" })).toBeNull();
    expect(nastaSteg(granskas(), { typ: "prisSatt", pris: 5001, idag: "2026-12-01" })).toBeNull();
    expect(nastaSteg(granskas(), { typ: "prisSatt", pris: 600.5, idag: "2026-12-01" })).toBeNull();
    expect(nastaSteg(granskas(), { typ: "prisSatt", pris: 195, idag: "2026-12-01" })?.arende.pris).toBe(195);
    expect(nastaSteg(granskas(), { typ: "prisSatt", pris: 5000, idag: "2026-12-01" })?.arende.pris).toBe(5000);
  });
  it("sätter inget pris på ärenden utan månadshyra", () => {
    expect(nastaSteg(exempelArende({ status: "vantar_granskning", manadshyra: null }), { typ: "prisSatt", pris: 600, idag: "2026-12-01" })).toBeNull();
  });
  it("skickar inte anmälan en andra gång när ett betalt ärende redan är skickat", () => {
    const redanSkickat = { ...vantarBetalning(), status: "skickad" as const, betald: "2026-12-02T10:00:00.000Z" };
    expect(nastaSteg(redanSkickat, { typ: "betald", nu: "2026-12-03T10:00:00.000Z", idag: "2026-12-03" })).toBeNull();
  });
});

describe("krav, utfall och garanti", () => {
  // Betalt ärende, anmälan skickad 1 december, hyra 9 000 kr, buller (10–35 %).
  const betalt = (over: Partial<Arende> = {}) =>
    skickat({ brist: "buller", temperatur: null, manadshyra: 9000, pris: 900, betald: "2026-12-01T08:00:00.000Z", ...over });

  it("åtgärdat betalt ärende: tar fram kravet och mejlar ägaren", () => {
    const steg = nastaSteg(betalt(), { typ: "kundenAtgardad", datum: "2026-12-31", idag: "2027-01-02" });
    expect(steg?.arende).toMatchObject({
      status: "atgardad",
      atgardad: "2026-12-31",
      kravStatus: "vantar_granskning",
      kravBegart: "2027-01-02",
      kravFran: "2026-12-01",
      kravTill: "2026-12-31",
      kravMin: 900,
      kravMax: 3150,
    });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "atgardadBetald" }, { typ: "mejlaGranskareKrav" }]);
  });
  it("kunden kan begära krav för tiden hittills, en gång", () => {
    const steg = nastaSteg(betalt(), { typ: "kravBegart", idag: "2026-12-31" });
    expect(steg?.arende).toMatchObject({ kravStatus: "vantar_granskning", kravFran: "2026-12-01", kravTill: "2026-12-31" });
    expect(nastaSteg(steg!.arende, { typ: "kravBegart", idag: "2027-01-05" })).toBeNull();
  });
  it("obetalda ärenden får inget krav", () => {
    expect(nastaSteg(skickat(), { typ: "kravBegart", idag: "2026-12-31" })).toBeNull();
  });
  it("tar fram kravet automatiskt 45 dagar efter anmälan", () => {
    const a = betalt({ status: "besvarad", nastaPaminnelse: null, kundfragor: 2 });
    expect(kontroll(a, "2027-01-14")?.atgarder).toEqual([]);
    const dag45 = kontroll(a, "2027-01-15")!;
    expect(dag45.arende).toMatchObject({ kravStatus: "vantar_granskning", kravTill: "2027-01-15" });
    expect(dag45.atgarder).toEqual([{ typ: "mejlaGranskareKrav" }]);
  });
  it("påminner ägaren var 7:e dag om ett krav som väntar", () => {
    const a = betalt({ status: "besvarad", nastaPaminnelse: null, kundfragor: 2, kravStatus: "vantar_granskning", kravBegart: "2027-01-02", kravFran: "2026-12-01", kravTill: "2026-12-31", kravMin: 900, kravMax: 3150 });
    expect(kontroll(a, "2027-01-08")?.atgarder).toEqual([]);
    expect(kontroll(a, "2027-01-09")?.atgarder).toEqual([{ typ: "mejlaGranskareKrav" }]);
    expect(kontroll(a, "2027-01-16")?.atgarder).toEqual([{ typ: "mejlaGranskareKrav" }]);
  });
  it("ägaren skickar kravet inom gränserna, och garantin börjar", () => {
    const a = betalt({ status: "atgardad", atgardad: "2026-12-31", kravStatus: "vantar_granskning", kravBegart: "2027-01-02", kravFran: "2026-12-01", kravTill: "2026-12-31", kravMin: 900, kravMax: 3150 });
    expect(nastaSteg(a, { typ: "kravGodkant", belopp: 3151, idag: "2027-01-03" })).toBeNull();
    expect(nastaSteg(a, { typ: "kravGodkant", belopp: 899, idag: "2027-01-03" })).toBeNull();
    const steg = nastaSteg(a, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-03" });
    expect(steg?.arende).toMatchObject({ kravStatus: "skickat", kravBelopp: 3150, kravSkickad: "2027-01-03", garantiSlut: "2027-03-04", garantiVarnad: false });
    expect(steg?.atgarder).toEqual([{ typ: "skickaKrav" }, { typ: "mejlaKund", mejl: "kravSkickat" }]);
  });
  const kravSkickat = () =>
    betalt({ status: "atgardad", atgardad: "2026-12-31", kravStatus: "skickat", kravBelopp: 3150, kravSkickad: "2027-01-03", garantiSlut: "2027-03-04" });

  it("varnar ägaren 7 dagar innan garantin går ut, en gång", () => {
    expect(kontroll(kravSkickat(), "2027-02-24")?.atgarder).toEqual([]);
    const varnad = kontroll(kravSkickat(), "2027-02-25")!;
    expect(varnad.arende.garantiVarnad).toBe(true);
    expect(varnad.atgarder).toEqual([{ typ: "mejlaGranskareVarning" }]);
    expect(kontroll(varnad.arende, "2027-02-26")?.atgarder).toEqual([]);
  });
  it("betalar tillbaka allt när garantin gått ut utan markering", () => {
    const steg = kontroll({ ...kravSkickat(), garantiVarnad: true }, "2027-03-04")!;
    expect(steg.arende).toMatchObject({ utfall: "utgatt", utfallDatum: "2027-03-04" });
    expect(steg.atgarder).toEqual([{ typ: "aterbetala", orsak: "utgatt", belopp: "resten" }]);
    expect(kontroll(steg.arende, "2027-03-05")?.atgarder).toEqual([]);
  });
  it("nej: hela beloppet tillbaka", () => {
    const steg = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" });
    expect(steg?.arende).toMatchObject({ utfall: "nej", utfallDatum: "2027-01-20" });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "utfallNej" }, { typ: "aterbetala", orsak: "nej", belopp: "resten" }]);
  });
  it("ja med lägre belopp än priset: mellanskillnaden tillbaka", () => {
    const steg = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: true, belopp: 600, idag: "2027-01-20" });
    expect(steg?.arende).toMatchObject({ utfall: "ja", utfallBelopp: 600 });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "utfallJa" }, { typ: "aterbetala", orsak: "mellanskillnad", belopp: 300 }]);
  });
  it("ja med minst priset: inget tillbaka", () => {
    expect(nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: true, belopp: 900, idag: "2027-01-20" })?.atgarder).toEqual([
      { typ: "mejlaKund", mejl: "utfallJa" },
    ]);
  });
  it("utfallet kan markeras innan kravet skickats, och stoppar då kravet och påminnelserna", () => {
    const vantar = betalt({ status: "besvarad", kravStatus: "vantar_granskning", kravBegart: "2027-01-02", kravFran: "2026-12-01", kravTill: "2026-12-31", kravMin: 900, kravMax: 3150 });
    const ja = nastaSteg(vantar, { typ: "utfallMarkerat", ja: true, belopp: 2000, idag: "2027-01-05" })!.arende;
    expect(nastaSteg(ja, { typ: "kravGodkant", belopp: 3150, idag: "2027-01-06" })).toBeNull();
    expect(kontroll(ja, "2027-01-09")?.atgarder.some((x) => x.typ === "mejlaGranskareKrav")).toBe(false);
  });
  it("utfallet kan bara markeras en gång och bara i betalda ärenden", () => {
    const nej = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" })!.arende;
    expect(nastaSteg(nej, { typ: "utfallMarkerat", ja: true, belopp: 900, idag: "2027-01-21" })).toBeNull();
    expect(nastaSteg(skickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" })).toBeNull();
    expect(nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: true, belopp: null, idag: "2027-01-20" })).toBeNull();
  });
  it("betala tillbaka allt: avbryter ärendet och stoppar allt annat", () => {
    const steg = nastaSteg(kravSkickat(), { typ: "allaPengarTillbaka" });
    expect(steg?.arende.status).toBe("avbruten");
    expect(steg?.atgarder).toEqual([{ typ: "aterbetala", orsak: "manuell", belopp: "resten" }]);
    expect(nastaSteg(steg!.arende, { typ: "allaPengarTillbaka" })).toBeNull();
    expect(nastaSteg(steg!.arende, { typ: "kundenSvarade", text: "Hej" })).toBeNull();
    expect(kontroll(steg!.arende, "2027-03-10")?.atgarder).toEqual([]);
  });
  it("kunden kan svara hyresvärden i ett betalt åtgärdat ärende tills utfallet är markerat", () => {
    expect(nastaSteg(kravSkickat(), { typ: "kundenSvarade", text: "Hej" })?.atgarder).toEqual([{ typ: "skickaKundsvar", text: "Hej" }]);
    const nej = nastaSteg(kravSkickat(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2027-01-20" })!.arende;
    expect(nastaSteg(nej, { typ: "kundenSvarade", text: "Hej" })).toBeNull();
  });
  it("efter utfallet skickas inga påminnelser eller kundfrågor", () => {
    const ja = nastaSteg(betalt(), { typ: "utfallMarkerat", ja: true, belopp: 2000, idag: "2026-12-05" })!.arende;
    expect(kontroll(ja, "2026-12-08")?.atgarder).toEqual([]);
    expect(kontroll(ja, "2026-12-15")?.atgarder).toEqual([]);
  });
  it("efter utfallet kan kunden inte längre svara hyresvärden", () => {
    const ja = nastaSteg(betalt({ status: "besvarad" }), { typ: "utfallMarkerat", ja: true, belopp: 2000, idag: "2026-12-05" })!.arende;
    expect(nastaSteg(ja, { typ: "kundenSvarade", text: "Hej" })).toBeNull();
  });
  it("efter utfallet avslutas ärendet utan mejl om krav när kunden markerar åtgärdat", () => {
    const ja = nastaSteg(betalt({ status: "besvarad" }), { typ: "utfallMarkerat", ja: true, belopp: 2000, idag: "2026-12-05" })!.arende;
    const steg = nastaSteg(ja, { typ: "kundenAtgardad", datum: "2026-12-10", idag: "2026-12-12" });
    expect(steg?.arende).toMatchObject({ status: "atgardad", atgardad: "2026-12-10", nastaPaminnelse: null, kravStatus: null });
    expect(steg?.atgarder).toEqual([]);
  });
  it("kravet måste gälla minst en dag", () => {
    expect(nastaSteg(betalt(), { typ: "kravBegart", idag: "2026-12-01" })).toBeNull();
    const dag1 = nastaSteg(betalt(), { typ: "kravBegart", idag: "2026-12-02" });
    expect(dag1?.arende).toMatchObject({ kravStatus: "vantar_granskning", kravFran: "2026-12-01", kravTill: "2026-12-02" });
  });
  it("kanBegaraKravIdag: inte dag 0, inte i obetalda ärenden", () => {
    expect(kanBegaraKravIdag(betalt(), "2026-12-01")).toBe(false);
    expect(kanBegaraKravIdag(betalt(), "2026-12-02")).toBe(true);
    expect(kanBegaraKravIdag(skickat(), "2026-12-02")).toBe(false);
  });
  it("åtgärdat samma dag som anmälan skickades: ägaren avgör, ingen automatisk återbetalning", () => {
    const steg = nastaSteg(betalt(), { typ: "kundenAtgardad", datum: "2026-12-01", idag: "2026-12-01" });
    expect(steg?.arende).toMatchObject({
      status: "atgardad",
      atgardad: "2026-12-01",
      nastaPaminnelse: null,
      kravStatus: "vantar_granskning",
      kravBegart: "2026-12-01",
      kravMin: 0,
      kravMax: 0,
    });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "atgardadSammaDag" }, { typ: "mejlaGranskareKrav" }]);
    // Ägaren påminns varje vecka tills hen väljer: betala tillbaka allt eller markera utfallet.
    expect(kontroll(steg!.arende, "2026-12-07")?.atgarder).toEqual([]);
    expect(kontroll(steg!.arende, "2026-12-08")?.atgarder).toEqual([{ typ: "mejlaGranskareKrav" }]);
    // Kravet för 0 dagar kan inte skickas, bara avgöras av ägaren.
    expect(nastaSteg(steg!.arende, { typ: "kravGodkant", belopp: 1, idag: "2026-12-02" })).toBeNull();
    expect(nastaSteg(steg!.arende, { typ: "allaPengarTillbaka" })?.arende.status).toBe("avbruten");
  });
  it("finns redan ett krav får kunden vanligt besked och inget nytt krav tas fram", () => {
    const medKrav = betalt({ kravStatus: "vantar_granskning", kravBegart: "2026-12-10", kravFran: "2026-12-01", kravTill: "2026-12-10", kravMin: 900, kravMax: 3150 });
    const steg = nastaSteg(medKrav, { typ: "kundenAtgardad", datum: "2026-12-01", idag: "2026-12-11" });
    expect(steg?.arende).toMatchObject({ status: "atgardad", kravStatus: "vantar_granskning", kravBegart: "2026-12-10", kravTill: "2026-12-10" });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "atgardadBetald" }]);
  });
  it("åtgärdat dagen efter anmälan: kravet tas fram som vanligt", () => {
    const steg = nastaSteg(betalt(), { typ: "kundenAtgardad", datum: "2026-12-02", idag: "2026-12-02" });
    expect(steg?.arende).toMatchObject({ status: "atgardad", kravStatus: "vantar_granskning", kravTill: "2026-12-02" });
    expect(steg?.atgarder).toEqual([{ typ: "mejlaKund", mejl: "atgardadBetald" }, { typ: "mejlaGranskareKrav" }]);
  });
  it("utfallet stoppar påminnelsen till hyresvärden", () => {
    expect(betalt().nastaPaminnelse).toBe("2026-12-08");
    const ja = nastaSteg(betalt(), { typ: "utfallMarkerat", ja: true, belopp: 2000, idag: "2026-12-05" });
    expect(ja?.arende.nastaPaminnelse).toBeNull();
    const nej = nastaSteg(betalt(), { typ: "utfallMarkerat", ja: false, belopp: null, idag: "2026-12-05" });
    expect(nej?.arende.nastaPaminnelse).toBeNull();
  });
  it("ja kräver ett helt belopp på minst 1 kr", () => {
    for (const belopp of [0, -5, 1.5]) {
      expect(nastaSteg(betalt(), { typ: "utfallMarkerat", ja: true, belopp, idag: "2026-12-05" })).toBeNull();
    }
  });
  it("obetalda ärenden kan inte få alla pengar tillbaka", () => {
    expect(nastaSteg(skickat(), { typ: "allaPengarTillbaka" })).toBeNull();
  });
});
