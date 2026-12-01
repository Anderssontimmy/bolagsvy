/**
 * Körs en gång per dag (Cloudflare Cron Trigger i worker.ts). CRON_SECRET skickas som Bearer-token.
 * Raderar obekräftade ärenden vars länk har gått ut, kör den dagliga kontrollen (påminnelser, frågor,
 * betalningstid, krav och garanti) och försöker igen med misslyckade återbetalningar.
 */
import { brand } from "@/config/brand";
import { hantera } from "@/lib/arende/motor";
import { hamtaTjanster, idagSverige } from "@/lib/arende/tjanst";
import { skickaAterbetalning } from "@/lib/betalning/aterbetalning";
import { taEmotBetalning } from "@/lib/betalning/betalning";

export async function GET(request: Request) {
  const t = hamtaTjanster();
  if (t.lage === "av") return new Response(null, { status: 404 });
  if (t.cronHemlighet && request.headers.get("authorization") !== `Bearer ${t.cronHemlighet}`) {
    return new Response(null, { status: 401 });
  }
  const nu = new Date();
  const idag = idagSverige(nu);
  let raderade = 0;
  let behandlade = 0;
  let fel = 0;

  for (const a of await t.lagring.utgangna(nu.toISOString())) {
    try {
      const filer = (await t.lagring.bilagor(a.id)).map((b) => b.sokvag);
      await t.filer.radera(filer);
      await t.lagring.radera(a.id);
      raderade++;
    } catch (e) {
      fel++;
      console.error(`Kunde inte radera ärende ${a.id}:`, e instanceof Error ? e.message : "okänt fel");
    }
  }
  for (const a of await t.lagring.aktiva()) {
    try {
      if (t.betalning && a.status === "vantar_betalning" && !a.betald) {
        const egen = (await t.lagring.betalningar(a.id)).find((r) => r.typ === "betalning" && r.orsak === null);
        if (egen?.stripeId && egen.stripeBetalning) {
          // Samma räddning som när Stripe skickar händelsen igen: betald sparas och anmälan skickas.
          await taEmotBetalning(t, a, { sessionId: egen.stripeId, betalningsId: egen.stripeBetalning, belopp: egen.belopp }, brand.url);
          behandlade++;
          continue;
        }
      }
      await hantera(t, a, { typ: "dagligKontroll", idag, nu: nu.toISOString() }, brand.url);
      behandlade++;
    } catch (e) {
      fel++;
      console.error(`Daglig kontroll misslyckades (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
    }
  }
  let aterbetalningar = 0;
  if (t.betalning) {
    // Misslyckade, plus väntande som fastnat i mer än en timme. Stripe kontrolleras först (kontrolleraForst).
    // Det här är enda vägen för återbetalningar som fastnat – därför felhantering per rad, så att ett fel inte
    // stoppar resten.
    const fastnadeFore = new Date(nu.getTime() - 60 * 60 * 1000).toISOString();
    for (const rad of await t.lagring.misslyckadeAterbetalningar(fastnadeFore)) {
      try {
        const a = rad.arendeId ? await t.lagring.hamtaViaId(rad.arendeId) : null;
        if (!a) {
          console.error(`Återbetalning ${rad.id} saknar ärende – kontrollera i Stripe.`);
          fel++;
          continue;
        }
        if ((await skickaAterbetalning(t, a, rad, brand.url, true)).status === "klar") aterbetalningar++;
        else fel++;
      } catch (e) {
        fel++;
        console.error(`Nytt försök med återbetalning ${rad.id} misslyckades:`, e instanceof Error ? e.message : "okänt fel");
      }
    }
  }
  return Response.json({ raderade, behandlade, aterbetalningar, fel });
}
