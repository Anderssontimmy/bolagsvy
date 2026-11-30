/**
 * En betalning har kommit in (Stripes webhook, eller simulering i testläget).
 * Betalningen registreras alltid först. Sedan skickas anmälan. Misslyckas det kastas felet, så att
 * webhooken svarar 500 och Stripe försöker igen. Den dagliga körningen försöker också.
 */
import { randomUUID } from "node:crypto";
import type { Betalningsrad } from "@/lib/arende/lagring";
import { hantera } from "@/lib/arende/motor";
import type { Arende } from "@/lib/arende/status";
import { idagSverige, type AktivaTjanster } from "@/lib/arende/tjanst";
import { aterbetala } from "./aterbetalning";

export type InBetalning = { sessionId: string; betalningsId: string; belopp: number };

export async function taEmotBetalning(t: AktivaTjanster, a: Arende, b: InBetalning, bas: string): Promise<"ny" | "redan" | "dubbel"> {
  const rader = await t.lagring.betalningar(a.id);
  const tidigare = rader.find((r) => r.typ === "betalning" && r.stripeId === b.sessionId);
  if (tidigare) {
    // Stripe skickade samma händelse igen. Gick anmälan inte iväg förra gången försöker vi nu.
    if (tidigare.orsak === null && a.betald && (a.status === "vantar_betalning" || a.status === "obetald")) {
      await hantera(t, a, { typ: "betald", nu: new Date().toISOString(), idag: idagSverige() }, bas);
    }
    return "redan";
  }

  const nu = new Date().toISOString();
  const kanTaEmot = !a.betald && (a.status === "vantar_betalning" || a.status === "obetald");
  const rad: Betalningsrad = {
    id: randomUUID(),
    arendeId: a.id,
    kortId: a.kortId,
    typ: "betalning",
    belopp: b.belopp,
    orsak: kanTaEmot ? null : "dubbel",
    stripeId: b.sessionId,
    stripeBetalning: b.betalningsId,
    status: "klar",
    skapad: nu,
    uppdaterad: nu,
  };
  if ((await t.lagring.laggTillBetalning(rad)) === "dubblett") return "redan";

  if (!kanTaEmot) {
    await aterbetala(t, a, { orsak: "dubbel", belopp: b.belopp, betalningsId: b.betalningsId }, bas);
    return "dubbel";
  }
  await t.lagring.uppdatera(a.id, { betald: nu });
  await hantera(t, { ...a, betald: nu }, { typ: "betald", nu, idag: idagSverige() }, bas);
  return "ny";
}
