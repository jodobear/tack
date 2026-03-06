// demo.ts — interactive NIP-41 demo loading from demo-prepared-N.json
//
// Usage:
//   bun run demo           # uses set 1 (demo-prepared-1.json)
//   bun run demo -- 3      # uses set 3

import { existsSync, readFileSync } from "node:fs";
import * as readline from "node:readline";
import { info, read } from "@lacrypta/typescript-opentimestamps";
import { SimplePool } from "nostr-tools/pool";
import { finalizeEvent } from "nostr-tools/pure";
import { hexToBytes } from "nostr-tools/utils";
import { createMigrationEvent } from "./src/events";
import { RealOTSProvider } from "./src/ots-real";

const RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.nostr.band"];

const setNumber = parseInt(process.argv[2] || "1", 10);
const PREPARED_FILE = `demo-prepared-${setNumber}.json`;

function waitForEnter(message = "Press Enter to continue..."): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`\n   ${message}`, () => {
      rl.close();
      resolve();
    });
  });
}

function njump(nevent: string): string {
  return `https://njump.me/${nevent}`;
}

async function publishToRelays(pool: SimplePool, event: any, label: string): Promise<void> {
  const results = await Promise.allSettled(pool.publish(RELAYS, event));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  const fail = results.filter((r) => r.status === "rejected").length;
  console.log(`   Published ${label} to ${ok}/${RELAYS.length} relays${fail ? ` (${fail} failed)` : ""}`);
}

