/**
 * Återbetalningar: beloppet räknas alltid här på servern, raden sparas först och skickas sedan till Stripe.
 * Misslyckas Stripe blir raden "misslyckad", ägaren får ett mejl och den dagliga körningen försöker igen
 * med samma idempotensnyckel. Se docs/superpowers/specs/2026-11-30-betalning-design.md
 */
import { randomUUID } from "node:crypto";
import type { Betalningsrad } from "@/lib/arende/lagring";
import type { Arende, Orsak } from "@/lib/arende/status";
import { granskaToken, sidaToken, type AktivaTjanster } from "@/lib/arende/tjanst";
import { mejlAterbetalning, mejlAterbetalningMisslyckades } from "./mejl";

/** Kvar att betala tillbaka av ärendets egen betalning. Dubbelbetalningar räknas för sig. */
export function kvarAttAterbetala(rader: Betalningsrad[]): number {
  const betalt = rader
    .filter((r) => r.typ === "betalning" && r.orsak === null && r.status === "klar")
    .reduce((summa, r) => summa + r.belopp, 0);
  const tillbaka = rader.filter((r) => r.typ === "aterbetalning" && r.orsak !== "dubbel").reduce((summa, r) => summa + r.belopp, 0);
  return Math.max(0, betalt - tillbaka);
}

export type Begaran =
  | { orsak: Exclude<Orsak, "dubbel">; belopp: number | "resten" }
  | { orsak: "dubbel"; belopp: number; betalningsId: string };

export async function aterbetala(t: AktivaTjanster, a: Arende, begaran: Begaran, bas: string): Promise<Betalningsrad | null> {
  if (!t.betalning) {
    // Betalning avstängd efter att kunden betalat: kasta, så att inget besked sparas utan att pengarna går tillbaka.
    if (a.betald) throw new Error("Betalning är avstängd men ärendet är betalt – återbetalningen kan inte göras");
    return null;
  }
  let belopp: number;
  let betalningsId: string | null;
  if (begaran.orsak === "dubbel") {
    belopp = begaran.belopp;
    betalningsId = begaran.betalningsId;
  } else {
    const rader = await t.lagring.betalningar(a.id);
    const kvar = kvarAttAterbetala(rader);
    belopp = begaran.belopp === "resten" ? kvar : Math.min(begaran.belopp, kvar);
    betalningsId = rader.find((r) => r.typ === "betalning" && r.orsak === null && r.status === "klar")?.stripeBetalning ?? null;
  }
  if (belopp <= 0 || !betalningsId) return null;
  const nu = new Date().toISOString();
  const rad: Betalningsrad = {
    id: randomUUID(),
    arendeId: a.id,
    kortId: a.kortId,
    typ: "aterbetalning",
    belopp,
    orsak: begaran.orsak,
    stripeId: null,
    stripeBetalning: betalningsId,
    status: "vantar",
    skapad: nu,
    uppdaterad: nu,
  };
  if ((await t.lagring.laggTillBetalning(rad)) === "dubblett") {
    // Samma sorts återbetalning finns redan (dubbelklick, eller ett tidigare försök där ärendet inte hann sparas).
    // Är den misslyckad skickar vi den befintliga raden – efter att ha kontrollerat att Stripe inte redan har den.
    // En rad som väntar kan vara på väg i ett annat anrop just nu: den lämnas till nattjobbet, som tar väntande
    // rader först när de legat still en stund. En klar rad är klar.
    const befintlig = (await t.lagring.betalningar(a.id)).find(
      (r) =>
        r.typ === "aterbetalning" &&
        r.orsak === begaran.orsak &&
        (begaran.orsak !== "dubbel" || r.stripeBetalning === betalningsId),
    );
    return befintlig?.status === "misslyckad" ? skickaAterbetalning(t, a, befintlig, bas, true) : null;
  }
  return skickaAterbetalning(t, a, rad, bas);
}

/**
 * Skickar en sparad återbetalning till Stripe. Används också när den dagliga körningen försöker igen.
 * kontrolleraForst: titta först om Stripe redan har en återbetalning med radens nyckel (Stripe minns
 * idempotensnycklar bara i ungefär 24 timmar, och ett tidigare svar kan ha gått förlorat).
 */
