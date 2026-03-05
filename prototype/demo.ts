import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "./src/events";
import { createOTSAttestation, MockOTSProvider } from "./src/ots";
import { verifyMigration } from "./src/verify";
import type { OTSProvider } from "./src/ots";

const useRealOTS = process.argv.includes("--real-ots");

async function main() {
  let provider: OTSProvider;
  if (useRealOTS) {
    const { RealOTSProvider } = await import("./src/ots-real");
    provider = new RealOTSProvider();
    console.log("=== NIP-41 Key Migration Demo (REAL OTS) ===\n");
  } else {
    provider = new MockOTSProvider();
    console.log("=== NIP-41 Key Migration Demo (mock OTS) ===\n");
  }

  // 1. Generate keypairs
  const identitySk = generateSecretKey();
  const identityPubkey = getPublicKey(identitySk);
  const recoverySk = generateSecretKey();
  const recoveryPubkey = getPublicKey(recoverySk);

  console.log("1. Generated keypairs:");
  console.log(`   Identity:  ${identityPubkey}`);
  console.log(`   Recovery:  ${recoveryPubkey}\n`);

  // 2. Create kind:1776 whitelist
  const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
  console.log("2. Created kind:1776 whitelist event:");
  console.log(`   ID:     ${whitelist.id}`);
  console.log(`   Pubkey: ${whitelist.pubkey} (identity)`);
  console.log(`   P-tag:  ${whitelist.tags.find((t) => t[0] === "p")?.[1]} (recovery)\n`);

  // 3. Create kind:1040 OTS attestation
  if (useRealOTS) console.log("   Submitting to OTS calendar servers...");
  const ots = await createOTSAttestation(whitelist, identitySk, provider);
  console.log("3. Created kind:1040 OTS attestation:");
  console.log(`   ID:      ${ots.id}`);
  console.log(`   Attests: ${ots.tags.find((t) => t[0] === "e")?.[1]}`);
  if (useRealOTS) console.log("   Note: proof is PENDING — needs Bitcoin block confirmation to verify");
  console.log();

  // 4. Create kind:1777 migration
  const migration = createMigrationEvent(
    recoverySk,
    identityPubkey,
    whitelist.id,
    ots.id
  );
  console.log("4. Created kind:1777 migration event:");
  console.log(`   ID:        ${migration.id}`);
  console.log(`   Pubkey:    ${migration.pubkey} (recovery, now claiming identity)`);
  console.log(`   Old key:   ${migration.tags.find((t) => t[0] === "p")?.[1]}`);
  console.log(`   Whitelist: ${migration.tags.find((t) => t[0] === "e")?.[1]}`);
  console.log(`   OTS proof: ${migration.tags.find((t) => t[0] === "proof")?.[1]}\n`);

  // 5. Verify
  const result = await verifyMigration(migration, whitelist, ots, provider);
  console.log("5. Verification result:");
  console.log(`   Valid:  ${result.valid}`);
  if (result.reason) console.log(`   Reason: ${result.reason}`);

  console.log("\n=== Full Events (JSON) ===\n");
  console.log("kind:1776 (whitelist):");
  console.log(JSON.stringify(whitelist, null, 2));
  console.log("\nkind:1040 (OTS attestation):");
  console.log(JSON.stringify(ots, null, 2));
  console.log("\nkind:1777 (migration):");
  console.log(JSON.stringify(migration, null, 2));
}

main().catch(console.error);
