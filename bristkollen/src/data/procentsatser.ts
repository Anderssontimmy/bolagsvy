/**
 * Procentsatser för hyresnedsättning.
 *
 * UTKAST – INTE JURIDISKT GRANSKAT. Värdena kommer exakt från projektets
 * procenttabell. Ändra dem inte utan att uppdatera källan och låta en jurist
 * granska (se docs/JURIST-TODO.md).
 */

export const UTKAST = "utkast – ska granskas av jurist" as const;

export type Spann = { min: number; max: number };

export type ProcentRad = {
  namn: string;
  /** Procent av månadshyran. null = vi har inget värde än. */
  procent: Spann | null;
  /**
   * "yta": procenten gäller bara den del av lägenheten som inte går att använda.
   * Den räknas om till procent av hela hyran: procent × obrukbar yta ÷ lägenhetens yta.
   */
  berakning?: "yta";
  kalla: string;
  kallaUrl: string | null;
  status: typeof UTKAST;
};

const HEM_HYRA = "https://www.hemhyra.se/nyheter/sa-mycket-kan-din-hyra-sankas/";
const HEM_HYRA_2019 = "https://www.hemhyra.se/nyheter/sa-mycket-kan-din-hyra-sankas-vid-fel-i-lagenheten/";
const FASTIGHETER ="https://fastigheter.se/artiklar/renovering-hyresratt-regler-guide";

export const PROCENTSATSER = {
  buller: {
    namn: "Störande buller",
    procent: { min: 10, max: 35 },
    kalla: "Hyresgästföreningens referenstabell, enligt Hem & Hyra",
    kallaUrl: HEM_HYRA,
    status: UTKAST,
  },
  granne: {
    namn: "Störande granne",
    procent: { min: 10, max: 40 },
    kalla: "Hyresgästföreningens referenstabell, enligt Hem & Hyra",
    kallaUrl: HEM_HYRA,
    status: UTKAST,
  },
  renovering: {
    namn: "Buller, damm och obehag under renovering",
    procent: { min: 10, max: 20 },
    kalla: "fastigheter.se",
    kallaUrl: FASTIGHETER,
    status: UTKAST,
  },
  kok_badrum: {
    namn: "Kök eller badrum går inte att använda",
    procent: { min: 35, max: 45 },
    kalla: "fastigheter.se anger cirka 40 %. Spannet är ett utkast",
    kallaUrl: FASTIGHETER,
    status: UTKAST,
  },
  // Kyla bytt 2026-12-03 på ägarens begäran till Hem & Hyras tabell från 2019. Tabellen anger bara
  // en övre gräns ("under 10 procent"), så spannet börjar på 0 %.
  kyla_18_20: {
    namn: "Kyla, 18–20 °C",
    procent: { min: 0, max: 10 },
    kalla: "Hem & Hyras tabell från 2019 anger under 10 % vid 18–20 grader",
    kallaUrl: HEM_HYRA_2019,
    status: UTKAST,
  },
  kyla_16_18: {
    namn: "Kyla, 16–18 °C",
    procent: { min: 0, max: 50 },
    kalla: "Hem & Hyras tabell från 2019 anger under 50 % vid 16–17 grader",
    kallaUrl: HEM_HYRA_2019,
    status: UTKAST,
  },
  kyla_under_16: {
    namn: "Kyla, under 16 °C",
    procent: { min: 0, max: 100 },
    kalla: "Hem & Hyras tabell från 2019 anger under 100 % under 16 grader",
    kallaUrl: HEM_HYRA_2019,
    status: UTKAST,
  },
  // Tillagda 2026-11-25 på ägarens begäran, från samma referenstabell. När källan bara anger
  // ett värde visar vi ett spann från 0, eftersom vi aldrig visar exakta belopp.
  hiss: {
    namn: "Trasig hiss",
    procent: { min: 0, max: 5 },
    kalla: "Hyresgästföreningens referenstabell, enligt Hem & Hyra, anger 5 %. Spannet från 0 % är vårt utkast",
    kallaUrl: HEM_HYRA,
    status: UTKAST,
  },
  tvattstuga: {
    namn: "Trasig tvättstuga",
    procent: { min: 5, max: 10 },
    kalla: "Hyresgästföreningens referenstabell (tvättstuga och torkmöjligheter), enligt Hem & Hyra",
    kallaUrl: HEM_HYRA,
    status: UTKAST,
  },
  mogel: {
    namn: "Mögel",
    procent: { min: 10, max: 35 },
    kalla: "Hyresgästföreningens referenstabell, enligt Hem & Hyra",
    kallaUrl: HEM_HYRA,
    status: UTKAST,
  },
  vattenskada: {
    namn: "Vattenskada – yta som inte går att använda",
    procent: { min: 0, max: 100 },
    berakning: "yta",
    kalla:
      "Hyresgästföreningens referenstabell, enligt Hem & Hyra, anger 100 % för de kvadratmeter som inte går att använda. Spannet från 0 % är vårt utkast",
    kallaUrl: HEM_HYRA,
    status: UTKAST,
  },
} as const satisfies Record<string, ProcentRad>;

export type RadId = keyof typeof PROCENTSATSER;

/**
 * Temperaturgränser för kyla (°C). Under 16 → kyla_under_16. 16 till (men inte med) 18 → kyla_16_18.
 * 18 till (men inte med) 20 → kyla_18_20. 20 eller mer räknas inte som kallt.
 * Gränserna vid exakt 16,0, 18,0 och 20,0 °C är antaganden – se docs/JURIST-TODO.md.
 */
export const KYLA_GRANS = { mycketKallt: 16, lagstaRiktvarde: 18, varmGrans: 20 } as const;

/** Bristtyperna man väljer mellan i kalkylatorn och på väntelistan. */
export const BRISTTYPER = [
  { id: "kyla", namn: "Kallt i lägenheten" },
  { id: "renovering", namn: "Buller, damm och obehag under renovering eller stambyte" },
  { id: "kok_badrum", namn: "Kök eller badrum går inte att använda" },
  { id: "buller", namn: "Störande buller" },
  { id: "granne", namn: "Störande granne" },
  { id: "hiss", namn: "Trasig hiss" },
  { id: "tvattstuga", namn: "Trasig tvättstuga" },
  { id: "mogel", namn: "Mögel" },
  { id: "vattenskada", namn: "Vattenskada" },
] as const;

export type BristId = (typeof BRISTTYPER)[number]["id"];

export function arBristId(varde: unknown): varde is BristId {
  return typeof varde === "string" && BRISTTYPER.some((b) => b.id === varde);
}
