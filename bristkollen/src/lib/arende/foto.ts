/**
 * Foton som kunden bifogar. Webbläsaren skalar ner och gör om varje foto till JPEG (skalaFoto.ts).
 * Servern tar sedan bort all dold information ur filen (EXIF med GPS, XMP, IPTC, kommentarer)
 * utan att röra själva bilden. Ren JavaScript, så att det fungerar på Cloudflare.
 */
import { createHash } from "node:crypto";
import { FOTO_MAX_ANTAL, FOTO_MAX_TOTAL, FOTO_TYPER } from "./validering";

export function valideraFoton(filer: { type: string; size: number }[]): string | null {
  if (filer.length > FOTO_MAX_ANTAL) return `Du kan bifoga högst ${FOTO_MAX_ANTAL} foton.`;
  if (filer.some((f) => !FOTO_TYPER.includes(f.type))) return "Foton måste vara JPEG, PNG eller WebP.";
  if (filer.reduce((summa, f) => summa + f.size, 0) > FOTO_MAX_TOTAL) {
    return "Fotona är för stora tillsammans. Ta bort något foto och försök igen.";
  }
  return null;
}

export async function behandlaFoto(data: Buffer): Promise<{ data: Buffer; sha256: string }> {
  const ut = utanMetadata(data);
  return { data: ut, sha256: createHash("sha256").update(ut).digest("hex") };
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;

/** APP-segment som behövs för att visa bilden rätt: JFIF, färgprofil och Adobes färgrymd. */
const TILLATNA_APP: Record<number, string> = { 0xe0: "JFIF\0", 0xe2: "ICC_PROFILE\0", 0xee: "Adobe" };

function behall(markor: number, innehall: Buffer): boolean {
  if (markor >= 0xe0 && markor <= 0xef) {
    const id = TILLATNA_APP[markor];
    return id !== undefined && innehall.subarray(0, id.length).toString("latin1") === id;
  }
  return markor !== 0xfe; // 0xFE = kommentar. Övriga segment (tabeller, bildhuvud) behövs.
}

/** Går igenom JPEG-filens segment och behåller bara det som behövs för att visa bilden. */
function utanMetadata(data: Buffer): Buffer {
  if (data.length < 4 || data[0] !== 0xff || data[1] !== SOI) throw new Error("Inte en JPEG-bild");
  const delar: Buffer[] = [data.subarray(0, 2)];
  let i = 2;
  let harBild = false;

  while (i < data.length) {
    if (data[i] !== 0xff) throw new Error("Trasig JPEG-bild");
    while (data[i] === 0xff) i++; // utfyllnad
    const markor = data[i];
    if (markor === EOI) {
      if (!harBild) throw new Error("JPEG-bilden saknar bilddata");
      delar.push(Buffer.from([0xff, EOI]));
      return Buffer.concat(delar);
    }
    if (i + 2 >= data.length) break;
    const langd = data.readUInt16BE(i + 1);
    const slut = i + 1 + langd;
    if (langd < 2 || slut > data.length) break;
    const innehall = data.subarray(i + 3, slut);
    if (behall(markor, innehall)) delar.push(Buffer.from([0xff, markor]), data.subarray(i + 1, slut));
    i = slut;

    if (markor === SOS) {
      // Bilddata följer fram till nästa markör (FF00 och FF D0–D7 hör till bilddatan).
      let j = i;
      while (j + 1 < data.length && !(data[j] === 0xff && data[j + 1] !== 0 && (data[j + 1] < 0xd0 || data[j + 1] > 0xd7))) j++;
      if (j + 1 >= data.length) break;
      delar.push(data.subarray(i, j));
      harBild = true;
      i = j;
    }
  }
  throw new Error("JPEG-bilden är ofullständig");
}
