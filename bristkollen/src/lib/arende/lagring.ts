/**
 * Lagring av ärenden, meddelanden och bilagor. Brevet och meddelandena ändras aldrig – det är beviset.
 * Minnesvarianten används i testläget, Supabase (REST, utan SDK) i skarpt läge.
 */
import type { Kategori } from "@/lib/ai/typer";
import type { Arende, Orsak } from "./status";

export type Meddelande = {
  id: string;
  arendeId: string;
  riktning: "ut" | "in";
  typ: "anmalan" | "paminnelse" | "kundsvar" | "krav" | "hyresvardssvar" | "okand_avsandare";
  fran: string;
  till: string;
  kopia: string | null;
  amne: string;
  text: string;
  sha256: string;
  /** Id hos Resend. Unikt, så att samma mejl inte sparas två gånger. */
  leverantorId: string | null;
  aiSammanfattning: string | null;
  aiKategori: Kategori | null;
  aiFraga: string | null;
  skapad: string;
};

export type Bilaga = {
  id: string;
  arendeId: string;
  meddelandeId: string | null;
  kalla: "kund" | "hyresvard";
  filnamn: string;
  mime: string;
  storlek: number;
  sha256: string;
  sokvag: string;
  skapad: string;
};

/** En betalning eller återbetalning. Underlag för bokföringen – sparas även om ärendet raderas. */
export type Betalningsrad = {
  id: string;
  /** Null när ärendet har raderats. */
  arendeId: string | null;
  kortId: string;
  typ: "betalning" | "aterbetalning";
  /** Kronor. */
  belopp: number;
  /** Null för ärendets betalning. "dubbel" för en andra betalning och dess återbetalning. */
  orsak: Orsak | null;
  /** Session-id för betalning, återbetalnings-id när återbetalningen lyckats. Unikt. */
  stripeId: string | null;
  /** Stripes payment intent – behövs för att återbetala. */
  stripeBetalning: string | null;
  status: "klar" | "vantar" | "misslyckad" | "stoppad";
  skapad: string;
  uppdaterad: string;
};

export interface ArendeLagring {
  namn: "minne" | "supabase";
  skapa(a: Arende): Promise<void>;
  hamtaViaId(id: string): Promise<Arende | null>;
  hamtaViaBekrafta(hash: string): Promise<Arende | null>;
  hamtaViaKortId(kortId: string): Promise<Arende | null>;
  uppdatera(id: string, andring: Partial<Arende>): Promise<void>;
  laggTillMeddelande(m: Meddelande): Promise<"ny" | "dubblett">;
  meddelanden(arendeId: string): Promise<Meddelande[]>;
  laggTillBilaga(b: Bilaga): Promise<void>;
  bilagor(arendeId: string): Promise<Bilaga[]>;
  /** "dubblett" när en rad med samma Stripe-id redan finns. */
  laggTillBetalning(b: Betalningsrad): Promise<"ny" | "dubblett">;
  /**
   * Den som anropar ska alltid sätta `uppdaterad` i ändringen. Fältet styr kontrollen av fastnade rader
   * (misslyckadeAterbetalningar) och ingår i nyckeln som gör nya återbetalningsförsök säkra mot dubbletter.
   */
  uppdateraBetalning(id: string, andring: Partial<Betalningsrad>): Promise<void>;
  /**
   * Stripe säger att en återbetalning som vi sparat som klar ändå misslyckades (till exempel Klarna). Raden ändras bara
   * om den fortfarande är klar och hör till just den återbetalningen (stripeId): en sen händelse om ett tidigare försök
   * får aldrig skriva över ett senare lyckat försök, och en stoppad rad förblir stoppad. True om en rad ändrades.
   */
  markeraAterbetalningMisslyckad(radId: string, stripeId: string, uppdaterad: string): Promise<boolean>;
  betalningar(arendeId: string): Promise<Betalningsrad[]>;
  /**
   * Återbetalningar att försöka igen: misslyckade, och – om fastnadeFore anges – väntande som inte har ändrats sedan
   * dess (till exempel om processen dog mellan sparandet och Stripes svar).
   */
  misslyckadeAterbetalningar(fastnadeFore?: string): Promise<Betalningsrad[]>;
  /**
   * Ärenden som den dagliga körningen ska titta på: öppna, väntar på betalning, betalda men inte skickade,
   * och betalda åtgärdade ärenden utan utfall.
   */
  aktiva(): Promise<Arende[]>;
  /** Obekräftade ärenden vars bekräftelselänk har gått ut. */
  utgangna(nu: string): Promise<Arende[]>;
  /** Raderar ärendet med meddelanden och bilagor. Betalningsraderna sparas, utan koppling till ärendet. */
  radera(id: string): Promise<void>;
}

