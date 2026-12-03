/** Mejl till en ärendeadress (arende-<kortId>@…): kundens egna svar går vidare till ägaren, hyresvärdens svar till kunden. */
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exempelArende, falskEpost, testTjanster } from "@/lib/arende/testdata";
import type { Tjanster } from "@/lib/arende/tjanst";
import type { Mejl, MottagetMejl } from "@/lib/epost";
import { POST } from "./route";

const overstyr = vi.hoisted(() => ({ tjanster: null as Tjanster | null }));
vi.mock("@/lib/arende/tjanst", async (importOriginal) => {
  const riktig = await importOriginal<typeof import("@/lib/arende/tjanst")>();
  return { ...riktig, hamtaTjanster: (...args: Parameters<typeof riktig.hamtaTjanster>) => overstyr.tjanster ?? riktig.hamtaTjanster(...args) };
});

const RA = Buffer.from("webhook-hemlighet-for-test-12345");
const AGARE = "kontakt@exempel.se";
const a = exempelArende({ status: "skickad", skickad: "2026-12-01T09:00:00.000Z", skickadDatum: "2026-12-01" });

function signerat(body: string) {
  const id = "msg_1";
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", RA).update(`${id}.${ts}.${body}`).digest("base64");
  return new Request("http://localhost/api/inkommande", { method: "POST", headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` }, body });
}
const tillArende = () =>
  signerat(JSON.stringify({ type: "email.received", data: { email_id: "e1", to: [`arende-${a.kortId}@svar.halvhyra.se`] } }));

async function uppsattning(mejl: Partial<MottagetMejl>) {
  const skickat: Mejl[] = [];
  const hamtadeBilagor: string[] = [];
  const t = testTjanster({
    epost: falskEpost(skickat),
    kontaktTill: AGARE,
    webhookHemlighet: `whsec_${RA.toString("base64")}`,
    mottagning: {
      async hamtaMejl() {
        return { id: "e1", fran: "", till: [], kopia: [], mottagenFor: [], amne: "Sv: Din anmälan är granskad", text: "Jag vill ångra mitt köp.", html: null, autentisering: null, ...mejl };
      },
      async hamtaBilagor(id) {
        hamtadeBilagor.push(id);
        return [];
      },
      async laddaNer() {
        return Buffer.from("x");
      },
    },
  });
  await t.lagring.skapa(a);
  overstyr.tjanster = t;
  return { t, skickat, hamtadeBilagor };
}

afterEach(() => {
  overstyr.tjanster = null;
});

describe("mejl till ärendets adress", () => {
  it("kundens svar sparas och skickas vidare till ägaren, utan att hämta bilagor eller tolkas som hyresvärdens svar", async () => {
    const { t, skickat, hamtadeBilagor } = await uppsattning({ fran: "Anna Andersson <ANNA@exempel.se>" });
    expect((await POST(tillArende())).status).toBe(200);
    expect(skickat).toHaveLength(1);
    expect(skickat[0]).toMatchObject({ till: [AGARE], svarTill: [a.kundEpost], amne: "Svar från kunden: Sv: Din anmälan är granskad" });
    expect(skickat[0].text).toContain("Jag vill ångra mitt köp.");
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ riktning: "in", typ: "okand_avsandare" }]);
    expect(hamtadeBilagor).toEqual([]);
    expect((await t.lagring.hamtaViaKortId(a.kortId))?.status).toBe("skickad");
  });
  it("kundens svar med förfalskad avsändare (DMARC misslyckas) skickas inte vidare", async () => {
    const { skickat } = await uppsattning({ fran: a.kundEpost, autentisering: { spf: "fail", dkim: "fail", dmarc: "fail" } });
    expect((await POST(tillArende())).status).toBe(200);
    expect(skickat).toEqual([]);
  });
  it("hyresvärdens svar går till kunden, inte till ägaren", async () => {
    const { t, skickat } = await uppsattning({ fran: a.hyresvardEpost, text: "Vi kommer på torsdag." });
    expect((await POST(tillArende())).status).toBe(200);
    expect(skickat.map((m) => m.till)).toEqual([[a.kundEpost]]);
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "hyresvardssvar" }]);
  });
  it("en okänd avsändare sparas men skickas inte vidare", async () => {
    const { t, skickat } = await uppsattning({ fran: "bedragare@annan.se" });
    expect((await POST(tillArende())).status).toBe(200);
    expect(skickat).toEqual([]);
    expect(await t.lagring.meddelanden(a.id)).toMatchObject([{ typ: "okand_avsandare" }]);
  });
});
