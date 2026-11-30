import { defineConfig } from "@playwright/test";
import bas from "./playwright.config";

// Samma tester, men mot Cloudflare-bygget i workerd (som i drift). Kör med `npm run e2e:cf`.
// 3100 = avstängd, 3101 = testläge med granskning – precis som playwright.config.ts.
const server = (port: number, extra = "") => ({
  command: `npx wrangler dev --port ${port} --persist-to .wrangler/e2e-${port} ${extra}`,
  url: `http://localhost:${port}`,
  reuseExistingServer: false,
  timeout: 120_000,
});

export default defineConfig({
  ...bas,
  webServer: [server(3100), server(3101, "--var HALVHYRA_TESTLAGE:ja --var GRANSKARE_EPOST:granskare@exempel.se")],
});