export type Minne = { arenden: Map<string, Arende>; meddelanden: Meddelande[]; bilagor: Bilaga[]; betalningar: Betalningsrad[] };
export const tomtMinne = (): Minne => ({ arenden: new Map(), meddelanden: [], bilagor: [], betalningar: [] });

/**
 * Varje sorts återbetalning (utom för dubbelbetalningar) får bara göras en gång per ärende.
 * Samma regel som det unika indexet halvhyra_betalning_en_aterbetalning i databasen. Skyddar mot dubbelklick
 * och mot att nattjobbet och ägaren gör samma sak samtidigt.
 */
function arSammaAterbetalning(x: Betalningsrad, b: Betalningsrad): boolean {
  return (
    b.typ === "aterbetalning" &&
    b.orsak !== "dubbel" &&
    b.arendeId !== null &&
    x.typ === "aterbetalning" &&
    x.arendeId === b.arendeId &&
    x.orsak === b.orsak
  );
}

/**
 * En dubbelbetalning återbetalas bara en gång (samma betalning hos Stripe). Samma regel som det unika indexet
 * halvhyra_betalning_en_dubbel_aterbetalning i databasen: ett nytt webhookförsök kan aldrig ge en andra återbetalning.
 */
function arSammaDubbelAterbetalning(x: Betalningsrad, b: Betalningsrad): boolean {
  return (
    b.typ === "aterbetalning" &&
    b.orsak === "dubbel" &&
    b.stripeBetalning !== null &&
    x.typ === "aterbetalning" &&
    x.orsak === "dubbel" &&
    x.stripeBetalning === b.stripeBetalning
  );
}

/**
 * Bara en betalning per ärende räknas som ärendets egen (orsak null), fler blir dubbelbetalningar. Samma regel som det
 * unika indexet halvhyra_betalning_en_betalning i databasen: två Checkout-sessioner som betalas samtidigt kan inte
 * båda bli ärendets betalning.
 */
function arAndraEgnaBetalning(x: Betalningsrad, b: Betalningsrad): boolean {
  return (
    b.typ === "betalning" &&
    b.orsak === null &&
    b.arendeId !== null &&
    x.typ === "betalning" &&
    x.orsak === null &&
    x.arendeId === b.arendeId
  );
}

/** Samma urval som filtret i supabaseLagring.aktiva(). */
export function arAktivt(a: Pick<Arende, "status" | "betald" | "utfall">): boolean {
  if (a.status === "skickad" || a.status === "besvarad" || a.status === "vantar_betalning") return true;
  if (a.status === "atgardad") return a.betald !== null && a.utfall === null;
  if (a.status === "obetald") return a.betald !== null;
  return false;
}

// Ligger på globalThis så att innehållet överlever omladdning i utvecklingsläget.
const globalt = globalThis as unknown as { __arendeMinne?: Minne };

