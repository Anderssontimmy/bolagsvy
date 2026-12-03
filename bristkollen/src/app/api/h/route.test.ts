import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../statistik/route";
import { POST } from "./route";

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1";
let anrop: { url: string; init: RequestInit }[];

beforeEach(() => {
  anrop = [];
  vi.stubEnv("SUPABASE_URL", "https://p.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_x");
  vi.stubEnv("STATS_KEY", "hemlig-nyckel");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      anrop.push({ url, init });
      if (url.includes("/halvhyra_traffar?")) {
        return Response.json([{ dag: "2026-12-03", typ: "sida", namn: "/", detalj: "", antal: 4 }]);
      }
      return new Response(null, { status: 204 });
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function traff(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("https://halvhyra.se/api/h", {
      method: "POST",
      headers: { "user-agent": UA, origin: "https://halvhyra.se", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

describe("POST /api/h", () => {
  it("räknar en giltig sidvisning via databasfunktionen", async () => {
    const svar = await traff({ k: "sida", p: "/kalkylator", r: "www.google.se", e: "mobil" });
    expect(svar.status).toBe(204);
    expect(anrop).toHaveLength(1);
    expect(anrop[0].url).toBe("https://p.supabase.co/rest/v1/rpc/halvhyra_rakna");
    const body = JSON.parse(String(anrop[0].init.body));
    expect(body.p_dag).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(body.p_rader).toEqual([
      { typ: "sida", namn: "/kalkylator", detalj: "" },
      { typ: "landning", namn: "Google", detalj: "/kalkylator" },
      { typ: "enhet", namn: "mobil", detalj: "" },
    ]);
  });

  it("räknar inte robotar, andra sajter, trasiga eller för stora träffar", async () => {
    await traff({ k: "sida", p: "/" }, { "user-agent": "Googlebot/2.1" });
    await traff({ k: "sida", p: "/" }, { origin: "https://exempel.se" });
    await traff("inte json");
    await traff({ k: "sida", p: "/a b" });
    await traff({ k: "sida", p: `/${"a".repeat(2100)}` });
    expect(anrop).toHaveLength(0);
  });

  it("räknar inget när databasen inte är inställd", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    expect((await traff({ k: "sida", p: "/" })).status).toBe(204);
    expect(anrop).toHaveLength(0);
  });

  it("ett databasfel märks aldrig på sidan", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 500 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await traff({ k: "sida", p: "/" })).status).toBe(204);
  });
});

describe("GET /api/statistik", () => {
  const hamta = (nyckel?: string, dagar = "7") =>
    GET(
      new Request(`https://halvhyra.se/api/statistik?dagar=${dagar}`, {
        headers: nyckel ? { authorization: `Bearer ${nyckel}` } : {},
      }),
    );

  it("kräver rätt nyckel", async () => {
    expect((await hamta()).status).toBe(401);
    expect((await hamta("fel")).status).toBe(401);
    vi.stubEnv("STATS_KEY", "");
    expect((await hamta("")).status).toBe(401);
    expect(anrop).toHaveLength(0);
  });

  it("ger raderna från och med första dagen i perioden", async () => {
    const svar = await hamta("hemlig-nyckel");
    expect(svar.status).toBe(200);
    expect(svar.headers.get("cache-control")).toBe("no-store");
    const json = await svar.json();
    expect(json.rader).toEqual([{ dag: "2026-12-03", typ: "sida", namn: "/", detalj: "", antal: 4 }]);
    expect(anrop[0].url).toContain(`dag=gte.${json.fran}`);
  });
});
