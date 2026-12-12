// Matches a clientInfo name seen by the probe against canimcp's client records
// (issue #2: "List every clientInfo_name that does not match canimcp's
// clientInfo_name or slug, as input for an alias table").
//
// The matching copies canimcp's own rule, so the probe and canimcp agree on
// what "matches" means. Source: blues/canimcp at commit d4cda4c,
// scripts/ingest-conformance.ts, applyConformanceReport: "report.clientInfo_name
// is matched against each client's clientInfo_name, then against its id, then
// against slugify(clientInfo_name) as a fallback". The record shape comes from
// schema/client.schema.json at the same commit: `id` is required and is the
// "stable slug"; `clientInfo_name` is optional.
import { parse } from "yaml";

export type CanimcpClient = { id: string; clientInfo_name?: string };

export type CanimcpMatch = { id: string; via: "clientInfo_name" | "id" | "slug" };

/** Copied from canimcp's slugify (scripts/ingest-conformance.ts, commit d4cda4c). */
export function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * canimcp builds three Maps and looks a name up in that order. A later record
 * with the same key replaces an earlier one in canimcp's Maps, so the last
 * record wins here too.
 */
export function matchClient(name: string, clients: readonly CanimcpClient[]): CanimcpMatch | null {
  const byClientInfoName = new Map<string, CanimcpClient>();
  const byId = new Map<string, CanimcpClient>();
  const bySlug = new Map<string, CanimcpClient>();
  for (const client of clients) {
    if (client.clientInfo_name) byClientInfoName.set(client.clientInfo_name, client);
    byId.set(client.id, client);
    bySlug.set(slugify(client.clientInfo_name ?? client.id), client);
  }
  const exact = byClientInfoName.get(name);
  if (exact) return { id: exact.id, via: "clientInfo_name" };
  const byIdMatch = byId.get(name);
  if (byIdMatch) return { id: byIdMatch.id, via: "id" };
  const bySlugMatch = bySlug.get(slugify(name));
  if (bySlugMatch) return { id: bySlugMatch.id, via: "slug" };
  return null;
}

/** Raised when --canimcp does not point at a canimcp checkout. */
export class CanimcpCheckoutError extends Error {
  override name = "CanimcpCheckoutError";
}

/** Reads the two matching fields from one data/clients/*.yaml file. */
export function parseCanimcpClient(yamlText: string): CanimcpClient | null {
  const value: unknown = parse(yamlText);
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record["id"] !== "string") return null;
  const name = record["clientInfo_name"];
  return {
    id: record["id"],
    ...(typeof name === "string" && { clientInfo_name: name }),
  };
}

/**
 * Loads every client record from a canimcp checkout. Node-only: the imports
 * are dynamic so the pure functions above stay importable in workerd tests.
 */
/**
 * canimcp's loadClientFiles accepts `.yaml` and `.yml`, and keys records by
 * `id` in a Map, so a later file with the same id replaces the earlier one.
 * This keeps the same rule: one record per id, the last one read.
 */
export function latestById(clients: readonly CanimcpClient[]): CanimcpClient[] {
  return [...new Map(clients.map((client) => [client.id, client])).values()];
}

export async function loadCanimcpClients(
  checkout: string,
): Promise<{ clients: CanimcpClient[]; source: string }> {
  const { existsSync, readdirSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const directory = join(checkout, "data", "clients");
  if (!existsSync(directory)) {
    throw new CanimcpCheckoutError(
      `${directory} does not exist; is ${checkout} a canimcp checkout?`,
    );
  }
  const parsed = readdirSync(directory)
    .filter((file) => file.endsWith(".yaml") || file.endsWith(".yml"))
    .sort()
    .map((file) => parseCanimcpClient(readFileSync(join(directory, file), "utf8")))
    .filter((client): client is CanimcpClient => client !== null);
  const clients = latestById(parsed);
  let commit = "an unknown commit";
  try {
    commit = `commit ${execFileSync("git", ["-C", checkout, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim()}`;
  } catch {
    // Not a git checkout; the source line says so.
  }
  return { clients, source: `canimcp data/clients at ${commit}` };
}
