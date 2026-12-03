import { expect, test } from "@playwright/test";

test.use({ baseURL: "http://localhost:3102" });

test("betalning i testläge: pris, betalning, ja med lägre belopp och återbetalning", async ({ page }) => {
  await page.goto("/anmal");
  await expect(page.getByText("Det kostar inget att skicka in.")).toBeVisible();
  await page.getByLabel("Ditt namn").fill("Anna Andersson");
  await page.getByLabel("Din e-postadress").fill("anna@exempel.se");
  await page.getByLabel("Gatuadress").fill("Storgatan 12");
  await page.getByLabel("Postnummer").fill("12345");
  await page.getByLabel("Ort").fill("Exempelstad");
  await page.getByLabel("Lägenhetsnummer").fill("1102");
  await page.getByLabel("Månadshyra (kr)").fill("8000");
  await page.getByLabel("Hyresvärdens namn").fill("Exempelbostäder AB");
  await page.getByLabel("Hyresvärdens e-postadress för felanmälan").fill("felanmalan@exempelbostader.se");
  await page.getByLabel("Vilken typ av brist?").selectOption("kyla");
  await page.getByLabel(/Uppmätt temperatur/).fill("16,5");
  await page.getByLabel("Sedan när finns bristen?").fill("2026-11-01");
  await page.getByLabel("Beskriv bristen").fill("Elementen i vardagsrummet är kalla sedan början av november.");

  await page.getByRole("button", { name: "Granska anmälan" }).click();
  await expect(page.getByLabel("Beskrivning i anmälan")).toBeEnabled();
  const uppdrag = page.getByLabel(/skicka ett krav på hyresnedsättning i mitt namn/);
  await expect(uppdrag).not.toBeChecked();
  await uppdrag.check();
  await page.getByRole("button", { name: "Skicka bekräftelselänk till min e-post" }).click();
  // Steget "Kolla din e-post" nämner hyresvärden vid namn (före klicket står "hyresvärden" i en annan text).
  await expect(page.getByText(/Ingenting går till Exempelbostäder AB förrän du har betalat/)).toBeVisible();
  await page.getByRole("link", { name: "Öppna bekräftelselänken" }).click();
  // Med betalning heter knappen "Bekräfta anmälan" – inget skickas till hyresvärden förrän kunden har betalat.
  await page.getByRole("button", { name: "Bekräfta anmälan" }).click();
  await expect(page.getByRole("heading", { name: "Tack! Vi går igenom din anmälan" })).toBeVisible();
  const sidaLank = (await page.getByRole("link", { name: "Följ ditt ärende" }).getAttribute("href")) as string;

  // Ägaren sätter priset (förslag: 8 000 × 25 % × 0,5 = 1 000 kr).
  await page.getByRole("link", { name: "Öppna granskningssidan" }).click();
  const granskaUrl = page.url();
  await expect(page.getByLabel(/Pris i kronor/)).toHaveValue("1000");
  await expect(page.getByRole("button", { name: "Skicka till hyresvärden" })).toHaveCount(0);
  await page.getByRole("button", { name: "Skicka betalningslänk" }).click();
  await expect(page.getByRole("heading", { name: /Väntar på betalning/ })).toBeVisible();

  // Kunden betalar.
  await page.getByRole("link", { name: "Öppna betalningssidan" }).click();
  await expect(page.getByRole("heading", { name: /^Pris: 1\s000 kr$/ })).toBeVisible();
  const ruta = page.getByLabel(/Skicka anmälan direkt/);
  await expect(ruta).not.toBeChecked();
  await page.getByRole("button", { name: "Simulera betalning" }).click();
  // Inte getByRole("alert"): Next.js har en egen dold alert (route announcer) på sidan.
  await expect(page.getByText("Kryssa i rutan om att vi får skicka anmälan direkt.")).toBeVisible();
  await ruta.check();
  await page.getByRole("button", { name: "Simulera betalning" }).click();
  await expect(page.getByRole("heading", { name: "Tack! Betalningen är klar." })).toBeVisible();
  let bredd = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(bredd).toBeLessThanOrEqual(0);

  // Ärendesidan: anmälan skickad. Samma dag finns inget krav att begära än (kravet testas i API-testerna med falsk klocka).
  await page.goto(sidaLank);
  await expect(page.getByRole("heading", { name: "Skickad – väntar på svar" })).toBeVisible();
  await expect(page.getByText("Anmälan skickad")).toBeVisible();
  await expect(page.getByText(/Vi tar fram ett krav i ditt namn när bristen är åtgärdad, eller senast 45 dagar efter anmälan/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Kräv nedsättning för tiden hittills" })).toHaveCount(0);

  // Ägaren: hyresvärden har redan sagt ja till 100 kr (beskedet kan markeras när som helst efter betalningen).
  await page.goto(granskaUrl);
  await page.getByLabel(/Beviljad nedsättning totalt/).fill("100");
  await page.getByRole("button", { name: "Hyresvärden sa ja" }).click();
  // Bekräftelsesteget visar vad som händer med pengarna innan något sparas.
  await expect(page.getByText(/Kunden får tillbaka 900 kr/)).toBeVisible();
  await page.getByRole("button", { name: "Bekräfta: hyresvärden sa ja" }).click();
  await expect(page.getByText(/Besked: ja, 100 kr/)).toBeVisible();
  await expect(page.getByText(/Återbetalt 900 kr – mellanskillnad · klar/)).toBeVisible();
  bredd = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(bredd).toBeLessThanOrEqual(0);

  // Kunden ser beskedet.
  await page.goto(sidaLank);
  await expect(page.getByText(/Hyresvärden har gått med på att sänka hyran med 100 kr/)).toBeVisible();
  await expect(page.getByText(/betalar vi tillbaka mellanskillnaden/)).toBeVisible();
});
