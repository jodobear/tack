// test/verify.test.ts
import { describe, test, expect } from "bun:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";
import { verifyMigration } from "../src/verify";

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
});
