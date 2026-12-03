/**
 * Resend skickar hit varje mejl till svardomänen (händelsen email.received, bara metadata).
 * Vi kontrollerar signaturen och hittar ärendet via adressen arende-<kortId>@… och låter motorn ta hand om det.
 * Mejl till andra adresser på domänen (t.ex. hej@) skickas vidare till ägaren (KONTAKT_TILL / GRANSKARE_EPOST).
 * Det gör också kundens eget svar på ett ärendemejl (till exempel om ångerrätt), med svar direkt till kunden.
 */
import { brand } from "@/config/brand";
import { arFranHyresvard, arFranKund, hittaKortId, textFranMejl, verifieraSignatur } from "@/lib/arende/inkommande";
import { taEmotSvar } from "@/lib/arende/motor";
import { hamtaTjanster } from "@/lib/arende/tjanst";
import type { Epost, Mottagning } from "@/lib/epost";

const MAX_BILAGA = 10 * 1024 * 1024;
const ok = () => new Response(null, { status: 200 });

export async function POST(request: Request) {
  const t = hamtaTjanster();
  if (t.lage !== "skarp" || !t.mottagning || !t.webhookHemlighet) return new Response(null, { status: 404 });
  const body = await request.text();
  const giltig = verifieraSignatur({
    body,
    id: request.headers.get("svix-id"),
    tidsstampel: request.headers.get("svix-timestamp"),
    signatur: request.headers.get("svix-signature"),
    hemlighet: t.webhookHemlighet,
    nuSekunder: Math.floor(Date.now() / 1000),
  });
  if (!giltig) return new Response(null, { status: 401 });

  let handelse: { type?: string; data?: { email_id?: string; to?: string[]; cc?: string[]; received_for?: string[] } };
  try {
    handelse = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (handelse.type !== "email.received" || !handelse.data?.email_id) return ok();
  const d = handelse.data;
  const emailId = d.email_id as string;
  const kortId = hittaKortId([...(d.to ?? []), ...(d.cc ?? []), ...(d.received_for ?? [])], t.svarDoman);

  if (!kortId) {
    if (!t.kontaktTill || !t.epost) return ok();
    // Webhooken gäller hela Resend-kontot: skicka bara vidare mejl till våra egna adresser.
    const vara = [t.svarDoman.toLowerCase(), brand.domän];
    const tillOss = [...(d.to ?? []), ...(d.cc ?? [])].some((adress) => vara.some((doman) => adress.toLowerCase().endsWith(`@${doman}`)));
    if (!tillOss) return ok();
    try {
      await vidarebefordra(t.mottagning, t.epost, t.fran, t.kontaktTill, t.svarDoman, emailId);
      return ok();
    } catch (e) {
      console.error("Mejl till kontaktadressen kunde inte skickas vidare:", e instanceof Error ? e.message : "okänt fel");
      return new Response(null, { status: 500 });
    }
  }

  const a = await t.lagring.hamtaViaKortId(kortId);
  if (!a) return ok();

  try {
    const mejl = await t.mottagning.hamtaMejl(emailId);
    // Kunden först: kundens eget svar är aldrig hyresvärdens, även om adresserna skulle ligga på samma domän.
    const franKund = arFranKund(mejl.fran, a.kundEpost, mejl.autentisering);
    const franHyresvard = !franKund && arFranHyresvard(mejl.fran, a.hyresvardEpost, mejl.autentisering);
    const bilagor = franHyresvard ? await hamtaBilagor(t.mottagning, mejl.id) : [];
    await taEmotSvar(
      t,
      a,
      { leverantorId: mejl.id, fran: mejl.fran, amne: mejl.amne.slice(0, 300), text: textFranMejl(mejl), bilagor, franHyresvard, franKund },
      brand.url,
    );
    return ok();
  } catch (e) {
    // 500 gör att Resend försöker igen. Dubbletter stoppas av leverantörens id.
    console.error(`Inkommande mejl kunde inte hanteras (ärende ${a.id}):`, e instanceof Error ? e.message : "okänt fel");
    return new Response(null, { status: 500 });
  }
}

async function hamtaBilagor(m: Mottagning, emailId: string) {
  const lista = (await m.hamtaBilagor(emailId)).filter((b) => b.storlek <= MAX_BILAGA && b.nedladdning).slice(0, 5);
  return Promise.all(lista.map(async (b) => ({ filnamn: b.filnamn, typ: b.typ, data: await m.laddaNer(b.nedladdning) })));
}

/** Skickar ett mejl till t.ex. hej@ vidare till ägaren. Svar går direkt till den som skrev. */
async function vidarebefordra(m: Mottagning, epost: Epost, fran: string, till: string, svarDoman: string, emailId: string) {
  const mejl = await m.hamtaMejl(emailId);
  const avsandare = mejl.fran.toLowerCase();
  // Aldrig vidare mejl från vår egen domän – skydd mot slingor med autosvar och studsar.
  if (avsandare.endsWith(`@${svarDoman.toLowerCase()}`) || avsandare.endsWith(`@${brand.domän}`)) return;
  const enRad = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  const mottagare = mejl.till.join(", ");
  await epost.skicka({
    fran,
    till: [till],
    svarTill: [mejl.fran],
    amne: enRad(`Till ${mottagare}: ${mejl.amne}`).slice(0, 250),
    text: `Vidarebefordrat av ${brand.namn}. Svarar du på det här mejlet går svaret till avsändaren.

Från: ${mejl.fran}
Till: ${mottagare}
Ämne: ${enRad(mejl.amne)}

${textFranMejl(mejl)}`,
    idempotensnyckel: `vidare-${mejl.id}`,
  });
}
