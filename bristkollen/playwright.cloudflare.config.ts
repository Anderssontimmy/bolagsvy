import { defineConfig } from "@playwright/test";
import bas from "./playwright.config";

// Samma tester, men mot Cloudflare-bygget i workerd (som i drift). Kör med `npm run e2e:cf`.
// 3100 = avstängd, 3101 = testläge med granskning, 3102 = testläge med betalning – precis som playwright.config.ts.
// --infer-origin-from-routes false: wrangler.jsonc har routes för halvhyra.se, och utan flaggan ser Workern
// http://halvhyra.se som sin adress. Då pekar testlänkarna på drift i stället för på den lokala servern.
const server = (port: number, extra = "") => ({
  command: `npx wrangler dev --port ${port} --persist-to .wrangler/e2e-${port} --infer-origin-from-routes false ${extra}`,
  url: `http://localhost:${port}`,
  reuseExistingServer: false,
  timeout: 120_000,
});

export default defineConfig({
  ...bas,
  webServer: [
    server(3100),
    server(3101, "--var HALVHYRA_TESTLAGE:ja --var GRANSKARE_EPOST:granskare@exempel.se"),
    server(3102, "--var HALVHYRA_TESTLAGE:ja --var GRANSKARE_EPOST:granskare@exempel.se --var HALVHYRA_TESTBETALNING:ja"),
  ],
});
