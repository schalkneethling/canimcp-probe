import type { SessionIdFact } from "./observation.ts";

/** What the probe learned from an Mcp-Session-Id header. */
export type SessionReading = { fact: SessionIdFact; encounterId: string | null };

/** A minted id: the header value to send, and the encounter id it carries. */
export type MintedSessionId = { header: string; encounterId: string };

/** Shorter secrets are refused, so a placeholder value cannot sign ids by accident. */
const MIN_SECRET_LENGTH = 32;
const RANDOM_BYTES = 16;
/** The random part in hex, a dot, and the full HMAC-SHA-256 signature in hex. */
const MINTED_FORM = /^([0-9a-f]{32})\.([0-9a-f]{64})$/;
/** Signed together with the random part, so a signature made for anything else never verifies here. */
const PURPOSE = "canimcp-probe session id v1:";

const encoder = new TextEncoder();

/**
 * The HMAC key the probe signs its session ids with, from the SESSION_ID_KEY
 * secret. `null` when the secret is missing or shorter than 32 characters:
 * the probe then mints no ids and treats every id it is sent as foreign.
 */
export async function sessionKeyOf(secret: unknown): Promise<CryptoKey | null> {
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH) return null;
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * A new session id: 16 random bytes and their signature. The probe can later
 * tell it minted the id by checking the signature, with no lookup, which is
 * what issue #6 asks for. The random part is the encounter id.
 */
export async function mintSessionId(key: CryptoKey): Promise<MintedSessionId> {
  const encounterId = hex(crypto.getRandomValues(new Uint8Array(RANDOM_BYTES)));
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(PURPOSE + encounterId));
  return { header: `${encounterId}.${hex(new Uint8Array(signature))}`, encounterId };
}

/**
 * Whether a request's Mcp-Session-Id was absent, minted by the probe, or
 * anything else. Only a minted id yields an encounter id; any other value is
 * reported as `foreign` and dropped, because the pilot spec never records a
 * session id the probe did not mint. `crypto.subtle.verify` compares the
 * signature in constant time.
 */
export async function readSessionId(
  header: string | null,
  key: CryptoKey | null,
): Promise<SessionReading> {
  if (header === null) return { fact: "absent", encounterId: null };
  const match = MINTED_FORM.exec(header);
  const encounterId = match?.[1];
  const signature = match?.[2];
  if (key === null || encounterId === undefined || signature === undefined) {
    return { fact: "foreign", encounterId: null };
  }
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    bytesOf(signature),
    encoder.encode(PURPOSE + encounterId),
  );
  return valid ? { fact: "minted", encounterId } : { fact: "foreign", encounterId: null };
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Bytes from lowercase hex that MINTED_FORM has already checked. */
function bytesOf(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
