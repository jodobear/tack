// test/client/scenarios.test.ts
import { describe, expect, test } from "bun:test";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { EventInterpreter } from "../../src/client/interpreter";
import { IdentityStore } from "../../src/client/state";
import { createMigrationEvent, createWhitelistEvent } from "../../src/events";
import { createOTSAttestation, MockOTSProvider } from "../../src/ots";

/** Helper: publish profile */
function publishProfile(interpreter: EventInterpreter, sk: Uint8Array, name: string) {
  interpreter.handleEvent(
    finalizeEvent(
      {
        kind: 0,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: JSON.stringify({ name }),
      },
      sk,
    ),
  );
}

/** Helper: publish note */
function publishNote(interpreter: EventInterpreter, sk: Uint8Array, content: string) {
  return interpreter.handleEvent(
    finalizeEvent(
      {
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content,
      },
      sk,
    ),
  );
}

describe("NIP-41 Scenarios", () => {
  // Scenario 1 + 5 + 7: Happy path whitelist → migration → dispute expires
  test("Scenario 1/5/7: full happy path migration lifecycle", async () => {
    const store = new IdentityStore(100);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    publishProfile(interpreter, identitySk, "Chuck");
    publishNote(interpreter, identitySk, "GM");

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots);
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration);

    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("pending");

    store.markOtsVerified(identityPubkey, whitelist.id); // PR#829: OTS verified
    await new Promise((r) => setTimeout(r, 150));
    const accepted = store.tick();
    expect(accepted).toContain(identityPubkey);
    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("accepted");
    expect(store.resolveIdentity(recoveryPubkey)).toBe(identityPubkey);
  });

  // Scenario 4: Successor is a stranger before migration
  test("Scenario 4: recovery key is a separate identity before migration", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);

    publishProfile(interpreter, identitySk, "Chuck");
    publishProfile(interpreter, recoverySk, "Not-Chuck");

    const noteLog = publishNote(interpreter, recoverySk, "GM! It's me Chuck");
    expect(noteLog).toContain("Not-Chuck");
    expect(noteLog).not.toContain("via migration");
    expect(store.resolveIdentity(recoveryPubkey)).toBe(recoveryPubkey);
  });

  // Scenario 6: Successor publishes as old identity after acceptance
  test("Scenario 6: successor posts as old identity after migration accepted", async () => {
    const store = new IdentityStore(100);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    publishProfile(interpreter, identitySk, "Chuck");

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots);
    interpreter.handleEvent(createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id));

    store.markOtsVerified(identityPubkey, whitelist.id); // PR#829: OTS verified
    await new Promise((r) => setTimeout(r, 150));
    store.tick();

    // Now recovery key posts — should resolve to Chuck
    const noteLog = publishNote(interpreter, recoverySk, "I'm back! Key rotated.");
    expect(noteLog).toContain("Chuck");
    expect(noteLog).toContain("migration");
  });

  // Scenario 8: Attacker with compromised key, competing migration, resolved by OTS
  test("Scenario 8: attacker competing migration resolved by earlier OTS", async () => {
    const store = new IdentityStore(100);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const evilSk = generateSecretKey();
    const evilPubkey = getPublicKey(evilSk);

    publishProfile(interpreter, identitySk, "Chuck");

    // Legitimate whitelist at T₁=1000
    const providerEarly = new MockOTSProvider(1000);
    const wl1 = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(wl1);
    const ots1 = await createOTSAttestation(wl1, identitySk, providerEarly, "wss://relay.example.com");
    interpreter.handleEvent(ots1);

    // Attacker whitelist at T₂=2000 (later — attacker compromised key after)
    const providerLate = new MockOTSProvider(2000);
    const wl2 = createWhitelistEvent(identitySk, evilPubkey);
    interpreter.handleEvent(wl2);
    const ots2 = await createOTSAttestation(wl2, identitySk, providerLate, "wss://relay.example.com");
    interpreter.handleEvent(ots2);

    // Attacker migrates first
    interpreter.handleEvent(createMigrationEvent(evilSk, identityPubkey, wl2.id, ots2.id));
    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("pending");

    // Legitimate owner responds
    interpreter.handleEvent(createMigrationEvent(recoverySk, identityPubkey, wl1.id, ots1.id));
    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("competing");

    // Resolve by OTS: wl1 has earlier timestamp
    store.resolveCompeting(identityPubkey, wl1.id);
    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("pending");
    expect(store.getIdentity(identityPubkey)?.migrations[0].newPubkey).toBe(recoveryPubkey);

    // After dispute
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity(recoveryPubkey)).toBe(identityPubkey);
    expect(store.resolveIdentity(evilPubkey)).toBe(evilPubkey); // attacker not linked
  });

  // Scenario 3 + 12 boundary: migration without whitelist is rejected
  test("Scenario 3: migration without whitelist is rejected", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const attackerSk = generateSecretKey();

    // No whitelist published — attacker tries migration → dropped (D6)
    const migration = createMigrationEvent(attackerSk, identityPubkey, "fake", "fake");
    const log = interpreter.handleEvent(migration);
    expect(log).toContain("DROPPED");
    expect(store.getIdentity(identityPubkey)?.migrationStatus ?? "none").toBe("none");
  });

  // Scenario 10: withholding attack defense
  test("Scenario 10: withholding attack — first-seen time prevents instant acceptance", async () => {
    const store = new IdentityStore(42_000); // 42 seconds
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots);

    // Even with an old created_at, migration just arrived now
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration);
    // Immediate tick should NOT accept — first-seen is now, not 21s ago
    const accepted = store.tick();
    expect(accepted).toHaveLength(0);
    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("pending");
  });

  // Scenario 12: recovery key compromised — attacker with actual whitelisted key wins
  test("Scenario 12: attacker with whitelisted recovery key wins (limitation)", async () => {
    const store = new IdentityStore(100);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey(); // attacker has this key too
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots);

    // Attacker signs migration with the actual recovery key
    interpreter.handleEvent(createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id));

    store.markOtsVerified(identityPubkey, whitelist.id); // PR#829: OTS verified
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    // Migration accepted — we can't distinguish attacker from real owner here
    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("accepted");
  });

  // Scenario 13: OTS never confirms — whitelist rejected, no migration possible (D1)
  test("Scenario 13: whitelist without OTS is rejected — migration fails", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);

    // Publish whitelist WITHOUT its kind:1040 OTS attestation
    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    // Whitelist is in pendingWhitelists, not in the store
    expect(store.getIdentity(identityPubkey)?.whitelists ?? []).toHaveLength(0);

    // Migration referencing the un-OTS'd whitelist should be dropped (D6)
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, "nonexistent");
    const log = interpreter.handleEvent(migration);
    expect(log).toContain("DROPPED");
    expect(store.getIdentity(identityPubkey)?.migrationStatus ?? "none").toBe("none");
  });

  // D8: Migration deduplication by claim (newPubkey + whitelistEventId), not event ID
  test("D8: duplicate migration claim is deduplicated", async () => {
    const store = new IdentityStore(100);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots);

    // Same logical claim published twice (different event IDs but same newPubkey + whitelistEventId)
    const migration1 = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration1);
    const migration2 = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration2);
    // migration1.id !== migration2.id (different created_at) but same claim → deduplicated
    expect(store.getIdentity(identityPubkey)?.migrations).toHaveLength(1);
    expect(store.getIdentity(identityPubkey)?.migrationStatus).toBe("pending");
  });

  // Scenario 14: chain migration A → B → C
  test("Scenario 14: chain migration A → B → C", async () => {
    const store = new IdentityStore(100);
    const interpreter = new EventInterpreter(store);
    const skA = generateSecretKey();
    const pkA = getPublicKey(skA);
    const skB = generateSecretKey();
    const pkB = getPublicKey(skB);
    const skC = generateSecretKey();
    const pkC = getPublicKey(skC);
    const provider = new MockOTSProvider(1000);

    publishProfile(interpreter, skA, "Chuck");

    // A whitelists B
    const wl1 = createWhitelistEvent(skA, pkB);
    interpreter.handleEvent(wl1);
    const ots1 = await createOTSAttestation(wl1, skA, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots1);
    interpreter.handleEvent(createMigrationEvent(skB, pkA, wl1.id, ots1.id));

    store.markOtsVerified(pkA, wl1.id); // PR#829: OTS verified
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity(pkB)).toBe(pkA);

    // B whitelists C
    const wl2 = createWhitelistEvent(skB, pkC);
    interpreter.handleEvent(wl2);
    const ots2 = await createOTSAttestation(wl2, skB, provider, "wss://relay.example.com");
    interpreter.handleEvent(ots2);
    interpreter.handleEvent(createMigrationEvent(skC, pkB, wl2.id, ots2.id));

    store.markOtsVerified(pkB, wl2.id); // PR#829: OTS verified
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    // Full chain resolution: C → B → A
    expect(store.resolveIdentity(pkC)).toBe(pkA);

    // C posts as Chuck
    const log = publishNote(interpreter, skC, "Still Chuck, third key now");
    expect(log).toContain("Chuck");
    expect(log).toContain("migration");
  });
});
