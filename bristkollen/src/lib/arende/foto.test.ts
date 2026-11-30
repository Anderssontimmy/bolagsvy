import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { behandlaFoto, valideraFoton } from "./foto";

const bild = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#7a8b99" } });

/** Ett JPEG-segment: FF, markör, längd (2 byte, inklusive längden själv) och innehåll. */
function segment(markor: number, innehall: string): Buffer {
  const data = Buffer.from(innehall, "latin1");
  const huvud = Buffer.from([0xff, markor, 0, 0]);
  huvud.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([huvud, data]);
}

/** Lägger in extra segment direkt efter SOI (de två första byten). */
function medSegment(jpeg: Buffer, ...extra: Buffer[]): Buffer {
  return Buffer.concat([jpeg.subarray(0, 2), ...extra, jpeg.subarray(2)]);
}

describe("validera foton", () => {
  it("godtar upp till 5 bilder i rätt format", () => {
    expect(valideraFoton(Array(5).fill({ type: "image/jpeg", size: 100_000 }))).toBeNull();
  });
  it("stoppar för många, fel format och för stora", () => {
    expect(valideraFoton(Array(6).fill({ type: "image/jpeg", size: 1 }))).toMatch(/högst 5/);
    expect(valideraFoton([{ type: "application/pdf", size: 1 }])).toMatch(/JPEG, PNG eller WebP/);
    expect(valideraFoton([{ type: "image/png", size: 5 * 1024 * 1024 }])).toMatch(/för stora/);
  });
});

describe("behandla foto", () => {
  it("tar bort EXIF med GPS, XMP, IPTC och kommentarer", async () => {
    const exif = await bild(40, 30)
      .withExif({ IFD0: { Copyright: "Hemligt", Make: "Telefon" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "59/1 20/1 0/1" } })
      .jpeg()
      .toBuffer();
    const med = medSegment(
      exif,
      segment(0xe1, "http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>Hemligt</x:xmpmeta>"),
      segment(0xed, "Photoshop 3.0\0Hemligt"),
      segment(0xfe, "Hemlig kommentar"),
    );
    const fore = await sharp(med).metadata();
    expect(fore.exif).toBeDefined();
    expect(fore.xmp).toBeDefined();

    const ut = await behandlaFoto(med);
    const meta = await sharp(ut.data).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
    expect(meta.comments).toBeUndefined();
    expect(ut.data.includes(Buffer.from("Hemlig"))).toBe(false);
    expect(ut.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lämnar själva bilden orörd", async () => {
    // Brus, så att en omkodning skulle synas i pixlarna.
    const brus = Buffer.from(Array.from({ length: 64 * 48 * 3 }, (_, i) => (i * 7919) % 251));
    const original = await sharp(brus, { raw: { width: 64, height: 48, channels: 3 } }).jpeg({ quality: 82 }).toBuffer();
    const ut = await behandlaFoto(medSegment(original, segment(0xfe, "kommentar")));
    const [fore, efter] = await Promise.all([sharp(original).raw().toBuffer(), sharp(ut.data).raw().toBuffer()]);
    expect(efter.equals(fore)).toBe(true);
    expect((await sharp(ut.data).metadata()).width).toBe(64);
  });

  it("klarar progressiva JPEG med flera skanningar", async () => {
    const progressiv = await bild(64, 48).jpeg({ progressive: true }).toBuffer();
    const ut = await behandlaFoto(medSegment(progressiv, segment(0xfe, "kommentar")));
    expect((await sharp(ut.data).metadata()).isProgressive).toBe(true);
    expect(ut.data.includes(Buffer.from("kommentar"))).toBe(false);
  });

  it("kastar fel för sådant som inte är en hel JPEG", async () => {
    const png = await bild(10, 10).png().toBuffer();
    const jpeg = await bild(10, 10).jpeg().toBuffer();
    await expect(behandlaFoto(Buffer.from("inte en bild"))).rejects.toThrow();
    await expect(behandlaFoto(png)).rejects.toThrow();
    await expect(behandlaFoto(jpeg.subarray(0, jpeg.length - 20))).rejects.toThrow();
    await expect(behandlaFoto(jpeg.subarray(0, 40))).rejects.toThrow();
  });
});
