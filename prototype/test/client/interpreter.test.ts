// test/client/interpreter.test.ts
import { describe, expect, test } from "bun:test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { EventInterpreter } from "../../src/client/interpreter";
import { IdentityStore } from "../../src/client/state";
import { createMigrationEvent, createWhitelistEvent } from "../../src/events";
import { createOTSAttestation, MockOTSProvider } from "../../src/ots";

describe("EventInterpreter", () => {
  test("interprets kind:0 profile event", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent(
      {
        kind: 0,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: JSON.stringify({ name: "Chuck" }),
      },
      sk,
    );

    const log = interpreter.handleEvent(event);
    expect(store.getIdentity(getPublicKey(sk))?.name).toBe("Chuck");
    expect(log).toContain("Chuck");
  });

  test("interprets kind:1 note", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent(
      {
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: "GM",
      },
      sk,
    );

    const log = interpreter.handleEvent(event);
    expect(log).toContain("GM");
  });

  test("interprets kind:1776 + kind:1040 + kind:1777 chain", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);

    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots);

    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    const log = interpreter.handleEvent(migration);

    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("pending");
    expect(log).toContain("MIGRATION");
  });

  test("handles OTS arriving before whitelist (out of order)", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");

    // OTS first, then whitelist
    interpreter.handleEvent(ots);
    interpreter.handleEvent(whitelist);

    expect(store.getIdentity(identityPubkey)?.whitelists).toHaveLength(1);
  });

  test("D6: migration without registered whitelist+OTS is dropped", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);

    // Migration arrives FIRST — before whitelist and OTS → dropped
    const log1 = interpreter.handleEvent(migration);
    expect(log1).toContain("DROPPED");
    expect(store.getIdentity(identityPubkey)?.migrationStatus ?? "none").toBe("none");
  });

  test("detects competing migrations", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const evilSk = generateSecretKey();
    const evilPubkey = getPublicKey(evilSk);
    const provider = new MockOTSProvider();

    // Legitimate whitelist
    const wl1 = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(wl1);
    const ots1 = await createOTSAttestation(wl1, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots1);

    // Attacker whitelist (signed with same identitySk — compromised)
    const wl2 = createWhitelistEvent(identitySk, evilPubkey);
    interpreter.handleEvent(wl2);
    const ots2 = await createOTSAttestation(wl2, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots2);

    // Evil migration first
    const mig1 = createMigrationEvent(evilSk, identityPubkey, wl2.id, ots2.id);
    interpreter.handleEvent(mig1);

    // Legitimate migration
    const mig2 = createMigrationEvent(recoverySk, identityPubkey, wl1.id, ots1.id);
    const log = interpreter.handleEvent(mig2);

    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("competing");
    expect(log).toContain("COMPETING");
  });

  test("kind:0 with invalid JSON content is handled gracefully", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent(
      { kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [], content: "not json" },
      sk,
    );

    const log = interpreter.handleEvent(event);
    expect(log).toContain("invalid JSON");
  });

  test("kind:1776 without p tag is handled gracefully", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent({ kind: 1776, created_at: Math.floor(Date.now() / 1000), tags: [], content: "" }, sk);

    const log = interpreter.handleEvent(event);
    expect(log).toContain("invalid");
  });

  test("kind:1040 without e tag is handled gracefully", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent({ kind: 1040, created_at: Math.floor(Date.now() / 1000), tags: [], content: "" }, sk);

    const log = interpreter.handleEvent(event);
    expect(log).toContain("invalid");
  });

  test("kind:1777 with missing tags is handled gracefully", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent(
      { kind: 1777, created_at: Math.floor(Date.now() / 1000), tags: [["p", "abc"]], content: "" },
      sk,
    );

    const log = interpreter.handleEvent(event);
    expect(log).toContain("invalid");
  });
});
