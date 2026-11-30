/**
 * Stripe via REST, utan SDK – fungerar likadant i Node och i Cloudflare Workers.
 * Två anrop: skapa Checkout Session och återbetala. Plus kontroll av webhookens signatur med Web Crypto.
 */

/** Kontots API-version (kontrollerad 2026-11-30). Samma version används för webhooken. */
export const STRIPE_VERSION = "2026-05-27.dahlia";
const BAS = "https://api.stripe.com/v1";
/** Webhooken godtar högst 5 minuter gamla händelser. */
const TOLERANS_SEK = 300;

export type SessionIn = {
  arendeId: string;
  kortId: string;
  /** Kronor. Skickas i öre till Stripe. */
  belopp: number;
  epost: string;
  lyckadUrl: string;
  avbrytUrl: string;
};
export type AterbetalningIn = {
  betalning: string;
  belopp: number;
  nyckel: string;
  /**
   * forsok: ny idempotensnyckel för ett nytt försök (till exempel radens senaste uppdateringstid), så att Stripe
   * inte spelar upp ett gammalt svar. metadata[nyckel] är alltid densamma, så hittaAterbetalning hittar alla försök.
   */
  forsok?: string;
};

export interface StripeKlient {
  skapaSession(in_: SessionIn): Promise<{ id: string; url: string }>;
  /** Nyckeln skickas både som idempotensnyckel och som metadata, så att återbetalningen går att hitta igen. */
  aterbetala(in_: AterbetalningIn): Promise<{ id: string; status: string }>;
  /**
   * Finns redan en återbetalning med den här nyckeln för betalningen? Används före ett nytt försök, eftersom
   * Stripe bara minns idempotensnycklar i ungefär 24 timmar.
   */
  hittaAterbetalning(betalning: string, nyckel: string): Promise<{ id: string } | null>;
}

/** Felet för ett svar som inte är 2xx. Tar med Stripes felkod när den finns, till exempel "Stripe svarade 402 (card_declined)". */
async function stripeFel(svar: Response): Promise<Error> {
  const j = (await svar.json().catch(() => null)) as { error?: { code?: unknown } } | null;
  const kod = typeof j?.error?.code === "string" ? j.error.code : "";
  return new Error(`Stripe svarade ${svar.status}${kod ? ` (${kod})` : ""}`);
}

