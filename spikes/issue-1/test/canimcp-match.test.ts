import { describe, expect, it } from "vitest";
import {
  latestById,
  matchClient,
  parseCanimcpClient,
  slugify,
  type CanimcpClient,
} from "../scripts/canimcp-match.ts";
import { groupSequences, parseFieldLog, renderMarkdown } from "../scripts/field-summary.ts";
import fixture from "./fixtures/field-log-sample.log?raw";

// Invented records shaped like canimcp's data/clients/*.yaml (schema/client.schema.json:
// `id` is required, `clientInfo_name` is optional). They are test data, not canimcp's data.
const clients: CanimcpClient[] = [
  { id: "fixture-legacy", clientInfo_name: "fixture-legacy-client" },
  { id: "fixture-modern-client" },
  { id: "fixture-fallback", clientInfo_name: "Fixture Fallback Client" },
];

describe("slugify", () => {
  // Same cases canimcp's slugify (scripts/ingest-conformance.ts) produces.
  it("lowercases, replaces runs of other characters with a dash, and trims dashes", () => {
    expect(slugify("  Fixture Fallback Client ")).toBe("fixture-fallback-client");
    expect(slugify("@scope/name")).toBe("scope-name");
    expect(slugify("a.b_c-d")).toBe("a.b_c-d");
  });
});

describe("matchClient", () => {
  it("matches an exact clientInfo_name first", () => {
    expect(matchClient("fixture-legacy-client", clients)).toEqual({
      id: "fixture-legacy",
      via: "clientInfo_name",
    });
  });

  it("then matches an id", () => {
    expect(matchClient("fixture-modern-client", clients)).toEqual({
      id: "fixture-modern-client",
      via: "id",
    });
  });

  it("then falls back to the slug of the clientInfo_name, or of the id when there is none", () => {
    expect(matchClient("fixture-fallback-client", clients)).toEqual({
      id: "fixture-fallback",
      via: "slug",
    });
  });

  it("is case-sensitive for clientInfo_name and id, as canimcp's Map lookups are", () => {
    // The slug key is built from clientInfo_name when a record has one, so the
    // upper-case name reaches the record only through the slug fallback.
    expect(matchClient("FIXTURE-LEGACY-CLIENT", clients)).toEqual({
      id: "fixture-legacy",
      via: "slug",
    });
    expect(matchClient("FIXTURE-LEGACY", clients)).toBeNull();
  });

  it("returns null when nothing matches", () => {
    expect(matchClient("fixture-browser-client", clients)).toBeNull();
  });
});

describe("latestById", () => {
  it("keeps one record per id, the last one read, as canimcp's Map keyed by id does", () => {
    const result = latestById([
      { id: "a", clientInfo_name: "first" },
      { id: "b" },
      { id: "a", clientInfo_name: "second" },
    ]);
    expect(result).toEqual([{ id: "a", clientInfo_name: "second" }, { id: "b" }]);
  });
});

describe("parseCanimcpClient", () => {
  it("reads id and clientInfo_name from a client YAML file", () => {
    const yamlText = [
      "# comment",
      "id: fixture-legacy",
      "title: Fixture",
      "url: https://example.invalid/",
      'clientInfo_name: "@fixture/legacy"',
      "support:",
      "  tools.call:",
      "    status: yes",
    ].join("\n");
    expect(parseCanimcpClient(yamlText)).toEqual({
      id: "fixture-legacy",
      clientInfo_name: "@fixture/legacy",
    });
  });

  it("leaves clientInfo_name out when the file has none", () => {
    expect(
      parseCanimcpClient("id: fixture-only-id\ntitle: X\nurl: https://example.invalid/\n"),
    ).toEqual({
      id: "fixture-only-id",
    });
  });

  it("returns null for a file without a string id", () => {
    expect(parseCanimcpClient("title: X\n")).toBeNull();
  });
});

describe("renderMarkdown with canimcp clients", () => {
  const markdown = renderMarkdown(groupSequences(parseFieldLog(fixture)), {
    clients,
    source: "canimcp at fixture",
  });

  it("states which canimcp data the names were compared against", () => {
    expect(markdown).toContain("Compared against canimcp at fixture (3 clients).");
  });

  it("shows how each seen name matched", () => {
    expect(markdown).toContain("| fixture-legacy-client | fixture-legacy | clientInfo_name |");
    expect(markdown).toContain("| fixture-modern-client | fixture-modern-client | id |");
    expect(markdown).toContain("| fixture-fallback-client | fixture-fallback | slug |");
    expect(markdown).toContain("| fixture-browser-client | absent | no match |");
  });

  it("lists only names that match nothing as needing an alias, and slug-only matches apart", () => {
    const start = markdown.indexOf("## Names that need an alias");
    const slugStart = markdown.indexOf("## Names matched only by slug");
    const needAlias = markdown.slice(start, slugStart);
    expect(needAlias).toContain("- fixture-browser-client (no match)");
    expect(needAlias).not.toContain("fixture-fallback-client");
    expect(needAlias).not.toContain("- fixture-legacy-client");
    expect(needAlias).not.toContain("- fixture-modern-client");
    expect(markdown.slice(slugStart)).toContain(
      "- fixture-fallback-client (matches fixture-fallback by slug)",
    );
  });

  it("keeps the plain name list when no canimcp data is given", () => {
    const plain = renderMarkdown(groupSequences(parseFieldLog(fixture)));
    expect(plain).toContain("- fixture-legacy-client");
    expect(plain).not.toContain("## Names that need an alias");
  });
});
