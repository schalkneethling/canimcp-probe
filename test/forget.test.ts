import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { rateLimiterOf } from "../src/limits.ts";
import {
  createHarness,
  describeObservationCall,
  messagesOf,
  ORIGIN,
  post,
  SESSION_KEY,
} from "./helpers.ts";

const LABEL = "label-aaaa";
const OTHER_LABEL = "label-bbbb";

const forget = (body: unknown, headers: Record<string, string> = {}) =>
  post("/forget", typeof body === "string" ? body : JSON.stringify(body), headers);

/** A harness holding one stored row per path, in order. */
async function harnessWith(
  paths: string[],
  options: Parameters<typeof createHarness>[0] = {},
): Promise<ReturnType<typeof createHarness>> {
  const harness = createHarness(options);
  for (const path of paths) {
    await (await harness.serve(describeObservationCall({ path }))).text();
  }
  await harness.settle();
  expect(harness.store.rows()).toHaveLength(paths.length);
  return harness;
}

const idOf = (harness: ReturnType<typeof createHarness>, index: number) =>
  harness.store.rows()[index]?.observationId ?? "";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /forget", () => {
  it("deletes exactly the observation the tool named", async () => {
    const harness = await harnessWith(["/mcp", "/mcp", "/mcp"]);
    const kept = [idOf(harness, 0), idOf(harness, 2)];

    const response = await harness.serve(forget({ observation_id: idOf(harness, 1) }));

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(harness.store.rows().map((row) => row.observationId)).toEqual(kept);
  });

  it("deletes every row of a reporter label and no other", async () => {
    const mine = `/mcp/r/${LABEL}`;
    const harness = await harnessWith([mine, `/mcp/r/${OTHER_LABEL}`, mine, "/mcp", mine]);

    const response = await harness.serve(forget({ reporter_label: LABEL }));

    expect(response.status).toBe(204);
    expect(harness.store.rows().map((row) => row.reporterLabel)).toEqual([OTHER_LABEL, null]);
  });

  it("deletes rows whose label came in the Reporter-Label header, and ignores that header itself", async () => {
    const keys: string[] = [];
    const harness = await harnessWith([`/mcp/r/${OTHER_LABEL}`], {
      limiterFor: () => ({
        allows: async (key) => {
          keys.push(key);
          return true;
        },
      }),
    });
    const labelled = describeObservationCall({ headers: { "Reporter-Label": LABEL } });
    await (await harness.serve(labelled)).text();
    await harness.settle();

    keys.length = 0;
    const response = await harness.serve(
      forget({ reporter_label: LABEL }, { "Reporter-Label": OTHER_LABEL }),
    );

    expect(response.status).toBe(204);
    // A limited label must not be able to block a deletion.
    expect(keys).toEqual([expect.stringMatching(/^forget:/)]);
    expect(harness.store.rows().map((row) => row.reporterLabel)).toEqual([OTHER_LABEL]);
  });

  it("answers an unknown id, a malformed id and a label with no rows identically", async () => {
    const harness = await harnessWith(["/mcp"]);
    const answers: unknown[] = [];
    for (const body of [
      { observation_id: crypto.randomUUID() },
      { observation_id: "not-an-id" },
      { observation_id: 7 },
      { observation_id: null },
      { reporter_label: "label-with-no-rows" },
      { reporter_label: "short" },
      { reporter_label: ["label-aaaa"] },
    ]) {
      const response = await harness.serve(forget(body));
      answers.push([response.status, [...response.headers], await response.text()]);
    }

    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]).toEqual([
      404,
      [["content-type", "application/json"]],
      JSON.stringify({ error: "Nothing to delete" }),
    ]);
    expect(harness.store.rows()).toHaveLength(1);
  });

  it("never hands the store a value that is not a string", async () => {
    const forgetObservation = vi.fn(async () => 1);
    const forgetLabel = vi.fn(async () => 1);
    const harness = createHarness({ store: { forgetObservation, forgetLabel } });
    for (const value of [7, null, true, ["label-aaaa"], { a: 1 }]) {
      expect((await harness.serve(forget({ observation_id: value }))).status).toBe(404);
      expect((await harness.serve(forget({ reporter_label: value }))).status).toBe(404);
    }
    expect(forgetObservation).not.toHaveBeenCalled();
    expect(forgetLabel).not.toHaveBeenCalled();
  });

  it("answers a second deletion of the same observation as unknown", async () => {
    const harness = await harnessWith(["/mcp"]);
    const id = idOf(harness, 0);
    expect((await harness.serve(forget({ observation_id: id }))).status).toBe(204);
    expect((await harness.serve(forget({ observation_id: id }))).status).toBe(404);
  });

  it("refuses a body it cannot read as one deletion request, and deletes nothing", async () => {
    const harness = await harnessWith([`/mcp/r/${LABEL}`]);
    const id = idOf(harness, 0);
    const valid = JSON.stringify({ observation_id: id });
    for (const body of [
      valid + " ".repeat(1025 - valid.length),
      "observation_id=1",
      "",
      "null",
      "[]",
      "7",
      '"observation_id"',
      "{}",
      JSON.stringify({ id }),
      JSON.stringify({ observation_id: id, reporter_label: LABEL }),
    ]) {
      const response = await harness.serve(forget(body));
      expect([response.status, await response.json()], body.slice(0, 60)).toEqual([
        400,
        { error: "Send a JSON body of at most 1 KiB with either observation_id or reporter_label" },
      ]);
    }
    expect(harness.store.rows()).toHaveLength(1);
  });

  it("refuses a body that cannot be read at all", async () => {
    const harness = await harnessWith(["/mcp"]);
    const request = forget({ observation_id: idOf(harness, 0) });
    await request.text();
    expect((await harness.serve(request)).status).toBe(400);
    expect(harness.store.rows()).toHaveLength(1);
  });

  it("accepts a body of exactly 1 KiB", async () => {
    const harness = await harnessWith(["/mcp"]);
    const valid = JSON.stringify({ observation_id: idOf(harness, 0) });
    const response = await harness.serve(forget(valid.padEnd(1024, " ")));
    expect(response.status).toBe(204);
  });

  it("answers 429 when the limiter denies the address, and deletes nothing", async () => {
    let denies = false;
    const keys: string[] = [];
    const harness = await harnessWith([`/mcp/r/${LABEL}`], {
      limiterFor: () => ({
        allows: async (key) => {
          if (denies) keys.push(key);
          return !denies;
        },
      }),
    });
    denies = true;

    const response = await harness.serve(
      forget({ reporter_label: LABEL }, { "cf-connecting-ip": "203.0.113.77" }),
    );

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await response.json()).toEqual({ error: "Too many requests" });
    // Never keyed on the label: that would let anyone block its owner's deletion.
    expect(keys).toEqual(["forget:ip:203.0.113.77"]);
    expect(harness.store.rows()).toHaveLength(1);
  });

  it("still deletes for an address whose MCP requests are over the limit", async () => {
    const counts = new Map<string, number>();
    const harness = createHarness({
      limiterFor: () => ({
        allows: async (key) => {
          counts.set(key, (counts.get(key) ?? 0) + 1);
          return (counts.get(key) ?? 0) <= 1;
        },
      }),
    });
    await (await harness.serve(describeObservationCall())).text();
    await harness.settle();
    expect((await harness.serve(describeObservationCall())).status).toBe(429);

    const response = await harness.serve(forget({ observation_id: idOf(harness, 0) }));

    expect(response.status).toBe(204);
  });

  it("deletes nothing while the limiter is failing, because no cap bounds deletions", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let failing = false;
    const harness = await harnessWith([`/mcp/r/${LABEL}`], {
      limiterFor: () => ({
        allows: async () => {
          if (failing) throw new TypeError("limiter down");
          return true;
        },
      }),
    });
    failing = true;
    const response = await harness.serve(forget({ reporter_label: LABEL }));
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await response.json()).toEqual({ error: "Try again later" });
    expect(harness.store.rows()).toHaveLength(1);
    expect(warn.mock.calls).toEqual([[JSON.stringify({ rateLimitError: "TypeError" })]]);
  });

  it("answers 500 when the Worker has no rate limiter binding", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const harness = createHarness({ limiterFor: (env) => rateLimiterOf(env.PROBE_RATE_LIMITER) });
    const response = await harness.serveWith(forget({ reporter_label: LABEL }), {
      SESSION_ID_KEY: SESSION_KEY,
    } as unknown as Env);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal error" });
    expect(warn.mock.calls).toEqual([[JSON.stringify({ configError: "PROBE_RATE_LIMITER" })]]);
  });

  it("refuses a page on an Origin the probe does not accept", async () => {
    const harness = await harnessWith(["/mcp"]);
    const body = { observation_id: idOf(harness, 0) };
    const refused = await harness.serve(forget(body, { origin: "https://evil.example" }));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "Origin not allowed" });
    expect(harness.store.rows()).toHaveLength(1);
    // An accepted Origin may delete, but gets no CORS headers: only /mcp serves browser clients.
    const accepted = await harness.serve(forget(body, { origin: "http://localhost:5173" }));
    expect(accepted.status).toBe(204);
    expect(accepted.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers only POST, and says so", async () => {
    const harness = createHarness();
    for (const method of ["GET", "DELETE", "OPTIONS"]) {
      const response = await harness.serve(new Request(`${ORIGIN}/forget`, { method }));
      expect([response.status, response.headers.get("allow")]).toEqual([405, "POST"]);
      expect(await response.json()).toEqual({ error: "Method not allowed" });
    }
  });

  it("records no observation of its own, on any outcome", async () => {
    const harness = createHarness();
    for (const request of [
      forget({ observation_id: "x" }),
      forget("not json"),
      forget({ reporter_label: LABEL }, { origin: "https://evil.example" }),
      new Request(`${ORIGIN}/forget`),
    ]) {
      expect((await harness.serve(request)).status).toBeLessThan(500);
    }
    await harness.settle();
    expect(harness.store.rows()).toHaveLength(0);
  });

  it("answers 500 when the store fails, and logs neither the id nor the message", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const id = crypto.randomUUID();
    let error: unknown = new RangeError(`no such row ${id}`);
    const harness = createHarness({
      store: { forgetObservation: () => Promise.reject(error) },
    });
    const response = await harness.serve(forget({ observation_id: id }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal error" });
    error = undefined;
    expect((await harness.serve(forget({ observation_id: id }))).status).toBe(500);
    expect(warn.mock.calls).toEqual([
      [JSON.stringify({ forgetError: "RangeError" })],
      [JSON.stringify({ forgetError: "unknown" })],
    ]);
  });

  it("gives a curl command in the tool text whose body deletes the observation", async () => {
    const harness = createHarness();
    const [message] = (await messagesOf(await harness.serve(describeObservationCall()))) as [
      { result: { content: { text: string }[] } },
    ];
    await harness.settle();
    expect(harness.store.rows()).toHaveLength(1);
    const command = /^Delete this observation: (curl .*)$/m.exec(
      message.result.content[0]?.text ?? "",
    )?.[1];
    const parts = /^curl -i '([^']+)' -H '([^:']+): ([^']+)' -d '([^']+)'$/.exec(command ?? "");
    expect(parts, command).not.toBeNull();
    const [, url = "", header = "", value = "", body = ""] = parts ?? [];

    // curl sends a POST when it is given -d.
    const response = await harness.serve(
      new Request(url, { method: "POST", headers: { [header]: value }, body }),
    );

    expect(response.status).toBe(204);
    expect(harness.store.rows()).toHaveLength(0);
  });
});