export function minnesLagring(minne: Minne = (globalt.__arendeMinne ??= tomtMinne())): ArendeLagring {
  const hitta = (villkor: (a: Arende) => boolean) => {
    const a = [...minne.arenden.values()].find(villkor);
    return a ? { ...a } : null;
  };
  return {
    namn: "minne",
    async skapa(a) {
      minne.arenden.set(a.id, { ...a });
    },
    async hamtaViaId(id) {
      return hitta((a) => a.id === id);
    },
    async hamtaViaBekrafta(hash) {
      return hitta((a) => a.bekraftaHash === hash);
    },
    async hamtaViaKortId(kortId) {
      return hitta((a) => a.kortId === kortId);
    },
    async uppdatera(id, andring) {
      const a = minne.arenden.get(id);
      if (a) minne.arenden.set(id, { ...a, ...andring });
    },
    async laggTillMeddelande(m) {
      if (m.leverantorId && minne.meddelanden.some((x) => x.leverantorId === m.leverantorId)) return "dubblett";
      minne.meddelanden.push({ ...m });
      return "ny";
    },
    async meddelanden(arendeId) {
      return minne.meddelanden.filter((m) => m.arendeId === arendeId).sort((a, b) => a.skapad.localeCompare(b.skapad));
    },
    async laggTillBilaga(b) {
      minne.bilagor.push({ ...b });
    },
    async bilagor(arendeId) {
      return minne.bilagor.filter((b) => b.arendeId === arendeId);
    },
    async aktiva() {
      return [...minne.arenden.values()].filter(arAktivt);
    },
    async utgangna(nu) {
      return [...minne.arenden.values()].filter((a) => a.status === "vantar_bekraftelse" && a.bekraftaGiltigTill < nu);
    },
    async laggTillBetalning(b) {
      // Samma regel som databasens check-regel halvhyra_betalning_aterbetalning_orsak. Utan orsak slipper raden förbi dubblettskyddet.
      if (b.typ === "aterbetalning" && b.orsak === null) throw new Error("Återbetalning saknar orsak");
      if (b.stripeId && minne.betalningar.some((x) => x.stripeId === b.stripeId)) return "dubblett";
      if (minne.betalningar.some((x) => arSammaAterbetalning(x, b) || arSammaDubbelAterbetalning(x, b) || arAndraEgnaBetalning(x, b))) {
        return "dubblett";
      }
      minne.betalningar.push({ ...b });
      return "ny";
    },
    async uppdateraBetalning(id, andring) {
      minne.betalningar = minne.betalningar.map((b) => (b.id === id ? { ...b, ...andring } : b));
    },
    async markeraAterbetalningMisslyckad(radId, stripeId, uppdaterad) {
      const traff = minne.betalningar.some((b) => b.id === radId && b.stripeId === stripeId && b.status === "klar");
      if (!traff) return false;
      minne.betalningar = minne.betalningar.map((b) => (b.id === radId ? { ...b, status: "misslyckad", uppdaterad } : b));
      return true;
    },
    async betalningar(arendeId) {
      return minne.betalningar.filter((b) => b.arendeId === arendeId).sort((a, b) => a.skapad.localeCompare(b.skapad)).map((b) => ({ ...b }));
    },
    async misslyckadeAterbetalningar(fastnadeFore) {
      return minne.betalningar
        .filter(
          (b) =>
            b.typ === "aterbetalning" &&
            (b.status === "misslyckad" || (fastnadeFore !== undefined && b.status === "vantar" && b.uppdaterad < fastnadeFore)),
        )
        .map((b) => ({ ...b }));
    },
    async radera(id) {
      minne.arenden.delete(id);
      minne.meddelanden = minne.meddelanden.filter((m) => m.arendeId !== id);
      minne.bilagor = minne.bilagor.filter((b) => b.arendeId !== id);
      minne.betalningar = minne.betalningar.map((b) => (b.arendeId === id ? { ...b, arendeId: null } : b));
    },
  };
}

const tillSnake = (s: string) => s.replace(/[A-Z]/g, (b) => `_${b.toLowerCase()}`);
const tillCamel = (s: string) => s.replace(/_([a-z0-9])/g, (_, b: string) => b.toUpperCase());
const tillRad = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [tillSnake(k), v]));
const franRad = <T>(r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [tillCamel(k), v])) as T;

/** Samma urval som arAktivt(). */
const AKTIVA_FILTER =
  "/halvhyra_arende?or=(status.in.(skickad,besvarad,vantar_betalning),and(status.eq.atgardad,betald.not.is.null,utfall.is.null),and(status.eq.obetald,betald.not.is.null))&select=*";
/** Supabase (PostgREST) ger som mest så här många rader per anrop. */
const SIDSTORLEK = 1000;

/**
 * Tabellerna heter halvhyra_… eftersom Supabase-projektet delas med MarkPortfolio (se supabase/schema.sql).
 */