export async function skickaAterbetalning(
  t: AktivaTjanster,
  a: Arende,
  rad: Betalningsrad,
  bas: string,
  kontrolleraForst = false,
): Promise<Betalningsrad> {
  if (!t.betalning || !rad.stripeBetalning) return rad;
  const nyckel = `aterbetalning-${rad.id}`;
  // Bara Stripe-anropen ligger i try. Ett databasfel efter en lyckad återbetalning får inte markera raden som
  // misslyckad (och mejla ägaren): raden förblir "vantar" och nattjobbets sökning hos Stripe avgör den.
  let svar: { id: string };
  try {
    const tidigare = kontrolleraForst ? await t.betalning.stripe.hittaAterbetalning(rad.stripeBetalning, nyckel) : null;
    // Vid nya försök: egen idempotensnyckel (radens senaste uppdatering), så att Stripe inte spelar upp ett gammalt
    // svar – till exempel "pending" för en återbetalning som sedan misslyckades. Dubbletter stoppas av sökningen ovan.
    svar =
      tidigare ??
      (await t.betalning.stripe.aterbetala({
        betalning: rad.stripeBetalning,
        belopp: rad.belopp,
        nyckel,
        forsok: kontrolleraForst ? rad.uppdaterad : undefined,
      }));
  } catch (e) {
    const meddelande = e instanceof Error ? e.message : "okänt fel";
    console.error(`Återbetalning misslyckades (ärende ${a.id}):`, meddelande);
    // Stripe avvisar den för gott (till exempel redan återbetald): då stoppas raden, så att nattjobbet inte försöker
    // varje natt och ägaren inte mejlas varje gång.
    const slutgiltigt = ["charge_already_refunded", "amount_too_large", "charge_disputed", "resource_missing"].some((kod) =>
      meddelande.includes(`(${kod})`),
    );
    const uppdaterad = new Date().toISOString();
    // Utan granskare finns ingen att mejla (bara testläge: i drift kräver betalning en granskare), då räknas ägaren som underrättad.
    const mejlaAgare = async () => {
      if (!t.granskareEpost) return true;
      const lank = `${bas}/granska#${granskaToken(a.kortId, t.lankHemlighet)}`;
      // Ett slutgiltigt fel mejlas bara en gång, så nyckeln saknar datum. Ett fel som kan lösa sig mejlas högst en gång per dag.
      const nyckel = slutgiltigt ? `aterbetalning-stoppad-${rad.id}` : `aterbetalning-fel-${rad.id}-${uppdaterad.slice(0, 10)}`;
      return mejla(t, t.granskareEpost, mejlAterbetalningMisslyckades(a, rad.belopp, lank, slutgiltigt), nyckel);
    };
    if (!slutgiltigt) {
      await t.lagring.uppdateraBetalning(rad.id, { status: "misslyckad", uppdaterad });
      await mejlaAgare();
      return { ...rad, status: "misslyckad", uppdaterad };
    }
    // Raden stoppas först när ägaren har fått veta det – annars hör ingen av sig om pengarna. Går mejlet inte iväg
    // blir raden "misslyckad": nattjobbet försöker igen i morgon, får samma avvisning och mejlar igen.
    const status = (await mejlaAgare()) ? "stoppad" : "misslyckad";
    await t.lagring.uppdateraBetalning(rad.id, { status, uppdaterad });
    return { ...rad, status, uppdaterad };
  }
  const uppdaterad = new Date().toISOString();
  await t.lagring.uppdateraBetalning(rad.id, { status: "klar", stripeId: svar.id, uppdaterad });
  const lank = `${bas}/arende#${sidaToken(a.kortId, t.lankHemlighet)}`;
  await mejla(t, a.kundEpost, mejlAterbetalning(a, rad.belopp, rad.orsak ?? "manuell", lank), `kund-aterbetalning-${rad.id}`);
  return { ...rad, status: "klar", stripeId: svar.id, uppdaterad };
}

/** True om mejlet gick iväg (eller om inga mejl skickas, i testläge), false om det misslyckades. */
async function mejla(t: AktivaTjanster, till: string, m: { amne: string; text: string }, nyckel: string): Promise<boolean> {
  if (!t.epost) return true; // testläge: inga mejl
  try {
    await t.epost.skicka({ fran: t.fran, till: [till], amne: m.amne, text: m.text, idempotensnyckel: nyckel });
    return true;
  } catch (e) {
    console.error("Mejl om återbetalning misslyckades:", e instanceof Error ? e.message : "okänt fel");
    return false;
  }
}
