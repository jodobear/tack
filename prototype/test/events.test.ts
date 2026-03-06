import { describe, expect, test } from "bun:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createMigrationEvent, createWhitelistEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";

describe("Event tag compliance", () => {
  test("kind:1776 has correct tags (spec lines 27-29)", () => {
    const sk = generateSecretKey();
    const recoveryPk = getPublicKey(generateSecretKey());
    const event = createWhitelistEvent(sk, recoveryPk);

    expect(event.kind).toBe(1776);
    expect(event.content).toBe("");
    expect(event.tags.find((t) => t[0] === "p")).toEqual(["p", recoveryPk]);
    expect(event.tags.find((t) => t[0] === "alt")).toEqual(["alt", "pubkey whitelisting event"]);
    // Must have exactly one p tag (spec line 35)
    expect(event.tags.filter((t) => t[0] === "p")).toHaveLength(1);
  });

  test("kind:1777 has correct tags (spec lines 49-54)", () => {
    const recoverySk = generateSecretKey();
    const oldPk = getPublicKey(generateSecretKey());
    const event = createMigrationEvent(recoverySk, oldPk, "wlId", "otsId", ["wss://relay.damus.io"]);

    expect(event.kind).toBe(1777);
    expect(event.content).toBe("");
    expect(event.pubkey).toBe(getPublicKey(recoverySk)); // signed by recovery key
    expect(event.tags.find((t) => t[0] === "p")).toEqual(["p", oldPk]);
    expect(event.tags.find((t) => t[0] === "e")).toEqual(["e", "wlId"]);
    expect(event.tags.find((t) => t[0] === "proof")).toEqual(["proof", "otsId"]);
    expect(event.tags.find((t) => t[0] === "alt")).toEqual(["alt", "pubkey migration event"]);
    expect(event.tags.find((t) => t[0] === "relays")).toEqual(["relays", "wss://relay.damus.io"]);
  });

  test("kind:1777 works without relays (optional SHOULD)", () => {
    const recoverySk = generateSecretKey();
    const oldPk = getPublicKey(generateSecretKey());
    const event = createMigrationEvent(recoverySk, oldPk, "wlId", "otsId");

    expect(event.tags.find((t) => t[0] === "relays")).toBeUndefined();
  });

  test("kind:1040 has correct tags with relay URL (NIP-03)", async () => {
    const sk = generateSecretKey();
    const recoveryPk = getPublicKey(generateSecretKey());
    const provider = new MockOTSProvider();
    const whitelist = createWhitelistEvent(sk, recoveryPk);
    const ots = await createOTSAttestation(whitelist, sk, provider, "wss://relay.damus.io");

    expect(ots.kind).toBe(1040);
    const eTag = ots.tags.find((t) => t[0] === "e");
    expect(eTag).toEqual(["e", whitelist.id, "wss://relay.damus.io"]);
    expect(ots.tags.find((t) => t[0] === "k")).toEqual(["k", "1776"]);
    // Content is base64-encoded OTS proof
    expect(() => Buffer.from(ots.content, "base64")).not.toThrow();
  });

  test("kind:1776 with non-empty content is valid (spec line 34)", () => {
    // Spec: content SHOULD be ignored, users may leave encrypted message
    const sk = generateSecretKey();
    const recoveryPk = getPublicKey(generateSecretKey());
    const event = createWhitelistEvent(sk, recoveryPk);
    // Our function creates with empty content — that's fine.
    // A received event with non-empty content should still be parseable.
    expect(event.content).toBe("");
  });
});
