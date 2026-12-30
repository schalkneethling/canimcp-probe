import { describe, expect, it } from "vite-plus/test";
import {
  createHarness,
  describeObservationCall,
  messagesOf,
  modernRequest,
  MODERN_VERSION,
  post,
} from "./helpers.ts";

type ToolResult = {
  id: number;
  result: {
    content: { type: string; text: string }[];
    structuredContent: Record<string, unknown>;
    isError?: boolean;
  };
};

describe("describe_observation", () => {
  it("serves a modern tools/call, describes it and stores one row", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      describeObservationCall({ capabilities: { roots: { listChanged: true } } }),
    );
    const [message] = (await messagesOf(response)) as [ToolResult];
    await harness.settle();

    expect(response.status).toBe(200);
    expect(message.id).toBe(1);
    expect(message.result.isError).not.toBe(true);
    const text = message.result.content[0]?.text ?? "";
    const lines = text.split("\n");
    expect(lines).toContain(`Protocol revision: ${MODERN_VERSION}`);
    expect(lines).toContain("Protocol version header: present, agrees with the body");
    expect(lines).toContain("Method header: present, agrees with the body");
    expect(lines).toContain("Name header: present, agrees with the body");

    const rows = harness.store.rows();
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      httpMethod: "POST",
      method: "tools/call",
      protocolRevision: MODERN_VERSION,
      era: "modern",
      clientInfo: { name: "test-client", version: "1.2.3", title: null },
      capabilities: { roots: { listChanged: true } },
      accept: "both",
      origin: "absent",
      reporterLabel: null,
      headers: {
        protocolVersion: { present: true, matchesBody: true },
        method: { present: true, matchesBody: true },
        name: { present: true, matchesBody: true },
        sessionId: "absent",
      },
      encounterId: null,
      classification: { kind: "modern", messageKind: "request", era: "modern" },
      reply: { status: 200, errorCode: null, negotiatedRevision: null },
    });
    expect(lines).toContain(`Observation id: ${row?.observationId}`);
    expect(lines).toContain(
      `Delete this observation: curl -i 'https://probe.example.test/forget' -H 'Content-Type: application/json' -d '{"observation_id":"${row?.observationId}"}'`,
    );
    expect(message.result.structuredContent).toMatchObject({
      observationId: row?.observationId,
      protocolRevision: MODERN_VERSION,
    });
  });

  it("gives the storage outcome and the deletion command as JSON too", async () => {
    // Claude Code shows the JSON and not the text.
    const harness = createHarness();
    const response = await harness.serve(describeObservationCall());
    const [message] = (await messagesOf(response)) as [ToolResult];
    await harness.settle();

    const [row] = harness.store.rows();
    expect(message.result.structuredContent["storage"]).toEqual({
      status: "stored",
      message: "the probe stored this observation, and deletes it after 90 days",
      deleteCommand: `curl -i 'https://probe.example.test/forget' -H 'Content-Type: application/json' -d '{"observation_id":"${row?.observationId}"}'`,
    });
    expect(row).not.toHaveProperty("storage");
  });

  it("shows a type name, never the string a client put under extensions", async () => {
    const secret = "/Users/alice/acme-billing";
    const harness = createHarness();
    const response = await harness.serve(
      describeObservationCall({
        capabilities: { roots: {}, extensions: { "io.example/ui": { path: secret } } },
      }),
    );
    const [message] = (await messagesOf(response)) as [ToolResult];
    await harness.settle();

    const text = message.result.content[0]?.text ?? "";
    expect(text).toContain('{"roots":{},"extensions":{"io.example/ui":{"path":"string"}}}');
    expect(text).not.toContain(secret);
    expect(JSON.stringify(message.result.structuredContent)).not.toContain(secret);
    expect(JSON.stringify(harness.store.rows())).not.toContain(secret);
  });

  it("gives two clients that declare different things different shape ids", async () => {
    const harness = createHarness();
    await (await harness.serve(describeObservationCall())).text();
    await (await harness.serve(describeObservationCall({ capabilities: { roots: {} } }))).text();
    await harness.settle();

    const [first, second] = harness.store.rows();
    expect(first?.shapeId).toMatch(/^[0-9a-f]{16}$/);
    expect(second?.shapeId).not.toBe(first?.shapeId);
  });

  it("gives every row a fresh random observation id and an arrival time", async () => {
    const harness = createHarness({ now: () => new Date("2026-12-14T09:30:00.000Z") });
    for (let index = 0; index < 2; index += 1) {
      await (await harness.serve(describeObservationCall())).text();
    }
    await harness.settle();

    const [first, second] = harness.store.rows();
    expect(first?.observationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.observationId).not.toBe(first?.observationId);
    expect(first?.receivedAt).toBe("2026-12-14T09:30:00.000Z");
  });
});

describe("unsupported version", () => {
  it("keeps 1999-01-01 as the revision and -32022 in the reply, not the classification", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      modernRequest("tools/list", {}, { version: "1999-01-01" }),
    );
    await response.text();
    await harness.settle();

    expect(response.status).toBe(400);
    const [row] = harness.store.rows();
    expect(row?.protocolRevision).toBe("1999-01-01");
    expect(row?.reply).toEqual({ status: 400, errorCode: -32022, negotiatedRevision: null });
    // The classifier routes any envelope claim to the modern path; the era of
    // the claimed version is legacy (ADR-0001, evidence 7).
    expect(row?.classification).toEqual({
      kind: "modern",
      messageKind: "request",
      era: "legacy",
    });
  });

  it("records a classifier rejection with its rung and code but not its message", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      modernRequest("tools/list", {}, { headers: { "mcp-protocol-version": "2099-01-01" } }),
    );
    await response.text();
    await harness.settle();

    const [row] = harness.store.rows();
    expect(response.status).toBe(400);
    expect(row?.classification).toEqual({
      kind: "reject",
      rung: "era-classification",
      cell: expect.any(String),
      code: -32020,
      httpStatus: 400,
    });
    expect(row?.headers.protocolVersion).toEqual({ present: true, matchesBody: false });
    expect(row?.reply.errorCode).toBe(-32020);
  });
});

describe("legacy initialize", () => {
  it("records the declaration from params and the revision negotiated in the SSE reply", async () => {
    const harness = createHarness();
    const response = await harness.serve(
      post(
        "/mcp",
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: { roots: {}, foo: {} },
            clientInfo: { name: "legacy-client", version: "0.1.0" },
          },
        }),
      ),
    );
    await response.text();
    await harness.settle();

    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const [row] = harness.store.rows();
    expect(row).toMatchObject({
      method: "initialize",
      protocolRevision: "2025-06-18",
      era: "legacy",
      clientInfo: { name: "legacy-client", version: "0.1.0", title: null },
      // Kept, although the SDK strips the unknown `foo` (ADR-0001, evidence 1). It is
      // empty, so reducing its values to their types leaves it as it was.
      capabilities: { roots: {}, foo: {} },
      classification: { kind: "legacy", reason: "initialize" },
      reply: { status: 200, errorCode: null, negotiatedRevision: "2025-06-18" },
    });
  });
});
