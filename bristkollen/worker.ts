/**
 * Ingången på Cloudflare: Next.js-appen (byggd av OpenNext) plus det dagliga jobbet.
 * Cron-triggern anropar samma route som Vercel Cron gjorde, med CRON_SECRET som Bearer-token.
 */
// Filen skapas av `opennextjs-cloudflare build` och finns inte alltid när typerna kontrolleras.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { default as app } from "./.open-next/worker.js";

type Env = { CRON_SECRET?: string };
type Ctx = { waitUntil(p: Promise<unknown>): void };

const worker = {
  // www.halvhyra.se → halvhyra.se (permanent, som på Vercel).
  fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> | Response {
    const url = new URL(request.url);
    if (url.hostname === "www.halvhyra.se") {
      url.hostname = "halvhyra.se";
      return Response.redirect(url.toString(), 308);
    }
    return app.fetch(request, env, ctx);
  },
  async scheduled(_handelse: unknown, env: Env, ctx: Ctx) {
    const fraga = new Request("https://halvhyra.se/api/cron/dagligen", {
      headers: env.CRON_SECRET ? { authorization: `Bearer ${env.CRON_SECRET}` } : {},
    });
    const svar: Response = await app.fetch(fraga, env, ctx);
    const text = await svar.text();
    if (!svar.ok) throw new Error(`Dagliga jobbet svarade ${svar.status}: ${text.slice(0, 300)}`);
    console.log("Dagliga jobbet:", text.slice(0, 300));
  },
};

export default worker;
