import { readRequestBody } from "@modelcontextprotocol/server";
import type { ObservationStore } from "./store.ts";

/** Where a developer deletes their rows (pilot spec, section 6). */
export const FORGET_PATH = "/forget";

/** A deletion request holds one id or one label, so 1 KiB is ample. */
const MAX_FORGET_BYTES = 1024;

const UNUSABLE_BODY =
  "Send a JSON body of at most 1 KiB with either observation_id or reporter_token";

/** One deletion request; the value is `unknown` because a malformed one is answered as a miss. */
type Target = { by: "observation" | "label"; value: unknown };

/** An error reply on this route: plain JSON, because /forget does not speak JSON-RPC. */
export function forgetError(
  status: number,
  error: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json({ error }, { status, headers });
}

/**
 * The command that deletes one observation, for the tool's text. `-i` prints
 * the status, because a successful deletion has no body to show. The URL is
 * quoted because some shells expand the brackets of an IPv6 host. The quoting
 * is for a POSIX shell; Windows cmd.exe does not read single quotes.
 */
export function forgetCommand(forgetUrl: string, observationId: string): string {
  const body = JSON.stringify({ observation_id: observationId });
  return `curl -i '${forgetUrl}' -H 'Content-Type: application/json' -d '${body}'`;
}

/**
 * Answers a request to /forget that passed the rate limiter and the Origin
 * check (probe.ts). Knowing the id or the label is the only authentication.
 *
 * Every miss gets one identical 404, whether the value was unknown, malformed
 * or a label with no rows, so a miss never says why it missed. (A 204 does confirm that the row was
 * there, to someone who already knew its id or label.) No
 * code here compares ids, so there is no comparison to make constant-time: the
 * database looks the value up in an index, and an observation id is a random
 * UUID, which is too large a space to search at the limiter's rate.
 *
 * The Content-Type is not checked: the body either parses as JSON or it does
 * not. Nothing from the request is logged.
 */
export async function answerForget(
  request: Request,
  store: ObservationStore,
  now: Date,
): Promise<Response> {
  if (request.method !== "POST") return forgetError(405, "Method not allowed", { allow: "POST" });
  const target = await targetOf(request);
  if (target === null) return forgetError(400, UNUSABLE_BODY);
  try {
    const deleted = await deleteTarget(target, store, now);
    return deleted > 0
      ? new Response(null, { status: 204 })
      : forgetError(404, "Nothing to delete");
  } catch (error) {
    console.warn(JSON.stringify({ forgetError: (error as Error)?.name ?? "unknown" }));
    return forgetError(500, "Internal error");
  }
}

async function deleteTarget({ by, value }: Target, store: ObservationStore, now: Date) {
  if (typeof value !== "string") return 0;
  return by === "observation" ? store.forgetObservation(value) : store.forgetLabel(value, now);
}

/** What the body asks to delete, or `null` when it is not one deletion request. */
async function targetOf(request: Request): Promise<Target | null> {
  let body: unknown;
  try {
    const read = await readRequestBody(request, MAX_FORGET_BYTES);
    if (read.tooLarge) return null;
    body = JSON.parse(read.text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const id = "observation_id" in body ? { value: body.observation_id } : null;
  const label = "reporter_token" in body ? { value: body.reporter_token } : null;
  // A body naming both is ambiguous, so it deletes neither.
  if (id !== null && label !== null) return null;
  if (id !== null) return { by: "observation", ...id };
  if (label !== null) return { by: "label", ...label };
  return null;
}
