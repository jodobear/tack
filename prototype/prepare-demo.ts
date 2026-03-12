// prepare-demo.ts
// Run this days before the demo to generate keypairs, whitelist events, and OTS proofs.
// The OTS proofs start as PENDING and need Bitcoin confirmation via upgrade-demo.ts.
//
// Usage:
//   bun run prepare-demo            # prepare 1 demo set
//   bun run prepare-demo -- 5       # prepare 5 demo sets
//   bun run prepare-demo -- 5 --delay 12   # 12s gap between OTS submissions (for race demos)

import { existsSync, writeFileSync } from "node:fs";
import { info, read } from "@lacrypta/typescript-opentimestamps";
import { npubEncode, nsecEncode } from "nostr-tools/nip19";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { hexToBytes } from "nostr-tools/utils";
import { createWhitelistEvent } from "./src/events";
import { RealOTSProvider } from "./src/ots-real";

function printCalendarUrls(proofBytes: Uint8Array): void {
  const proofInfo = info(read(proofBytes));
  const calendarUrls = proofInfo
    .split("\n")
    .filter((l: string) => l.includes("pendingVerify"))
    .map((l: string) => l.match(/pendingVerify\(msg, (.+)\)/)?.[1])
    .filter(Boolean);
  for (const url of calendarUrls) {
    console.log(`     Calendar: ${url}`);
  }
}

function outputFile(n: number): string {
  return `demo-prepared-${n}.json`;
}

async function prepareOne(n: number, otsProvider: RealOTSProvider, delayMs: number): Promise<void> {
  const file = outputFile(n);
  if (existsSync(file)) {
    console.log(`   Skipping set ${n}: ${file} already exists`);
    return;
  }

  console.log(`\n--- Set ${n} ---\n`);

  // Generate 3 keypairs
  const identitySk = generateSecretKey();
  const identityPubkey = getPublicKey(identitySk);
  const recoverySk = generateSecretKey();
  const recoveryPubkey = getPublicKey(recoverySk);
  const evilSk = generateSecretKey();
  const evilPubkey = getPublicKey(evilSk);

  console.log(`   Chuck (identity):     ${npubEncode(identityPubkey)}`);
  console.log(`   Not-Chuck (recovery): ${npubEncode(recoveryPubkey)}`);
  console.log(`   Evil-Chuck (attacker): ${npubEncode(evilPubkey)}`);

  // Create legitimate whitelist: Chuck → Not-Chuck
  console.log("   Creating legitimate whitelist (Chuck → Not-Chuck)...");
  const legitimateWhitelist = createWhitelistEvent(identitySk, recoveryPubkey);
  console.log(`   Whitelist event ID: ${legitimateWhitelist.id.slice(0, 16)}...`);

  console.log("   Submitting to OTS calendar servers...");
  const legitimateDigest = hexToBytes(legitimateWhitelist.id);
  const legitimateProof = await otsProvider.stamp(legitimateDigest);
  const legitimateProofBase64 = Buffer.from(legitimateProof).toString("base64");
  console.log("   OTS proof: PENDING");
  printCalendarUrls(legitimateProof);

  // Wait between OTS submissions to ensure distinct timestamps
  console.log(`   Waiting ${delayMs / 1000}s between OTS submissions...`);
  await new Promise((r) => setTimeout(r, delayMs));

  // Create attacker whitelist: Chuck → Evil-Chuck (signed with compromised identitySk)
  console.log("   Creating attacker whitelist (Chuck → Evil-Chuck)...");
  const attackerWhitelist = createWhitelistEvent(identitySk, evilPubkey);
  console.log(`   Whitelist event ID: ${attackerWhitelist.id.slice(0, 16)}...`);

  console.log("   Submitting to OTS calendar servers...");
  const attackerDigest = hexToBytes(attackerWhitelist.id);
  const attackerProof = await otsProvider.stamp(attackerDigest);
  const attackerProofBase64 = Buffer.from(attackerProof).toString("base64");
  console.log("   OTS proof: PENDING");
  printCalendarUrls(attackerProof);

  const prepared = {
    version: 1,
    set: n,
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
      otsProofBase64: legitimateProofBase64,
      otsEvent: null as any,
      bitcoinBlock: null as number | null,
      bitcoinTimestamp: null as string | null,
      mempoolLink: null as string | null,
    },
    attackerWhitelist: {
      event: attackerWhitelist,
      otsProofBase64: attackerProofBase64,
      otsEvent: null as any,
      bitcoinBlock: null as number | null,
      bitcoinTimestamp: null as string | null,
      mempoolLink: null as string | null,
    },
  };

  writeFileSync(file, JSON.stringify(prepared, null, 2));
  console.log(`   Saved to ${file}`);
}

async function main() {
  const args = process.argv.slice(2);
  const delayIdx = args.indexOf("--delay");
  const delayMs = delayIdx >= 0 ? parseInt(args[delayIdx + 1], 10) * 1000 : 2000;
  const countArg = args.find((a) => !a.startsWith("--") && (delayIdx < 0 || args.indexOf(a) < delayIdx));
  const count = Math.max(1, parseInt(countArg || "1", 10));

  console.log(`=== NIP-41 Demo Preparation (${count} set${count > 1 ? "s" : ""}, ${delayMs / 1000}s OTS gap) ===`);

  const otsProvider = new RealOTSProvider();

  for (let i = 1; i <= count; i++) {
    await prepareOne(i, otsProvider, delayMs);
  }

  console.log("\n=== Next Steps ===\n");
  console.log("   Check OTS status of prepared sets:");
  console.log("   bun run check-demo");
  console.log("");
  console.log("   Wait for Bitcoin confirmation (typically 1-2 hours), then run:");
  console.log("   bun run upgrade-demo");
  console.log("");
  console.log("   Or poll automatically:");
  console.log("   bun run upgrade-demo -- --poll");
}

main().catch(console.error);
