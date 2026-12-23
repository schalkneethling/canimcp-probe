import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { unstable_readConfig } from "wrangler";

const config = unstable_readConfig({ config: "wrangler.jsonc" });

const HOST = "canimcp-probe.browser-compat.dev";

describe("deployed configuration", () => {
  it("stores no logs", () => {
    // Cloudflare attaches the request's URL, which can hold a reporter label,
    // to every stored log line, even with invocation logs off.
    expect(config.observability?.enabled).toBe(false);
    expect(config.observability?.logs?.enabled).toBe(false);
    expect(config.observability?.logs?.invocation_logs).toBe(false);
    expect(config.observability?.traces?.enabled).toBe(false);
    expect(config.logpush ?? false).toBe(false);
  });

  it("serves one public address", () => {
    expect(config.routes).toEqual([{ pattern: HOST, custom_domain: true }]);
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
  });

  it("keeps local development off that address", () => {
    // wrangler defaults this to the first route.
    expect(config.dev.host).toBe("localhost:8787");
  });

  it.each(["public/index.html", "public/privacy.html"])("%s gives that address", (page) => {
    const html = readFileSync(page, "utf8");
    const endpoints = [...html.matchAll(/https:\/\/([^/\s'"<]+)\/(?:mcp|forget)/g)];
    expect(endpoints.length).toBeGreaterThan(0);
    for (const [, host] of endpoints) {
      expect(host).toBe(HOST);
    }
  });
});

describe("deploy.yml", () => {
  // Without comments, so a commented-out step does not count.
  const workflow = readFileSync(".github/workflows/deploy.yml", "utf8").replace(/^\s*#.*\n/gm, "");

  it("runs on a push to main and nothing else", () => {
    expect(workflow).toContain("\non:\n  push:\n    branches: [main]\n\npermissions:");
  });

  it("applies migrations before it deploys", () => {
    const commands = [...workflow.matchAll(/^\s+(?:- )?run: (.*)$/gm)].map(
      ([, command]) => command,
    );
    expect(commands).toEqual([
      "vp install --frozen-lockfile",
      "pnpm exec wrangler d1 migrations apply DB --remote",
      "pnpm exec wrangler deploy",
    ]);
    // Either key could skip the migrations and still deploy.
    expect(workflow).not.toMatch(/^\s+(?:- )?(?:if|continue-on-error):/m);
  });

  it("uses the two Cloudflare secrets and no other", () => {
    // Every use of the secrets context, in any form.
    const uses = [...workflow.matchAll(/\bsecrets\b\S*/g)].map(([use]) => use);
    expect(new Set(uses)).toEqual(
      new Set(["secrets.CLOUDFLARE_API_TOKEN", "secrets.CLOUDFLARE_ACCOUNT_ID"]),
    );
  });
});