async function main() {
  // Load pre-prepared data
  if (!existsSync(PREPARED_FILE)) {
    console.error(`Error: ${PREPARED_FILE} not found.`);
    console.error("Run 'bun run prepare-demo' first, then 'bun run upgrade-demo' after Bitcoin confirmation.");
    console.error(`(Looking for set ${setNumber} — use 'bun run demo -- N' to pick a different set)`);
    process.exit(1);
  }

  const prepared = JSON.parse(readFileSync(PREPARED_FILE, "utf-8"));

  if (prepared.otsStatus !== "confirmed") {
    console.error(`Error: OTS proofs are not yet confirmed (status: ${prepared.otsStatus}).`);
    console.error("Run 'bun run upgrade-demo --poll' to wait for Bitcoin confirmation.");
    console.error("Cannot run demo without confirmed Bitcoin attestations (D1/D5).");
    process.exit(1);
  }

  console.log(`=== NIP-41 Key Migration Demo (set ${setNumber}) ===`);
  console.log("   Live on the Nostr network with real OpenTimestamps\n");

  // Step 1: Load pre-prepared keypairs
  const identitySk = new Uint8Array(Buffer.from(prepared.keys.identity.sk, "hex"));
  const identityPubkey = prepared.keys.identity.pubkey;
  const identityNpub = prepared.keys.identity.npub;
  const recoverySk = new Uint8Array(Buffer.from(prepared.keys.recovery.sk, "hex"));
  const _recoveryPubkey = prepared.keys.recovery.pubkey;
  const recoveryNpub = prepared.keys.recovery.npub;
  const evilSk = new Uint8Array(Buffer.from(prepared.keys.evil.sk, "hex"));
  const _evilPubkey = prepared.keys.evil.pubkey;
  const evilNpub = prepared.keys.evil.npub;

  console.log("1. Loaded pre-prepared keypairs:");
  console.log(`   Chuck (identity):    ${identityNpub}`);
  console.log(`   Not-Chuck (recovery): ${recoveryNpub}`);
  console.log(`   Evil-Chuck (attacker): ${evilNpub}`);

  if (prepared.otsStatus === "confirmed") {
    console.log("\n   Pre-confirmed OTS proofs:");
    console.log(`   Legitimate whitelist: ${prepared.legitimateWhitelist.bitcoinTimestamp}`);
    console.log(`   Attacker whitelist:   ${prepared.attackerWhitelist.bitcoinTimestamp}`);
    if (prepared.legitimateWhitelist.mempoolLink) {
      console.log(`   Bitcoin tx (legitimate): ${prepared.legitimateWhitelist.mempoolLink}`);
    }
    if (prepared.attackerWhitelist.mempoolLink) {
      console.log(`   Bitcoin tx (attacker):   ${prepared.attackerWhitelist.mempoolLink}`);
    }
  }

  // Step 2: Connect to relays
  console.log("\n2. Connecting to relays...");
  const pool = new SimplePool();
  for (const relay of RELAYS) console.log(`   ${relay}`);

  // Step 3: Chuck publishes profile
  console.log("\n3. Publishing Chuck's profile (kind:0)...");
  const profileEvent = finalizeEvent(
    {
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ name: "Chuck", about: "NIP-41 key migration demo identity" }),
    },
    identitySk,
  );
  await publishToRelays(pool, profileEvent, "kind:0 profile");
  console.log(`   Profile: ${njump(identityNpub)}`);

  // Step 4: Chuck posts GM
  console.log("\n4. Chuck posts GM (kind:1)...");
  const noteEvent = finalizeEvent(
    {
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: "GM",
    },
    identitySk,
  );
  await publishToRelays(pool, noteEvent, "kind:1 note");

  // Step 5: Not-Chuck is a stranger
  console.log("\n5. Not-Chuck publishes as a SEPARATE identity (Scenario 4)...");
  const recoveryProfileEvent = finalizeEvent(
    {
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ name: "Not-Chuck", about: "Recovery key — not yet linked to Chuck" }),
    },
    recoverySk,
  );
  await publishToRelays(pool, recoveryProfileEvent, "kind:0 recovery profile");
  const recoveryNoteEvent = finalizeEvent(
    {
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: "GM! It's me Chuck",
    },
    recoverySk,
  );
  await publishToRelays(pool, recoveryNoteEvent, "kind:1 note from recovery key");
  console.log("   ^ This note appears under 'Not-Chuck' — a stranger. No migration yet.");

  await waitForEnter("Verify both profiles on njump, then press Enter...");

  // Step 6: Publish PRE-CONFIRMED whitelist + OTS for Chuck→Not-Chuck
  console.log("\n6. Publishing PRE-CONFIRMED whitelist (Chuck → Not-Chuck)...");
  console.log("   This whitelist was created and OTS-confirmed before the demo.");
  const legitimateWl = prepared.legitimateWhitelist.event;
  const legitimateOts = prepared.legitimateWhitelist.otsEvent;
  await publishToRelays(pool, legitimateWl, "kind:1776 whitelist (pre-confirmed)");
  await publishToRelays(pool, legitimateOts, "kind:1040 OTS attestation (Bitcoin-confirmed)");
  if (prepared.legitimateWhitelist.bitcoinTimestamp) {
    console.log(`   Bitcoin attestation: ${prepared.legitimateWhitelist.bitcoinTimestamp}`);
  }

  // ALSO submit fresh live OTS to show the pending flow (display only, NOT published)
  console.log("\n   Also submitting a FRESH live OTS (to show pending flow)...");
  const otsProvider = new RealOTSProvider();
  // Stamp directly — don't wrap in kind:1040 (the confirmed kind:1040 is already published)
  const freshDigest = hexToBytes(legitimateWl.id);
  const freshProofBytes = await otsProvider.stamp(freshDigest);
  const freshOtsInfo = info(read(freshProofBytes));
  const calendarLines = freshOtsInfo.split("\n").filter((l: string) => l.includes("calendar") || l.includes("pending"));
  for (const line of calendarLines) console.log(`   ${line.trim()}`);
  console.log("   ^ This fresh proof is PENDING — contrast with the confirmed proof above.");
  console.log("   (Not published as kind:1040 — the confirmed attestation is already on relays)");

  await waitForEnter("Press Enter for the attacker scenario...");

  // Step 7: Attacker scenario with PRE-CONFIRMED OTS
  console.log("\n7. ATTACKER SCENARIO (Scenario 8)");
  console.log("   Attacker has compromised Chuck's key!");
  console.log("   Publishing attacker's PRE-CONFIRMED whitelist + OTS...\n");
  const attackerWl = prepared.attackerWhitelist.event;
  const attackerOts = prepared.attackerWhitelist.otsEvent;
  await publishToRelays(pool, attackerWl, "kind:1776 ATTACKER whitelist (pre-confirmed)");
  await publishToRelays(pool, attackerOts, "kind:1040 ATTACKER OTS (Bitcoin-confirmed)");
  if (prepared.attackerWhitelist.bitcoinTimestamp) {
    console.log(`   Attacker's Bitcoin attestation: ${prepared.attackerWhitelist.bitcoinTimestamp}`);
  }

  // Evil-Chuck publishes migration (D2: kind:1777 MUST be OTS'd, but kind:1040
  // is NOT published until Bitcoin-confirmed per D5/NIP-03)
  const evilMigration = createMigrationEvent(evilSk, identityPubkey, attackerWl.id, attackerOts.id, RELAYS);
  await publishToRelays(pool, evilMigration, "kind:1777 ATTACKER migration");
  // Submit to OTS but do NOT publish kind:1040 — pending proof violates NIP-03
  const evilMigDigest = hexToBytes(evilMigration.id);
  await otsProvider.stamp(evilMigDigest);
  console.log("   kind:1777 submitted to OTS (pending — kind:1040 published after Bitcoin confirmation)");
  console.log(`   Evil-Chuck: ${evilNpub}`);

  await waitForEnter("The attacker has struck! Press Enter for Chuck to respond...");

  // Step 8: Legitimate migration
  console.log("\n8. LEGITIMATE OWNER RESPONDS (Scenario 9)");
  console.log("   Not-Chuck publishes competing migration...");
  const migration = createMigrationEvent(recoverySk, identityPubkey, legitimateWl.id, legitimateOts.id, RELAYS);
  await publishToRelays(pool, migration, "kind:1777 LEGITIMATE migration");
  // D2: kind:1777 MUST be OTS'd — submit to OTS but do NOT publish kind:1040 (D5/NIP-03)
  const migDigest = hexToBytes(migration.id);
  await otsProvider.stamp(migDigest);
  console.log("   kind:1777 submitted to OTS (pending — kind:1040 published after Bitcoin confirmation)");
  console.log("   Two competing claims! Client resolves by Bitcoin-confirmed OTS on kind:1776.");
  console.log("   Chuck's whitelist was timestamped EARLIER → Not-Chuck wins.");

  await waitForEnter("Press Enter to wait 42 seconds for dispute period...");

  // Step 9: Dispute period countdown
  console.log("\n9. DISPUTE PERIOD (42 seconds — Scenario 7)");
  for (let i = 42; i > 0; i--) {
    process.stdout.write(`\r   ${i} seconds remaining...  `);
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log("\r   Dispute period expired!        ");

  // Step 10: Post-migration identity continuity
  console.log("\n10. IDENTITY CONTINUITY (Scenario 6)");
  console.log("    Not-Chuck is now Chuck. Publishing as the old identity...\n");
  const newProfileEvent = finalizeEvent(
    {
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ name: "Chuck", about: "Key rotated successfully via NIP-41" }),
    },
    recoverySk,
  );
  await publishToRelays(pool, newProfileEvent, "kind:0 profile (as Chuck, from new key)");
  const postMigrationNote = finalizeEvent(
    {
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: "I'm back! Key rotated successfully. This note is from my new key but I'm still Chuck.",
    },
    recoverySk,
  );
  await publishToRelays(pool, postMigrationNote, "kind:1 note (as Chuck, from new key)");
  console.log("    ^ NIP-41 clients would show this under Chuck's identity.");
  console.log("    ^ Non-NIP-41 clients show it as Not-Chuck (a stranger).");

  // Summary with all links
  console.log("\n=== Summary ===\n");
  console.log(`   Chuck (old key):      ${identityNpub}`);
  console.log(`   Not-Chuck (new key):  ${recoveryNpub}`);
  console.log(`   Evil-Chuck (attacker): ${evilNpub}`);
  if (prepared.legitimateWhitelist.bitcoinTimestamp) {
    console.log(`\n   Legitimate OTS: ${prepared.legitimateWhitelist.bitcoinTimestamp}`);
  }
  if (prepared.attackerWhitelist.bitcoinTimestamp) {
    console.log(`   Attacker OTS:   ${prepared.attackerWhitelist.bitcoinTimestamp}`);
  }
  console.log("\n   Result: Not-Chuck wins — earlier Bitcoin-attested whitelist.");

  pool.close(RELAYS);
  console.log("\n   Done. Relay connections closed.\n");
}

main().catch(console.error);
