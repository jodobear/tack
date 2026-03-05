// prepare-demo.ts
// Run this days before the demo to generate keypairs, whitelist events, and OTS proofs.
// The OTS proofs start as PENDING and need Bitcoin confirmation via upgrade-demo.ts.

import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { npubEncode, nsecEncode } from "nostr-tools/nip19";
import { createWhitelistEvent } from "./src/events";
import { RealOTSProvider } from "./src/ots-real";
import { hexToBytes } from "nostr-tools/utils";
import { writeFileSync, existsSync } from "fs";

const OUTPUT_FILE = "demo-prepared.json";

async function main() {
  if (existsSync(OUTPUT_FILE)) {
    console.error(`Error: ${OUTPUT_FILE} already exists.`);
    console.error("Delete it first if you want to regenerate.");
    process.exit(1);
  }

  console.log("=== NIP-41 Demo Preparation ===\n");

  // Generate 3 keypairs
  const identitySk = generateSecretKey();
  const identityPubkey = getPublicKey(identitySk);
  const recoverySk = generateSecretKey();
  const recoveryPubkey = getPublicKey(recoverySk);
  const evilSk = generateSecretKey();
  const evilPubkey = getPublicKey(evilSk);

  console.log("1. Generated keypairs:");
  console.log(`   Chuck (identity):  ${npubEncode(identityPubkey)}`);
  console.log(`   Not-Chuck (recovery): ${npubEncode(recoveryPubkey)}`);
  console.log(`   Evil-Chuck (attacker): ${npubEncode(evilPubkey)}`);

  const otsProvider = new RealOTSProvider();

  // Create legitimate whitelist: Chuck → Not-Chuck
  console.log("\n2. Creating legitimate whitelist (Chuck → Not-Chuck)...");
  const legitimateWhitelist = createWhitelistEvent(identitySk, recoveryPubkey);
  console.log(`   Whitelist event ID: ${legitimateWhitelist.id}`);

  console.log("   Submitting to OTS calendar servers...");
  const legitimateDigest = hexToBytes(legitimateWhitelist.id);
  const legitimateProof = await otsProvider.stamp(legitimateDigest);
  const legitimateProofBase64 = Buffer.from(legitimateProof).toString("base64");
  console.log("   OTS proof: PENDING (needs Bitcoin confirmation)");
  console.log("   kind:1040 event will be created after Bitcoin confirmation.");

  // Wait 2 seconds to ensure distinct timestamps
  console.log("\n   Waiting 2 seconds for timestamp separation...");
  await new Promise((r) => setTimeout(r, 2000));

  // Create attacker whitelist: Chuck → Evil-Chuck (signed with compromised identitySk)
  console.log("\n3. Creating attacker whitelist (Chuck → Evil-Chuck)...");
  const attackerWhitelist = createWhitelistEvent(identitySk, evilPubkey);
  console.log(`   Whitelist event ID: ${attackerWhitelist.id}`);

  console.log("   Submitting to OTS calendar servers...");
  const attackerDigest = hexToBytes(attackerWhitelist.id);
  const attackerProof = await otsProvider.stamp(attackerDigest);
  const attackerProofBase64 = Buffer.from(attackerProof).toString("base64");
  console.log("   OTS proof: PENDING (needs Bitcoin confirmation)");
  console.log("   kind:1040 event will be created after Bitcoin confirmation.");

  // Save everything
  const prepared = {
    version: 1,
    preparedAt: new Date().toISOString(),
    otsStatus: "pending",
    keys: {
      identity: {
        sk: Buffer.from(identitySk).toString("hex"),
        pubkey: identityPubkey,
        npub: npubEncode(identityPubkey),
        nsec: nsecEncode(identitySk),
      },
      recovery: {
        sk: Buffer.from(recoverySk).toString("hex"),
        pubkey: recoveryPubkey,
        npub: npubEncode(recoveryPubkey),
        nsec: nsecEncode(recoverySk),
      },
      evil: {
        sk: Buffer.from(evilSk).toString("hex"),
        pubkey: evilPubkey,
        npub: npubEncode(evilPubkey),
        nsec: nsecEncode(evilSk),
      },
    },
    legitimateWhitelist: {
      event: legitimateWhitelist,
      // Raw OTS proof bytes (base64). Starts as pending calendar proof.
      // upgrade-demo.ts upgrades to Bitcoin-confirmed, then creates kind:1040 event.
      otsProofBase64: legitimateProofBase64,
      otsEvent: null as any, // Created by upgrade-demo.ts after Bitcoin confirmation
      bitcoinBlock: null as number | null,
      bitcoinTimestamp: null as string | null,
      mempoolLink: null as string | null,
    },
    attackerWhitelist: {
      event: attackerWhitelist,
      otsProofBase64: attackerProofBase64,
      otsEvent: null as any, // Created by upgrade-demo.ts after Bitcoin confirmation
      bitcoinBlock: null as number | null,
      bitcoinTimestamp: null as string | null,
      mempoolLink: null as string | null,
    },
  };

  writeFileSync(OUTPUT_FILE, JSON.stringify(prepared, null, 2));
  console.log(`\n4. Saved to ${OUTPUT_FILE}`);

  console.log("\n=== Next Steps ===\n");
  console.log("   Wait for Bitcoin confirmation (typically 1-2 hours), then run:");
  console.log("   bun run upgrade-demo");
  console.log("");
  console.log("   Or poll automatically:");
  console.log("   bun run upgrade-demo -- --poll");
}

main().catch(console.error);
