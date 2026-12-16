import { describe, expect, it } from "vite-plus/test";
import { mintSessionId, readSessionId, sessionKeyOf } from "../src/session-id.ts";
import { SESSION_KEY } from "./helpers.ts";

const MINTED_FORM = /^([0-9a-f]{32})\.[0-9a-f]{64}$/;

async function key(secret: string = SESSION_KEY): Promise<CryptoKey> {
  const imported = await sessionKeyOf(secret);
  if (imported === null) throw new Error("expected a key");
  return imported;
}

describe("session key", () => {
  it("is made from a secret of at least 32 characters", async () => {
    expect(await sessionKeyOf("k".repeat(32))).not.toBeNull();
  });

  it.each([
    ["a secret of 31 characters", "k".repeat(31)],
    ["an empty secret", ""],
    ["a missing secret", undefined],
    ["a secret that is not a string", 12345],
  ])("is not made from %s", async (_name, secret) => {
    expect(await sessionKeyOf(secret)).toBeNull();
  });
});

describe("minted session ids", () => {
  it("are a random part and its signature, and the random part is the encounter id", async () => {
    const minted = await mintSessionId(await key());
    const match = MINTED_FORM.exec(minted.header);
    expect(match?.[1]).toBe(minted.encounterId);
  });

  it("are different every time", async () => {
    const signingKey = await key();
    const first = await mintSessionId(signingKey);
    const second = await mintSessionId(signingKey);
    expect(second.header).not.toBe(first.header);
    expect(second.encounterId).not.toBe(first.encounterId);
  });

  it("are read back as minted, with their encounter id", async () => {
    const signingKey = await key();
    const minted = await mintSessionId(signingKey);
    expect(await readSessionId(minted.header, signingKey)).toEqual({
      fact: "minted",
      encounterId: minted.encounterId,
    });
  });
});

describe("reading a session id", () => {
  it("is absent when the header is", async () => {
    expect(await readSessionId(null, await key())).toEqual({ fact: "absent", encounterId: null });
  });

  it("is foreign when another key signed it", async () => {
    const minted = await mintSessionId(await key("x".repeat(40)));
    expect(await readSessionId(minted.header, await key())).toEqual({
      fact: "foreign",
      encounterId: null,
    });
  });

  it("is foreign when the probe has no key to check it with", async () => {
    const minted = await mintSessionId(await key());
    expect(await readSessionId(minted.header, null)).toEqual({
      fact: "foreign",
      encounterId: null,
    });
  });

  it("is foreign when the random part was changed but the signature kept", async () => {
    const signingKey = await key();
    const minted = await mintSessionId(signingKey);
    const changed = `${"0".repeat(32)}${minted.header.slice(32)}`;
    expect((await readSessionId(changed, signingKey)).fact).toBe("foreign");
  });

  it.each([
    ["an id another server chose", "abc123"],
    ["an empty value", ""],
    ["the minted form with no valid signature", `${"a".repeat(32)}.${"b".repeat(64)}`],
    ["uppercase hex", `${"A".repeat(32)}.${"B".repeat(64)}`],
    ["a minted id with text around it", "x"],
  ])("is foreign for %s", async (_name, header) => {
    expect(await readSessionId(header, await key())).toEqual({
      fact: "foreign",
      encounterId: null,
    });
  });

  it("is foreign for a minted id with a character added", async () => {
    const signingKey = await key();
    const minted = await mintSessionId(signingKey);
    expect((await readSessionId(`${minted.header}0`, signingKey)).fact).toBe("foreign");
    expect((await readSessionId(` ${minted.header}`, signingKey)).fact).toBe("foreign");
  });
});
