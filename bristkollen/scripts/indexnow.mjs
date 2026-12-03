// Anmäler adresser till IndexNow (Bing, och via Bing bl.a. Copilot; Google använder det inte). Körs efter en driftsättning:
// `npm run indexnow` skickar alla adresser i den publicerade sitemapen, `npm run indexnow -- /artiklar/x ...` bara de angivna.
// Nyckeln är filen public/<32 hextecken>.txt, som måste vara publicerad innan anropet.
import { readdirSync } from "node:fs";
import { join } from "node:path";

const SAJT = "https://halvhyra.se";
const nyckelfil = readdirSync(join(process.cwd(), "public")).find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
if (!nyckelfil) throw new Error("Ingen IndexNow-nyckel i public/.");
const nyckel = nyckelfil.slice(0, -4);

const args = process.argv.slice(2);
const adresser =
  args.length > 0
    ? args.map((a) => (a.startsWith("http") ? a : `${SAJT}${a}`))
    : [...(await (await fetch(`${SAJT}/sitemap.xml`)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

const svar = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: new URL(SAJT).host, key: nyckel, keyLocation: `${SAJT}/${nyckelfil}`, urlList: adresser }),
});
console.log(`IndexNow: ${adresser.length} adresser, svar ${svar.status} ${svar.statusText}`);
if (!svar.ok) {
  console.log(await svar.text());
  process.exit(1);
}
