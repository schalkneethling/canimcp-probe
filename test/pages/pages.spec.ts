import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { REPORTER_LABEL_HEADER, routeOf } from "../../src/edge.ts";
import { forgetCommand } from "../../src/forget.ts";
import privacyLists from "../../src/privacy-lists.json" with { type: "json" };
import { REPORT_SCHEMA_URL } from "../../src/report/schema.ts";
import { retentionDaysOf } from "../../src/retention.ts";

const PAGES = [
  { name: "landing page", path: "/" },
  { name: "privacy notice", path: "/privacy" },
];

const endpointOf = async (page: Page) => {
  await expect(page.locator("#endpoint")).toBeVisible();
  return (await page.locator("#endpoint").innerText()).trim();
};

/** The text of every item in a list, with the whitespace of the markup collapsed. */
const itemsOf = async (page: Page, list: string) =>
  (await page.locator(`${list} > li`).allTextContents()).map((item) =>
    item.replaceAll(/\s+/g, " ").trim(),
  );

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the landing page works without JavaScript", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    for (const landmark of ["banner", "main", "contentinfo"] as const) {
      await expect(page.getByRole(landmark)).toHaveCount(1);
    }
    await expect(page.locator("#endpoint")).toBeVisible();
    expect(new URL(await endpointOf(page)).pathname).toBe("/mcp");
    await expect(page.getByText("A-Za-z0-9_-", { exact: true })).toBeVisible();
    await expect(page.getByText(/8 to 32 characters/)).toBeVisible();
    await expect(page.locator("#label-command")).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("link", { name: /privacy notice/i }),
    ).toBeVisible();
    await expect(page.getByRole("button", { includeHidden: true })).toBeHidden();
  });
});

test("the command on the page makes a label the probe accepts", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#label-command")).toBeVisible();
  const command = await page.locator("#label-command").innerText();

  // Several runs, because + and / only turn up in some of them.
  for (let run = 0; run < 20; run += 1) {
    const label = execFileSync("sh", ["-c", command], { encoding: "utf8" }).trim();
    expect(routeOf(`/mcp/r/${label}`)).toEqual({ label });
  }
});

test("the page names the header the probe reads, before the URL with the label in it", async ({
  page,
}) => {
  await page.goto("/");
  const main = page.getByRole("main");
  const header = main.getByText(`${REPORTER_LABEL_HEADER}: <your-label>`, { exact: true });
  const url = main.getByText(`${await endpointOf(page)}/r/<your-label>`, { exact: true });
  await expect(header).toBeVisible();
  const [headerBox, urlBox] = [await header.boundingBox(), await url.boundingBox()];
  expect(headerBox!.y).toBeLessThan(urlBox!.y);
  await expect(main).toContainText(/keeps\s+the\s+label\s+out\s+of\s+the\s+URL/);

  await page.goto("/privacy");
  await expect(page.locator("#cloudflare")).toContainText(
    /label\s+in\s+the\s+URL\s+is\s+recorded\s+with\s+it,\s+so\s+send\s+yours\s+in\s+the\s+Reporter-Label\s+header/,
  );
});

test("the button makes a reporter label from the keyboard", async ({ page }) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: "Make a reporter label" });
  const status = page.locator("[aria-live]");
  await expect(button).toBeVisible();
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(status).toBeEmpty();
  await expect(page.getByLabel("Your reporter label")).toBeHidden();

  await button.focus();
  await page.keyboard.press("Enter");

  const field = page.getByLabel("Your reporter label");
  await expect(field).toHaveValue(/^[A-Za-z0-9_-]{16}$/);
  await expect(field).toHaveJSProperty("readOnly", true);
  const first = await field.inputValue();
  await expect(status).toContainText(first);
  await expect(page.getByLabel("Your request header")).toHaveValue(
    `${REPORTER_LABEL_HEADER}: ${first}`,
  );
  await expect(page.getByLabel("Your endpoint URL")).toHaveValue(
    `${await endpointOf(page)}/r/${first}`,
  );
  await expect(button).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(field).not.toHaveValue(first);
  await expect(status).toContainText(await field.inputValue());
});

for (const { name, path } of PAGES) {
  test.describe(name, () => {
    for (const colorScheme of ["light", "dark"] as const) {
      test(`has no accessibility violations in the ${colorScheme} scheme`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        const button = page.getByRole("button", { name: "Make a reporter label" });
        if (path === "/") await button.click();

        const results = await new AxeBuilder({ page }).analyze();

        expect(results.violations).toEqual([]);
        // axe reports contrast it could not work out as incomplete, not as a violation.
        expect(results.incomplete.filter(({ id }) => id === "color-contrast")).toEqual([]);
        expect(results.passes.map(({ id }) => id)).toContain("color-contrast");
      });
    }

    test("does not scroll sideways on a narrow screen", async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(
        await page.evaluate<number>("document.documentElement.scrollWidth"),
      ).toBeLessThanOrEqual(320);
    });

    test("says who runs the probe", async ({ page }) => {
      await page.goto(path);
      const main = page.getByRole("main");
      await expect(main).toContainText(/community-run/);
      await expect(main).toContainText(/Schalk\s+Neethling\s+operates/);
      await expect(main).toContainText(/Blues\s+does\s+not\s+run\s+it/);
    });

    test("lists exactly what the code records and never records", async ({ page }) => {
      await page.goto(path);
      expect(await itemsOf(page, "#recorded")).toEqual(privacyLists.recorded);
      expect(await itemsOf(page, "#never-recorded")).toEqual(privacyLists.neverRecorded);
    });

    test("says whose records the never-recorded list covers", async ({ page }) => {
      await page.goto(path);
      const main = page.getByRole("main");
      await expect(
        main.getByRole("heading", { name: "Never recorded by the probe" }),
      ).toBeVisible();
      await expect(main).toContainText(/Cloudflare,[^.]*keeps\s+records\s+of\s+its\s+own/);
      await main.getByRole("link", { name: /what Cloudflare keeps/i }).click();
      await expect(page).toHaveURL(/\/privacy#cloudflare$/);
      await expect(page.locator("#cloudflare")).toBeInViewport();
    });

    test("counts the backups in how long an observation is kept", async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("main")).toContainText(
        /backups\s+can\s+bring\s+(it|one)\s+back\s+for\s+30\s+more\s+days/,
      );
    });

    test("the pages carry their security headers", async ({ request }) => {
      const headers = (await request.get(path)).headers();
      expect(headers["content-type"]).toContain("text/html");
      expect(headers["content-security-policy"]).toContain("default-src 'none'");
      expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
      // Without this, Cloudflare adds its analytics script to the page.
      expect(headers["cache-control"]).toContain("no-transform");
      expect(headers["x-content-type-options"]).toBe("nosniff");
      expect(headers["referrer-policy"]).toBe("no-referrer");
    });
  });
}