export function supabaseLagring(url: string, nyckel: string, fetchFn: typeof fetch = fetch): ArendeLagring {
  const bas = `${url.replace(/\/$/, "")}/rest/v1`;
  async function anrop(sokvag: string, init: { method?: string; body?: unknown; prefer?: string } = {}) {
    const svar = await fetchFn(`${bas}${sokvag}`, {
      method: init.method ?? "GET",
      headers: {
        apikey: nyckel,
        Authorization: `Bearer ${nyckel}`,
        "Content-Type": "application/json",
        ...(init.prefer ? { Prefer: init.prefer } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
    if (!svar.ok) {
      const kod = ((await svar.json().catch(() => null)) as { code?: unknown } | null)?.code;
      throw new Error(`Supabase svarade ${svar.status}${typeof kod === "string" ? ` (${kod})` : ""}`);
    }
    const text = await svar.text();
    return text ? (JSON.parse(text) as unknown) : null;
  }
  const rader = async <T>(sokvag: string) => ((await anrop(sokvag)) as Record<string, unknown>[]).map((r) => franRad<T>(r));
  const en = async (kolumn: string, varde: string) =>
    (await rader<Arende>(`/halvhyra_arende?${kolumn}=eq.${encodeURIComponent(varde)}&select=*&limit=1`))[0] ?? null;
  const id = (v: string) => encodeURIComponent(v);

  return {
    namn: "supabase",
    async skapa(a) {
      await anrop("/halvhyra_arende", { method: "POST", body: tillRad(a), prefer: "return=minimal" });
    },
    hamtaViaId: (arendeId) => en("id", arendeId),
    hamtaViaBekrafta: (hash) => en("bekrafta_hash", hash),
    hamtaViaKortId: (kortId) => en("kort_id", kortId),
    async uppdatera(arendeId, andring) {
      await anrop(`/halvhyra_arende?id=eq.${id(arendeId)}`, { method: "PATCH", body: tillRad(andring), prefer: "return=minimal" });
    },
    async laggTillMeddelande(m) {
      const svar = (await anrop("/halvhyra_meddelande?on_conflict=leverantor_id", {
        method: "POST",
        body: tillRad(m),
        prefer: "resolution=ignore-duplicates,return=representation",
      })) as unknown[];
      return svar.length === 0 ? "dubblett" : "ny";
    },
    meddelanden: (arendeId) => rader<Meddelande>(`/halvhyra_meddelande?arende_id=eq.${id(arendeId)}&select=*&order=skapad.asc`),
    async laggTillBilaga(b) {
      await anrop("/halvhyra_bilaga", { method: "POST", body: tillRad(b), prefer: "return=minimal" });
    },
    bilagor: (arendeId) => rader<Bilaga>(`/halvhyra_bilaga?arende_id=eq.${id(arendeId)}&select=*&order=skapad.asc`),
    async aktiva() {
      // Supabase ger högst 1000 rader per anrop, och servern kan ha en lägre gräns (max_rows). Därför sida för sida i
      // fast ordning (id) tills en sida är tom, med nästa sida räknad från det som faktiskt kom tillbaka.
      const alla: Arende[] = [];
      for (;;) {
        const sida = await rader<Arende>(`${AKTIVA_FILTER}&order=id.asc&limit=${SIDSTORLEK}&offset=${alla.length}`);
        if (sida.length === 0) return alla;
        alla.push(...sida);
      }
    },
    utgangna: (nu) => rader<Arende>(`/halvhyra_arende?status=eq.vantar_bekraftelse&bekrafta_giltig_till=lt.${id(nu)}&select=*`),
    async laggTillBetalning(b) {
      try {
        const svar = (await anrop("/halvhyra_betalning?on_conflict=stripe_id", {
          method: "POST",
          body: tillRad(b),
          prefer: "resolution=ignore-duplicates,return=representation",
        })) as unknown[];
        return svar.length === 0 ? "dubblett" : "ny";
      } catch (e) {
        // 23505 (unik nyckel): samma sorts återbetalning, samma dubbelbetalning eller ärendets egen betalning finns redan
        // (index halvhyra_betalning_en_aterbetalning, _en_dubbel_aterbetalning och _en_betalning).
        // Andra fel, även andra 409 (till exempel 23503 när ärendet raderats samtidigt), kastas vidare.
        if (e instanceof Error && e.message.includes("(23505)")) return "dubblett";
        throw e;
      }
    },
    async uppdateraBetalning(radId, andring) {
      await anrop(`/halvhyra_betalning?id=eq.${id(radId)}`, { method: "PATCH", body: tillRad(andring), prefer: "return=minimal" });
    },
    async markeraAterbetalningMisslyckad(radId, stripeId, uppdaterad) {
      // Villkoren i URL:en gör ändringen atomisk i databasen: ingen rad kommer tillbaka om raden inte längre är klar.
      const svar = await anrop(`/halvhyra_betalning?id=eq.${id(radId)}&stripe_id=eq.${id(stripeId)}&status=eq.klar`, {
        method: "PATCH",
        body: tillRad({ status: "misslyckad", uppdaterad }),
        prefer: "return=representation",
      });
      return Array.isArray(svar) && svar.length > 0;
    },
    betalningar: (arendeId) => rader<Betalningsrad>(`/halvhyra_betalning?arende_id=eq.${id(arendeId)}&select=*&order=skapad.asc`),
    async misslyckadeAterbetalningar(fastnadeFore) {
      if (fastnadeFore === undefined) {
        return rader<Betalningsrad>("/halvhyra_betalning?typ=eq.aterbetalning&status=eq.misslyckad&select=*&order=skapad.asc");
      }
      if (Number.isNaN(Date.parse(fastnadeFore))) throw new Error("Ogiltig tid för fastnade återbetalningar");
      // Värdet står inom citattecken (%22) så att kolon och plus i tiden inte tolkas som PostgREST-syntax.
      return rader<Betalningsrad>(
        `/halvhyra_betalning?typ=eq.aterbetalning&or=(status.eq.misslyckad,and(status.eq.vantar,uppdaterad.lt.%22${id(fastnadeFore)}%22))&select=*&order=skapad.asc`,
      );
    },
    async radera(arendeId) {
      await anrop(`/halvhyra_arende?id=eq.${id(arendeId)}`, { method: "DELETE", prefer: "return=minimal" });
    },
  };
}
