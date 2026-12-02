import { defineConfig } from "@playwright/test";

const PORT = 3100;
const PORT_TEST = 3101;
const PORT_BETALNING = 3102;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    // På Windows hänger Playwrights egna Chromium-binärer när flera körs samtidigt
    // (felsökt 2026-11-25). Edge finns förinstallerat och fungerar. Andra system: Chromium.
    channel: process.platform === "win32" ? "msedge" : undefined,
  },
  projects: [
    { name: "mobil-360", use: { viewport: { width: 360, height: 760 } } },
    { name: "dator", use: { viewport: { width: 1280, height: 800 } } },
  ],
  // Kör mot produktionsbygget: `npm run build` först. 3100 = avstängd (som i drift utan nycklar),
  // 3101 = testläge via HALVHYRA_TESTLAGE (bara här, aldrig i drift), 3102 = testläge med betalning.
  webServer: [
    { command: `npx next start -p ${PORT}`, url: `http://localhost:${PORT}`, reuseExistingServer: !process.env.CI, timeout: 60_000 },
    {
      command: `npx next start -p ${PORT_TEST}`,
      url: `http://localhost:${PORT_TEST}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      // Med granskning påslagen, som i början av driften.
      env: { HALVHYRA_TESTLAGE: "ja", GRANSKARE_EPOST: "granskare@exempel.se" },
    },
    {
      command: `npx next start -p ${PORT_BETALNING}`,
      url: `http://localhost:${PORT_BETALNING}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      // Testläge med låtsas-Stripe (betalning på).
      env: { HALVHYRA_TESTLAGE: "ja", GRANSKARE_EPOST: "granskare@exempel.se", HALVHYRA_TESTBETALNING: "ja" },
    },
  ],
});
