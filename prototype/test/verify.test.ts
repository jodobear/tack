// test/verify.test.ts
import { describe, test, expect } from "bun:test";
import { generateSecretKey, getPublicKey, verifiedSymbol } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";
import { verifyMigration, resolveCompetingMigrations } from "../src/verify";

describe("verifyMigration", () => {
  async function setupValidMigration() {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    const migration = createMigrationEvent(
      recoverySk,
      identityPubkey,
      whitelist.id,
      ots.id
    );

    return { whitelist, ots, migration, provider, identitySk, recoverySk };
  }

  test("happy path: valid migration chain passes", async () => {
    const { migration, whitelist, ots, provider } = await setupValidMigration();
    const result = await verifyMigration(migration, whitelist, ots, provider);
    expect(result.valid).toBe(true);
  });

  test("rejects migration signed by non-whitelisted key", async () => {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const attackerSk = generateSecretKey();
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(
      identitySk,
      getPublicKey(recoverySk)
    );
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    // Attacker signs migration with their own key (not whitelisted)
    const migration = createMigrationEvent(
      attackerSk,
      identityPubkey,
      whitelist.id,
      ots.id
    );

    const result = await verifyMigration(migration, whitelist, ots, provider);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("whitelisted");
  });

  test("rejects tampered event (modified content)", async () => {
    const { migration, whitelist, ots, provider } = await setupValidMigration();
    // Tamper with the whitelist event content.
    // Must delete the verifiedSymbol cache so verifyEvent actually re-checks.
    const tampered = { ...whitelist, content: "tampered" };
    delete (tampered as any)[verifiedSymbol];
    const result = await verifyMigration(
      migration,
      tampered as any,
      ots,
      provider
    );
    expect(result.valid).toBe(false);
  });
});

describe("resolveCompetingMigrations", () => {
  test("earlier OTS timestamp wins", async () => {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);

    // First whitelist (earlier timestamp)
    const recovery1Sk = generateSecretKey();
    const provider1 = new MockOTSProvider(1000);
    const whitelist1 = createWhitelistEvent(
      identitySk,
      getPublicKey(recovery1Sk)
    );
    const ots1 = await createOTSAttestation(whitelist1, identitySk, provider1);
    const migration1 = createMigrationEvent(
      recovery1Sk,
      identityPubkey,
      whitelist1.id,
      ots1.id
    );

    // Second whitelist (later timestamp)
    const recovery2Sk = generateSecretKey();
    const provider2 = new MockOTSProvider(2000);
    const whitelist2 = createWhitelistEvent(
      identitySk,
      getPublicKey(recovery2Sk)
    );
    const ots2 = await createOTSAttestation(whitelist2, identitySk, provider2);
    const migration2 = createMigrationEvent(
      recovery2Sk,
      identityPubkey,
      whitelist2.id,
      ots2.id
    );

    // Use a fresh provider for verification (it can verify both mock formats)
    const resolver = new MockOTSProvider();
    const winner = await resolveCompetingMigrations(
      [
        { migration: migration2, whitelist: whitelist2, ots: ots2 },
        { migration: migration1, whitelist: whitelist1, ots: ots1 },
      ],
      resolver
    );

    expect(winner).not.toBeNull();
    expect(winner!.whitelist.id).toBe(whitelist1.id);
  });
});