export function stripeKlient(nyckel: string, fetchFn: typeof fetch = fetch): StripeKlient {
  // cache: "no-store" – återbetalningssökningen hindrar dubbla återbetalningar och får aldrig komma ur en cache.
  async function hamta(sokvag: string) {
    const svar = await fetchFn(`${BAS}${sokvag}`, {
      headers: { Authorization: `Bearer ${nyckel}`, "Stripe-Version": STRIPE_VERSION },
      cache: "no-store",
    });
    if (!svar.ok) throw await stripeFel(svar);
    return (await svar.json()) as Record<string, unknown>;
  }
  async function post(sokvag: string, falt: Record<string, string>, idempotens?: string) {
    const svar = await fetchFn(`${BAS}${sokvag}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${nyckel}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Stripe-Version": STRIPE_VERSION,
        ...(idempotens ? { "Idempotency-Key": idempotens } : {}),
      },
      body: new URLSearchParams(falt).toString(),
      cache: "no-store",
    });
    if (!svar.ok) throw await stripeFel(svar);
    return (await svar.json()) as Record<string, unknown>;
  }

  return {
    async skapaSession(s) {
      const j = await post("/checkout/sessions", {
        mode: "payment",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "sek",
        "line_items[0][price_data][unit_amount]": String(Math.round(s.belopp * 100)),
        "line_items[0][price_data][product_data][name]": `Halvhyra.se – anmälan och krav, ärende ${s.kortId}`,
        customer_email: s.epost,
        client_reference_id: s.arendeId,
        "metadata[arende_id]": s.arendeId,
        "payment_intent_data[metadata][arende_id]": s.arendeId,
        "payment_intent_data[statement_descriptor_suffix]": "HALVHYRA",
        locale: "sv",
        success_url: s.lyckadUrl,
        cancel_url: s.avbrytUrl,
      });
      if (typeof j.id !== "string" || typeof j.url !== "string") throw new Error("Stripe gav ingen betalsida");
      return { id: j.id, url: j.url };
    },
    async aterbetala(r) {
      const j = await post(
        "/refunds",
        { payment_intent: r.betalning, amount: String(Math.round(r.belopp * 100)), "metadata[nyckel]": r.nyckel },
        r.forsok ? `${r.nyckel}-${r.forsok}` : r.nyckel,
      );
      const status = String(j.status);
      // Klarna och liknande kan ge "pending" – pengarna är på väg. Bara failed och canceled är fel.
      if (status === "failed" || status === "canceled") throw new Error(`Återbetalningen ${status}`);
      if (typeof j.id !== "string") throw new Error("Stripe gav inget id för återbetalningen");
      return { id: j.id, status };
    },
    async hittaAterbetalning(betalning, nyckelAttHitta) {
      const j = await hamta(`/refunds?payment_intent=${encodeURIComponent(betalning)}&limit=100`);
      const lista = Array.isArray(j.data) ? (j.data as { id?: unknown; status?: unknown; metadata?: { nyckel?: unknown } }[]) : [];
      const traff = lista.find(
        (r) => r.metadata?.nyckel === nyckelAttHitta && r.status !== "failed" && r.status !== "canceled" && typeof r.id === "string",
      );
      if (traff) return { id: traff.id as string };
      // Fler återbetalningar än vi hämtade: då vet vi inte att den saknas. Hellre fel än en dubbel återbetalning.
      if (j.has_more === true) throw new Error("För många återbetalningar att söka bland");
      return null;
    },
  };
}

export type StripeAnrop = { typ: "session"; in_: SessionIn } | { typ: "aterbetalning"; in_: AterbetalningIn };

/**
 * Låtsas-Stripe för testläget och testerna. felPa gör att vissa anrop misslyckas.
 * redanGjorda: återbetalningar som "redan finns hos Stripe" (nyckel → id), för att testa nya försök.
 */
export function falskStripe(
  logg: StripeAnrop[] = [],
  felPa?: (a: StripeAnrop) => boolean,
  redanGjorda: Map<string, string> = new Map(),
): StripeKlient {
  let n = 0;
  return {
    async hittaAterbetalning(_betalning, nyckel) {
      const id = redanGjorda.get(nyckel);
      return id ? { id } : null;
    },
    async skapaSession(in_) {
      const anrop: StripeAnrop = { typ: "session", in_ };
      if (felPa?.(anrop)) throw new Error("Stripe svarade 500");
      logg.push(anrop);
      n++;
      return { id: `cs_test_${n}`, url: `https://checkout.stripe.com/c/pay/cs_test_${n}` };
    },
    async aterbetala(in_) {
      const anrop: StripeAnrop = { typ: "aterbetalning", in_ };
      if (felPa?.(anrop)) throw new Error("Stripe svarade 500");
      logg.push(anrop);
      n++;
      redanGjorda.set(in_.nyckel, `re_test_${n}`);
      return { id: `re_test_${n}`, status: "succeeded" };
    },
  };
}

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

function likaKonstantTid(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let skillnad = 0;
  for (let i = 0; i < a.length; i++) skillnad |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return skillnad === 0;
}

/** Stripe-Signature: "t=<sekunder>,v1=<hex>[,v1=<hex>…]". HMAC-SHA256 av "<t>.<payload>" med webhook-hemligheten. */
export async function verifieraStripeSignatur(
  payload: string,
  header: string | null,
  hemlighet: string,
  nuSek: number = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!header || !hemlighet) return false;
  const delar = header.split(",").map((d) => d.trim().split("="));
  // Tiden behålls som text och signeras exakt som den står i headern. Number(t) används bara för tidsgränsen.
  const t = delar.find(([k]) => k === "t")?.[1];
  const signaturer = delar.filter(([k, v]) => k === "v1" && v).map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || signaturer.length === 0 || Math.abs(nuSek - Number(t)) > TOLERANS_SEK) return false;
  const kodare = new TextEncoder();
  const nyckel = await crypto.subtle.importKey("raw", kodare.encode(hemlighet), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const vantad = hex(await crypto.subtle.sign("HMAC", nyckel, kodare.encode(`${t}.${payload}`)));
  return signaturer.some((s) => likaKonstantTid(s, vantad));
}
