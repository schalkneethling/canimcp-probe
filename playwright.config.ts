import { defineConfig, devices } from "@playwright/test";

const PORT = 8797;

/**
 * Browser tests for the landing page and the privacy notice. They run against
 * `wrangler dev`, so they also check how the assets block in wrangler.jsonc
 * shares the paths between the pages and the Worker. They take no
 * screenshots; a visual baseline would have to be made in a container.
 */
export default defineConfig({
  testDir: "test/pages",
  outputDir: "node_modules/.cache/playwright",
  forbidOnly: Boolean(process.env["CI"]),
  fullyParallel: true,
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // Its own local database, so a run adds no rows to a developer's.
    command: `pnpm exec wrangler dev --local --port ${PORT} --persist-to node_modules/.cache/pages-d1`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
  },
});
