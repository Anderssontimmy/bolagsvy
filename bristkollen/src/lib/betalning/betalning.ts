/**
 * En betalning har kommit in (Stripes webhook, eller simulering i testläget).
 * Betalningen registreras alltid först. Sedan skickas anmälan. Misslyckas något kastas felet, så att
 * webhooken svarar 500 och Stripe försöker igen – och varje steg går att göra om från där det stannade
 * (se "tidigare" nedan). Den dagliga körningen försöker också.
 *
 * Databasen släpper bara igenom en egen betalning per ärende (orsak null) och en återbetalning per dubbelbetalning.
 * Det är det som gör att samtidiga webhooks och nya försök aldrig ger två anmälningar eller två återbetalningar.
 */
import { randomUUID } from "node:crypto";
import type { Betalningsrad } from "@/lib/arende/lagring";
import { hantera } from "@/lib/arende/motor";
import type { Arende } from "@/lib/arende/status";
import { idagSverige, type AktivaTjanster } from "@/lib/arende/tjanst";
import { aterbetala } from "./aterbetalning";

export type InBetalning = { sessionId: string; betalningsId: string; belopp: number };

const nyRad = (a: Arende, b: InBetalning, orsak: "dubbel" | null, nu: string): Betalningsrad => ({
  id: randomUUID(),
  arendeId: a.id,
  kortId: a.kortId,
  typ: "betalning",
  belopp: b.belopp,
  orsak,
  stripeId: b.sessionId,
  stripeBetalning: b.betalningsId,
  status: "klar",
  skapad: nu,
  uppdaterad: nu,
});

const arSessionensBetalning = (sessionId: string) => (r: Betalningsrad) => r.typ === "betalning" && r.stripeId === sessionId;

/**
 * Gör klart det som saknas för en betalning som redan finns i databasen. Ett tidigare försök (eller ett annat anrop
 * som just nu får fel) kan ha stannat halvvägs, och Stripe skickar kanske inte om händelsen.
 */
async function slutfor(t: AktivaTjanster, a: Arende, rad: Betalningsrad, rader: Betalningsrad[], bas: string): Promise<void> {
  if (rad.orsak === null && (a.status === "vantar_betalning" || a.status === "obetald")) {
    // Betalningen finns men betald kunde inte sparas: sätt den nu, från betalningens egen tid.
    const betald = a.betald ?? rad.skapad;
    if (!a.betald) await t.lagring.uppdatera(a.id, { betald });
    await hantera(t, { ...a, betald }, { typ: "betald", nu: new Date().toISOString(), idag: idagSverige() }, bas);
  }
  const harAterbetalning = rader.some(
    (r) => r.typ === "aterbetalning" && r.orsak === "dubbel" && r.stripeBetalning === rad.stripeBetalning,
  );
  if (rad.orsak === "dubbel" && !harAterbetalning && rad.stripeBetalning) {
    // Dubbelbetalningen sparades men återbetalningen kom aldrig så långt som till databasen.
    await aterbetala(t, a, { orsak: "dubbel", belopp: rad.belopp, betalningsId: rad.stripeBetalning }, bas);
  }
}

/**
 * Databasen sa att sessionens betalning redan finns, eftersom ett annat anrop sparade den just nu. Det anropet kan
 * fortfarande få fel, och Stripe räknar inte om händelsen när något av anropen svarat 200. Därför läses ärendet och
 * raderna om (anropets egen kopia är äldre än det andra anropets rad) och det som saknas görs klart.
 * Är det andra anropet i full gång gör det mesta redan: anmälan har samma idempotensnyckel hos Resend, och en
 * återbetalning som redan väntar eller är klar skickas inte igen.
 */
async function raddaDubblett(t: AktivaTjanster, a: Arende, sessionId: string, bas: string): Promise<boolean> {
  const rader = await t.lagring.betalningar(a.id);
  const rad = rader.find(arSessionensBetalning(sessionId));
  if (!rad) return false;
  await slutfor(t, (await t.lagring.hamtaViaId(a.id)) ?? a, rad, rader, bas);
  return true;
}

export async function taEmotBetalning(t: AktivaTjanster, a: Arende, b: InBetalning, bas: string): Promise<"ny" | "redan" | "dubbel"> {
  const rader = await t.lagring.betalningar(a.id);
  const tidigare = rader.find(arSessionensBetalning(b.sessionId));
  if (tidigare) {
    // Stripe skickade samma händelse igen, eller ett tidigare försök stannade halvvägs.
    await slutfor(t, a, tidigare, rader, bas);
    return "redan";
  }

  const nu = new Date().toISOString();
  if (!a.betald && (a.status === "vantar_betalning" || a.status === "obetald")) {
    if ((await t.lagring.laggTillBetalning(nyRad(a, b, null, nu))) === "ny") {
      await t.lagring.uppdatera(a.id, { betald: nu });
      await hantera(t, { ...a, betald: nu }, { typ: "betald", nu, idag: idagSverige() }, bas);
      return "ny";
    }
    // Databasen sa nej. Antingen är det samma webhook som redan registreras i ett annat anrop, eller så har en annan
    // session redan tagit platsen som ärendets betalning (och den här är en dubbelbetalning).
    if (await raddaDubblett(t, a, b.sessionId, bas)) return "redan";
  }

  // Dubbelbetalning: spara den (med ny rad) och betala tillbaka just den betalningen.
  if ((await t.lagring.laggTillBetalning(nyRad(a, b, "dubbel", nu))) === "dubblett") {
    await raddaDubblett(t, a, b.sessionId, bas);
    return "redan";
  }
  await aterbetala(t, a, { orsak: "dubbel", belopp: b.belopp, betalningsId: b.betalningsId }, bas);
  return "dubbel";
}

/** Länken gäller till och med sista betalningsdag, och bara om ärendet inte redan är betalt. */
export const kanBetala = (a: Arende, idag: string) =>
  a.status === "vantar_betalning" && !a.betald && a.pris !== null && a.betalaSenast !== null && idag <= a.betalaSenast;
