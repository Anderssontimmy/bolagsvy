import { expect, test } from "@playwright/test";

test("räknaren skickar ingenting utanför halvhyra.se, så tester och förhandsvisningar räknas aldrig", async ({ page }) => {
  const traffar: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/h") traffar.push(r.url());
  });
  await page.goto("/");
  await page.goto("/kalkylator");
  await page.waitForTimeout(500);
  expect(traffar).toEqual([]);
});

test("adminsidan indexeras inte, står inte i sitemapen och ber om en nyckel", async ({ page, request }) => {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Statistik");
  await expect(page.getByLabel("Nyckel")).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/admin");
  expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /admin");
});

test("statistiken kräver nyckel", async ({ request }) => {
  expect((await request.get("/api/statistik")).status()).toBe(401);
});
