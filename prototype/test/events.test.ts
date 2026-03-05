import { describe, test, expect } from "bun:test";
import { verifyEvent } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

describe("createWhitelistEvent", () => {
  test("creates valid kind:1776 with correct tags", () => {
    const identitySk = generateSecretKey();
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);

    const event = createWhitelistEvent(identitySk, recoveryPubkey);

    expect(event.kind).toBe(1776);
    expect(event.tags).toContainEqual(["p", recoveryPubkey]);
    expect(event.tags).toContainEqual(["alt", "pubkey whitelisting event"]);
    expect(event.pubkey).toBe(getPublicKey(identitySk));
    expect(verifyEvent(event)).toBe(true);
  });
});

describe("createMigrationEvent", () => {
  test("creates valid kind:1777 with correct tags", () => {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();

    const whitelist = createWhitelistEvent(identitySk, getPublicKey(recoverySk));
    const otsEventId = "a".repeat(64); // fake OTS event ID

    const migration = createMigrationEvent(
      recoverySk,
      identityPubkey,
      whitelist.id,
      otsEventId
    );

    expect(migration.kind).toBe(1777);
    expect(migration.pubkey).toBe(getPublicKey(recoverySk));
    expect(migration.tags).toContainEqual(["p", identityPubkey]);
    expect(migration.tags).toContainEqual(["e", whitelist.id]);
    expect(migration.tags).toContainEqual(["proof", otsEventId]);
    expect(migration.tags).toContainEqual(["alt", "pubkey migration event"]);
    expect(verifyEvent(migration)).toBe(true);
  });
});
