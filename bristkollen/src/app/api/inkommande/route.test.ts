import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const RA = Buffer.from("webhook-hemlighet-for-test-12345");
const SKARP = {
  RESEND_API_KEY: "re_x", UTSKICK_FRAN: "anmalan@halvhyra.se", SUPABASE_URL: "https://p.supabase.co", SUPABASE_SECRET_KEY: "sb",
  SVAR_DOMAN: "svar.halvhyra.se", RESEND_WEBHOOK_SECRET: `whsec_${RA.toString("base64")}`, CRON_SECRET: "cron", LANK_HEMLIGHET: "lank",
};
function signerat(body: string, giltig = true) {
  const id = "msg_1";
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", giltig ? RA : Buffer.from("fel")).update(`${id}.${ts}.${body}`).digest("base64");
  return new Request("http://localhost/api/inkommande", { method: "POST", headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` }, body });
}

afterEach(() => vi.unstubAllEnvs());

describe("inkommande mejl", () => {
  it("finns inte utanför skarpt läge", async () => {
    expect((await POST(signerat("{}"))).status).toBe(404);
  });
  describe("i skarpt läge", () => {
    const stubba = () => Object.entries(SKARP).forEach(([k, v]) => vi.stubEnv(k, v));
    it("avvisar fel signatur", async () => {
      stubba();
      expect((await POST(signerat('{"type":"email.received"}', false))).status).toBe(401);
    });
    it("svarar 200 utan åtgärd för andra händelser och okända adresser", async () => {
      stubba();
      const fetchSpion = vi.spyOn(globalThis, "fetch");
      expect((await POST(signerat('{"type":"email.sent","data":{}}'))).status).toBe(200);
      expect((await POST(signerat(JSON.stringify({ type: "email.received", data: { email_id: "e1", to: ["hej@halvhyra.se"] } })))).status).toBe(200);
      expect(fetchSpion).not.toHaveBeenCalled();
      fetchSpion.mockRestore();
    });
  });
});

describe("mejl till hej@ och andra adresser", () => {
  function falskResend(fran: string) {
    const skickat: Record<string, unknown>[] = [];
    const spion = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const adress = String(url);
      if (adress.includes("/emails/receiving/")) {
        return Response.json({ id: "e1", from: fran, to: ["hej@halvhyra.se"], cc: [], received_for: [], subject: "Fråga om\r\nhyran", text: "Hej! Hur funkar det?", html: null });
      }
      if (adress === "https://api.resend.com/emails") {
        skickat.push(JSON.parse(String(init?.body)));
        return Response.json({ id: "skickat-1" });
      }
      return new Response("okänd", { status: 500 });
    });
    return { skickat, spion };
  }
  const tillHej = () => signerat(JSON.stringify({ type: "email.received", data: { email_id: "e1", to: ["hej@halvhyra.se"] } }));

  it("skickas vidare till ägaren med svar till avsändaren", async () => {
    Object.entries({ ...SKARP, GRANSKARE_EPOST: "agare@exempel.se" }).forEach(([k, v]) => vi.stubEnv(k, v));
    const { skickat, spion } = falskResend("kund@exempel.se");
    expect((await POST(tillHej())).status).toBe(200);
    expect(skickat).toHaveLength(1);
    expect(skickat[0]).toMatchObject({ to: ["agare@exempel.se"], reply_to: ["kund@exempel.se"] });
    expect(skickat[0].subject).toBe("Till hej@halvhyra.se: Fråga om hyran");
    expect(skickat[0].text).toContain("Hej! Hur funkar det?");
    spion.mockRestore();
  });
  it("skickar aldrig vidare mejl från vår egen domän (skydd mot slingor)", async () => {
    Object.entries({ ...SKARP, GRANSKARE_EPOST: "agare@exempel.se" }).forEach(([k, v]) => vi.stubEnv(k, v));
    const { skickat, spion } = falskResend("anmalan@halvhyra.se");
    expect((await POST(tillHej())).status).toBe(200);
    expect(skickat).toHaveLength(0);
    spion.mockRestore();
  });
});

it("skickar inte vidare mejl till andra domäner på samma Resend-konto", async () => {
  Object.entries({ ...SKARP, GRANSKARE_EPOST: "agare@exempel.se" }).forEach(([k, v]) => vi.stubEnv(k, v));
  const spion = vi.spyOn(globalThis, "fetch");
  const body = JSON.stringify({ type: "email.received", data: { email_id: "e2", to: ["hej@markportfolio.se"] } });
  expect((await POST(signerat(body))).status).toBe(200);
  expect(spion).not.toHaveBeenCalled();
  spion.mockRestore();
});
