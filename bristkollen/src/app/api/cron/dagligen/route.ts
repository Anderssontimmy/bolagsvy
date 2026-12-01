/**
 * Körs en gång per dag (Cloudflare Cron Trigger i worker.ts). CRON_SECRET skickas som Bearer-token.
 * Försöker igen med misslyckade återbetalningar (först, eftersom det gäller kundens pengar), raderar obekräftade
 * ärenden vars länk har gått ut och kör den dagliga kontrollen (påminnelser, frågor, betalningstid, krav och garanti).
 * Varje steg har egen felhantering: ett fel i ett steg (till exempel att en lista inte går att hämta) stoppar inte de andra.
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
  let aterbetalningar = 0;
  let fel = 0;
  /** Hämtar en lista. Går det inte räknas det som ett fel och steget hoppas över, men körningen fortsätter. */
  const lista = async <T>(namn: string, hamta: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await hamta();
    } catch (e) {
      fel++;
      console.error(`Kunde inte hämta ${namn}:`, e instanceof Error ? e.message : "okänt fel");
      return [];
    }
  };

  if (t.betalning) {
    // Misslyckade, plus väntande som fastnat i mer än en timme. Stripe kontrolleras först (kontrolleraForst).
    // Det här är enda vägen för återbetalningar som fastnat – därför felhantering per rad, så att ett fel inte
    // stoppar resten.
    const fastnadeFore = new Date(nu.getTime() - 60 * 60 * 1000).toISOString();
    for (const rad of await lista("återbetalningar att försöka igen", () => t.lagring.misslyckadeAterbetalningar(fastnadeFore))) {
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

  for (const a of await lista("utgångna ärenden", () => t.lagring.utgangna(nu.toISOString()))) {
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

  for (const a of await lista("aktiva ärenden", () => t.lagring.aktiva())) {
    try {
      if (t.betalning && a.status === "vantar_betalning" && !a.betald) {
        const egen = (await t.lagring.betalningar(a.id)).find((r) => r.typ === "betalning" && r.orsak === null);
        if (egen?.stripeId && egen.stripeBetalning) {
          // Skyddsnät för en betalning som registrerats men där ärendet aldrig hann markeras som betalt (till exempel om
          // Stripe gav upp sina nya försök). Listan hämtades för en stund sedan och webhooken kan ha hunnit före oss:
          // läs om ärendet, och lämna det orört om det är borta eller redan betalt. Annars samma räddning som när Stripe
          // skickar händelsen igen: betald sparas och anmälan skickas.
          const farsk = await t.lagring.hamtaViaId(a.id);
          if (farsk && !farsk.betald) {
            await taEmotBetalning(t, farsk, { sessionId: egen.stripeId, betalningsId: egen.stripeBetalning, belopp: egen.belopp }, brand.url);
            behandlade++;
          }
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
  return Response.json({ raderade, behandlade, aterbetalningar, fel });
}