test("the pages load nothing from another origin and set no cookie", async ({ page, context }) => {
  const hosts = new Set<string>();
  page.on("request", (request) => hosts.add(new URL(request.url()).hostname));
  for (const { path } of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  }
  expect([...hosts]).toEqual(["localhost"]);
  expect(await context.cookies()).toEqual([]);
});

test("the privacy notice states retention, backups and publication truthfully", async ({
  page,
}) => {
  await page.goto("/privacy");
  const main = page.getByRole("main");
  expect(await itemsOf(page, "#recorded-rules")).toEqual(privacyLists.recordedRules);
  await expect(main).toContainText(`${retentionDaysOf(undefined)} days`);
  await expect(main).toContainText(/Time Travel[^.]*30 days/);
  await expect(main).toContainText(/cannot be retracted/);
  await expect(main).toContainText(/persistent pseudonymous identifier/);
  await expect(main).toContainText(
    /published\s+only\s+if\s+at\s+least\s+two\s+reporter\s+labels\s+sent\s+it/,
  );
  await expect(main).toContainText(/client's\s+name,\s+title\s+and\s+version/);
  await expect(main).toContainText(/version\s+of\s+64\s+characters\s+or\s+fewer/);
  await expect(main).toContainText(/the\s+name\s+of\s+a\s+known\s+extension/);
  await expect(main).toContainText(
    /protocol\s+revision,\s+which\s+is\s+published\s+only\s+if\s+it\s+is\s+a\s+date/,
  );
  await expect(main).toContainText(
    /Without\s+a\s+label\s+you\s+can\s+delete\s+only\s+the\s+observations\s+whose\s+id/,
  );
  await expect(page.locator("#older-observations")).toContainText(
    /can\s+still\s+hold\s+strings\s+and\s+numbers/,
  );
  // The report export reads rows on a GitHub Actions runner (issue #13).
  await expect(page.locator("#github")).toContainText(
    /reads\s+the\s+stored\s+observations,\s+with\s+their\s+reporter\s+labels,\s+on\s+a\s+temporary\s+machine/,
  );
  // The global count survives either deletion, and it can hold a deleted row's id.
  await expect(main).toContainText(
    /After\s+either\s+deletion,\s+a\s+daily\s+count\s+can\s+hold\s+the\s+id\s+of\s+a\s+deleted\s+observation\s+until\s+the\s+first\s+purge\s+after\s+that\s+count's\s+day\s+ends/,
  );
  await expect(main).toContainText(/can\s+stay\s+for\s+up\s+to\s+a\s+day\s+longer/);
  await expect(main).toContainText(/404\s+means\s+no\s+observation\s+matched/);
  // GDPR Article 21(4): the right to object is presented apart from the others.
  await expect(page.getByRole("heading", { name: "Your right to object" })).toBeVisible();
  await expect(main).not.toContainText(
    /\b(no|not any|never any) personal(ly identifiable)? (data|information)|(not|never) (store|collect|record)s?( any)? personal|nothing personal/i,
  );
});

test("shows the deletion commands the endpoint accepts", async ({ page }) => {
  await page.goto("/");
  const forgetUrl = new URL("/forget", await endpointOf(page)).href;
  await page.goto("/privacy");
  const byId = forgetCommand(forgetUrl, "OBSERVATION_ID");
  await expect(page.locator("#forget-observation")).toHaveText(byId);
  await expect(page.locator("#forget-label")).toHaveText(
    byId.replace("observation_id", "reporter_label").replace("OBSERVATION_ID", "REPORTER_LABEL"),
  );
});

test("the Worker still answers every other path", async ({ request }) => {
  // A GET on an MCP path or /forget is refused by the Worker, in its own words.
  expect((await request.get("/mcp")).status()).toBe(405);
  expect((await request.get("/mcp/r/label-aaaa")).status()).toBe(405);
  const forget = await request.get("/forget");
  expect(forget.status()).toBe(405);
  expect(forget.headers()["allow"]).toBe("POST");
  const unknown = await request.get("/nothing-here");
  expect(unknown.status()).toBe(404);
  expect(await unknown.json()).toMatchObject({ error: { message: "Method not found" } });
  // Only this setting stops a file named like an endpoint from answering for it,
  // and no such file exists for a request to show that.
  expect(readFileSync("wrangler.jsonc", "utf8")).toContain(
    '"run_worker_first": ["/mcp", "/mcp/*", "/forget"]',
  );
});

test("serves the report schema at its $id", async ({ request }) => {
  const response = await request.get(new URL(REPORT_SCHEMA_URL).pathname);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/json");
  expect(((await response.json()) as { $id: string }).$id).toBe(REPORT_SCHEMA_URL);
});
