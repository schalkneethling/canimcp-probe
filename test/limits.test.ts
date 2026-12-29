import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  addressKeyOf,
  GLOBAL_CAP_ALERT,
  LABEL_DAILY_CAP,
  rateLimiterOf,
  type RateLimiter,
} from "../src/limits.ts";
import type { Observation } from "../src/observation.ts";
import {
  bareRequest,
  createHarness,
  describeObservationCall,
  legacyInitialize,
  messagesOf,
  ORIGIN,
  serialisedStore,
} from "./helpers.ts";

const IP = "203.0.113.77";
const OTHER_IP = "198.51.100.9";

/** A limiter that records every key it is asked about and denies those `denies` picks. */
function stubLimiter(denies: (key: string, calls: number) => boolean) {
  const keys: string[] = [];
  const counts = new Map<string, number>();
  const limiter: RateLimiter = {
    allows: async (key) => {
      keys.push(key);
      const calls = (counts.get(key) ?? 0) + 1;
      counts.set(key, calls);
      return !denies(key, calls);
    },
  };
  return { limiter, keys };
}

const fromAddress = (request: Request, address: string) => {
  const headers = new Headers(request.headers);
  headers.set("cf-connecting-ip", address);
  return new Request(request, { headers });
};

const toolText = async (response: Response) => {
  const [message] = (await messagesOf(response)) as [{ result: { content: { text: string }[] } }];
  return message.result.content[0]?.text ?? "";
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("addressKeyOf", () => {
  it.each([
    ["203.0.113.77", "ip:203.0.113.77"],
    [null, "ip:unknown"],
    ["2001:db8:1:2:3:4:5:6", "ip:2001:db8:1:2::/64"],
    ["2001:DB8:A::", "ip:2001:db8:a:0::/64"],
  ])("keys %s as %s", (address, key) => {
    expect(addressKeyOf(address)).toBe(key);
  });
});

describe("the rate limiter", () => {
  it("asks the binding about the key it is given and passes its answer on", async () => {
    const asked: RateLimitOptions[] = [];
    const binding: RateLimit = {
      limit: async (options) => {
        asked.push(options);
        return { success: options.key === "ip:allowed" };
      },
    };
    const limiter = rateLimiterOf(binding);
    expect(await limiter?.allows("ip:allowed")).toBe(true);
    expect(await limiter?.allows("ip:denied")).toBe(false);
    expect(asked).toEqual([{ key: "ip:allowed" }, { key: "ip:denied" }]);
  });

  it("logs an unknown limiter error when the limiter rejects with no error at all", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({ limiterFor: () => ({ allows: () => Promise.reject(null) }) });
    const response = await harness.serve(describeObservationCall());
    await response.text();

    expect(response.status).toBe(200);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ rateLimitError: "unknown" })]]);
  });

  it("answers the third request from one address with 429 and stores no row for it", async () => {
    const { limiter } = stubLimiter((key, calls) => key.includes(IP) && calls >= 3);
    const harness = createHarness({ limiterFor: () => limiter });
    const responses: Response[] = [];
    for (let index = 0; index < 3; index += 1) {
      responses.push(await harness.serve(fromAddress(describeObservationCall(), IP)));
    }
    const bodies = await Promise.all(responses.map((response) => response.text()));
    await harness.settle();

    expect(responses.map((response) => response.status)).toEqual([200, 200, 429]);
    expect(responses[2]?.headers.get("retry-after")).toBe("60");
    expect(JSON.parse(bodies[2] ?? "")).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32000, message: "Too many requests" },
    });
    expect(harness.store.rows()).toHaveLength(2);
    expect(harness.handlerCalls).toBe(2);
  });

  it("denies 100 requests from one address that each use a different label", async () => {
    const { limiter } = stubLimiter((key) => key.includes(IP));
    const harness = createHarness({ limiterFor: () => limiter });
    const statuses: number[] = [];
    for (let index = 0; index < 100; index += 1) {
      const label = `label-${String(index).padStart(4, "0")}`;
      const response = await harness.serve(
        fromAddress(describeObservationCall({ path: `/mcp/r/${label}` }), IP),
      );
      statuses.push(response.status);
    }
    await harness.settle();

    expect(statuses.every((status) => status === 429)).toBe(true);
    expect(harness.store.rows()).toHaveLength(0);
  });

  it("keys a label on its own counter as well", async () => {
    const label = "shared-label-1";
    const { limiter, keys } = stubLimiter((key) => key.includes(label));
    const harness = createHarness({ limiterFor: () => limiter });
    const first = await harness.serve(
      fromAddress(describeObservationCall({ path: `/mcp/r/${label}` }), IP),
    );
    const second = await harness.serve(
      fromAddress(describeObservationCall({ path: `/mcp/r/${label}` }), OTHER_IP),
    );
    await harness.settle();

    expect([first.status, second.status]).toEqual([429, 429]);
    expect(keys.filter((key) => key.includes(label))).toHaveLength(2);
    expect(harness.store.rows()).toHaveLength(0);
  });

  it("limits every request on an MCP path, a preflight and a GET too", async () => {
    const { limiter } = stubLimiter(() => true);
    const harness = createHarness({ limiterFor: () => limiter });
    const preflight = await harness.serve(
      fromAddress(new Request(`${ORIGIN}/mcp`, { method: "OPTIONS" }), IP),
    );
    const get = await harness.serve(fromAddress(bareRequest("GET"), IP));
    await harness.settle();

    expect([preflight.status, get.status]).toEqual([429, 429]);
    expect(harness.store.rows()).toHaveLength(0);
  });

  it("keys an IPv6 address on its /64 prefix, so rotating within one /64 does not escape", async () => {
    const { limiter, keys } = stubLimiter(() => false);
    const harness = createHarness({ limiterFor: () => limiter });
    for (const address of [
      "2001:db8:1:2::1",
      "2001:0db8:0001:0002:ffff:0:0:7",
      "2001:db8:1:3::1",
    ]) {
      await (await harness.serve(fromAddress(describeObservationCall(), address))).text();
    }
    await harness.settle();
    expect(keys).toEqual(["ip:2001:db8:1:2::/64", "ip:2001:db8:1:2::/64", "ip:2001:db8:1:3::/64"]);
  });

  it("keys IPv6 addresses written with :: in any position", async () => {
    const { limiter, keys } = stubLimiter(() => false);
    const harness = createHarness({ limiterFor: () => limiter });
    for (const address of ["::1", "2001:db8::", "fe80::1:2:3:4:5"]) {
      await (await harness.serve(fromAddress(describeObservationCall(), address))).text();
    }
    expect(keys).toEqual(["ip:0:0:0:0::/64", "ip:2001:db8:0:0::/64", "ip:fe80:0:0:1::/64"]);
  });

  it("refuses every request with 500 when the Worker has no rate limiter binding", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({ limiterFor: (env) => rateLimiterOf(env.PROBE_RATE_LIMITER) });
    const response = await harness.serveWith(describeObservationCall(), {
      SESSION_ID_KEY: "0".repeat(64),
    } as unknown as Env);
    const body: unknown = await response.json();
    await harness.settle();

    expect(response.status).toBe(500);
    expect(body).toEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32603, message: "Internal error" },
    });
    expect(harness.store.rows()).toHaveLength(0);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ configError: "PROBE_RATE_LIMITER" })]]);
  });

  it("lets a browser read Retry-After on a 429", async () => {
    const { limiter } = stubLimiter(() => true);
    const harness = createHarness({ limiterFor: () => limiter });
    const response = await harness.serve(
      fromAddress(describeObservationCall({ headers: { origin: "http://localhost:5173" } }), IP),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("access-control-expose-headers")).toBe(
      "mcp-session-id, retry-after",
    );
  });

  it("serves the request when the limiter itself fails, and logs only the error name", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({
      limiterFor: () => ({
        allows: async () => {
          throw new TypeError(`limiter down for ${IP}`);
        },
      }),
    });
    const response = await harness.serve(fromAddress(describeObservationCall(), IP));
    await response.text();
    await harness.settle();

    expect(response.status).toBe(200);
    expect(harness.store.rows()).toHaveLength(1);
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      JSON.stringify({ rateLimitError: "TypeError" }),
    ]);
  });
});

