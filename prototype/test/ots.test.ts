import { describe, test, expect } from "bun:test";
import { verifyEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";
import { createWhitelistEvent } from "../src/events";

describe("createOTSAttestation", () => {
  test("creates valid kind:1040 referencing the target event", async () => {
    const sk = generateSecretKey();
    const recoverySk = generateSecretKey();
    const whitelist = createWhitelistEvent(sk, getPublicKey(recoverySk));
    const provider = new MockOTSProvider();

    const ots = await createOTSAttestation(whitelist, sk, provider);

    expect(ots.kind).toBe(1040);
    expect(ots.tags).toContainEqual(["e", whitelist.id, ""]);
    expect(ots.tags).toContainEqual(["k", "1776"]);
    expect(ots.content.length).toBeGreaterThan(0);
    expect(verifyEvent(ots)).toBe(true);
  });

  test("mock proof verifies against correct event ID", async () => {
    const provider = new MockOTSProvider();
    const digest = new Uint8Array(32).fill(0xab);
    const proof = await provider.stamp(digest);
    expect(await provider.verify(proof, digest)).toBe(true);
  });

  test("mock proof rejects wrong event ID", async () => {
    const provider = new MockOTSProvider();
    const digest = new Uint8Array(32).fill(0xab);
    const wrongDigest = new Uint8Array(32).fill(0xcd);
    const proof = await provider.stamp(digest);
    expect(await provider.verify(proof, wrongDigest)).toBe(false);
  });
});