describe("the daily caps", () => {
  /** A stored row for `label`, so a test can fill the label's count for today. */
  const fill = async (harness: ReturnType<typeof createHarness>, label: string, count: number) => {
    const [seed] = harness.store.rows();
    for (let index = 0; index < count; index += 1) {
      await harness.store.add({
        ...(seed as Observation),
        observationId: crypto.randomUUID(),
        reporterLabel: label,
        receivedAt: new Date().toISOString(),
      });
    }
  };

  it("serves the 501st request of a label and says it stored nothing", async () => {
    const label = "busy-label-01";
    const harness = createHarness();
    await (await harness.serve(describeObservationCall())).text();
    await harness.settle();
    await fill(harness, label, LABEL_DAILY_CAP);
    const before = harness.store.rows().length;

    const response = await harness.serve(describeObservationCall({ path: `/mcp/r/${label}` }));
    const text = await toolText(response);
    await harness.settle();

    expect(response.status).toBe(200);
    expect(text.split("\n")).toContain("Stored: no (daily cap)");
    expect(text).not.toContain("deletes it after");
    expect(text).not.toContain("Delete this observation");
    expect(harness.store.rows()).toHaveLength(before);
  });

  it("says so in the JSON too, with no command", async () => {
    const harness = createHarness({ caps: { label: 10, global: 0 }, alert: vi.fn() });
    const [message] = await messagesOf(await harness.serve(describeObservationCall()));
    await harness.settle();
    expect(message).toMatchObject({
      result: {
        structuredContent: {
          storage: {
            status: "capped",
            message: "the probe did not store this observation, because a daily cap was reached",
            deleteCommand: null,
          },
        },
      },
    });
  });

  it("raises one fixed alert line when the global cap is reached", async () => {
    const alert = vi.fn();
    const harness = createHarness({ caps: { label: 10, global: 1 }, alert });
    const statuses: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      const response = await harness.serve(describeObservationCall());
      statuses.push(response.status);
      await response.text();
    }
    await harness.settle();

    expect(statuses).toEqual([200, 200, 200]);
    expect(harness.store.rows()).toHaveLength(1);
    expect(alert.mock.calls).toEqual([[GLOBAL_CAP_ALERT]]);
  });

  it("counts a label the same in the header and in the path", async () => {
    const { limiter, keys } = stubLimiter(() => false);
    const harness = createHarness({ caps: { label: 1, global: 10 }, limiterFor: () => limiter });
    const inPath = await harness.serve(describeObservationCall({ path: "/mcp/r/label-aaaa" }));
    expect(await toolText(inPath)).not.toContain("Stored: no (daily cap)");
    const inHeader = await harness.serve(
      describeObservationCall({ headers: { "Reporter-Label": "label-aaaa" } }),
    );
    expect(await toolText(inHeader)).toContain("Stored: no (daily cap)");
    await harness.settle();

    expect(harness.store.rows()).toHaveLength(1);
    expect(keys.filter((key) => key === "label:label-aaaa")).toHaveLength(2);
  });

  it("logs the alert as one fixed JSON line by default", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({ caps: { label: 10, global: 0 } });
    await (await harness.serve(describeObservationCall())).text();
    await harness.settle();
    expect(warn.mock.calls).toEqual([[JSON.stringify({ alert: GLOBAL_CAP_ALERT })]]);
  });

  it("raises no alert when only a label's cap refuses a row", async () => {
    const alert = vi.fn();
    const harness = createHarness({ caps: { label: 0, global: 10 }, alert });
    const response = await harness.serve(describeObservationCall({ path: "/mcp/r/label-aaaa" }));
    expect(await toolText(response)).toContain("Stored: no (daily cap)");
    await harness.settle();
    expect(alert).not.toHaveBeenCalled();
  });

  it("sends no session id when a legacy initialize is over the cap", async () => {
    const harness = createHarness({ caps: { label: 10, global: 0 } });
    const response = await harness.serve(legacyInitialize());
    await response.text();
    await harness.settle();
    expect(response.headers.get("mcp-session-id")).toBeNull();
    expect(harness.store.rows()).toHaveLength(0);
  });
});

describe("the IP address", () => {
  it("keeps the IP address out of every row, log line and response", async () => {
    const logged: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(" "));
      });
    }
    const { limiter } = stubLimiter((_key, calls) => calls > 2);
    const alert = vi.fn();
    const harness = createHarness({
      limiterFor: () => limiter,
      caps: { label: 10, global: 1 },
      alert,
    });
    const seen: string[] = [];
    // Stored, then over the global cap, then rate limited.
    for (let index = 0; index < 3; index += 1) {
      const response = await harness.serve(fromAddress(describeObservationCall(), IP));
      seen.push(JSON.stringify([...response.headers]), await response.text());
    }
    await harness.settle();

    expect(harness.store.rows()).toHaveLength(1);
    expect(serialisedStore(harness.store)).not.toContain(IP);
    expect(seen.join("\n")).not.toContain(IP);
    expect(logged.join("\n")).not.toContain(IP);
    expect(JSON.stringify(alert.mock.calls)).not.toContain(IP);
  });
});
