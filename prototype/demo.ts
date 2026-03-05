import { generateSecretKey, getPublicKey, finalizeEvent } from "nostr-tools/pure";
import { npubEncode, nsecEncode, neventEncode } from "nostr-tools/nip19";
import { SimplePool } from "nostr-tools/pool";
import { createWhitelistEvent, createMigrationEvent } from "./src/events";
import { createOTSAttestation } from "./src/ots";
import { RealOTSProvider } from "./src/ots-real";
import { verifyMigration } from "./src/verify";
import { info, read } from "@lacrypta/typescript-opentimestamps";
import * as readline from "readline";
import { writeFileSync } from "fs";

const RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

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

async function publishToRelays(
  pool: SimplePool,
  event: any,
  label: string
): Promise<void> {
  const results = await Promise.allSettled(pool.publish(RELAYS, event));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  const fail = results.filter((r) => r.status === "rejected").length;
  console.log(`   Published ${label} to ${ok}/${RELAYS.length} relays${fail ? ` (${fail} failed)` : ""}`);
}

async function main() {
  console.log("=== NIP-41 Key Migration Demo ===");
  console.log("   Live on the Nostr network with real OpenTimestamps\n");

  // Step 1: Generate keypairs
  const identitySk = generateSecretKey();
  const identityPubkey = getPublicKey(identitySk);
  const identityNpub = npubEncode(identityPubkey);
  const recoverySk = generateSecretKey();
  const recoveryPubkey = getPublicKey(recoverySk);
  const recoveryNpub = npubEncode(recoveryPubkey);

  // Save keys to file
  const keysFile = "demo-keys.json";
  writeFileSync(
    keysFile,
    JSON.stringify(
      {
        identity: { pubkey: identityPubkey, npub: identityNpub, nsec: nsecEncode(identitySk) },
        recovery: { pubkey: recoveryPubkey, npub: recoveryNpub, nsec: nsecEncode(recoverySk) },
      },
      null,
      2
    )
  );

  console.log("1. Generated keypairs:");
  console.log(`   Identity npub: ${identityNpub}`);
  console.log(`   Recovery npub: ${recoveryNpub}`);
  console.log(`   Keys saved to: ${keysFile}`);
  console.log(`\n   Follow this identity: ${njump(identityNpub)}`);

  // Step 2: Connect to relays
  console.log("\n2. Connecting to relays...");
  const pool = new SimplePool();
  for (const relay of RELAYS) {
    console.log(`   ${relay}`);
  }

  // Step 3: Publish kind:0 profile
  console.log("\n3. Publishing profile (kind:0)...");
  const profileEvent = finalizeEvent(
    {
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({
        name: "Chuck",
        about: "NIP-41 key migration demo identity",
      }),
    },
    identitySk
  );
  await publishToRelays(pool, profileEvent, "kind:0 profile");
  console.log(`   Profile: ${njump(identityNpub)}`);

  // Step 4: Publish kind:1 "GM"
  console.log("\n4. Publishing note (kind:1)...");
  const noteEvent = finalizeEvent(
    {
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: "GM",
    },
    identitySk
  );
  await publishToRelays(pool, noteEvent, "kind:1 note");
  const noteNevent = neventEncode({ id: noteEvent.id, relays: RELAYS, author: identityPubkey, kind: 1 });
  console.log(`   Note: ${njump(noteNevent)}`);

  await waitForEnter("Check the GM note, then press Enter to continue...");

  // Step 5: Publish kind:1776 whitelist + OTS
  console.log("\n5. Creating whitelist event (kind:1776)...");
  const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
  await publishToRelays(pool, whitelist, "kind:1776 whitelist");
  const whitelistNevent = neventEncode({ id: whitelist.id, relays: RELAYS, author: identityPubkey, kind: 1776 });
  console.log(`   Whitelist event: ${njump(whitelistNevent)}`);
  console.log(`   Whitelisted recovery key: ${recoveryNpub}`);

  console.log("\n   Submitting to OpenTimestamps calendar servers...");
  const otsProvider = new RealOTSProvider();
  const otsEvent = await createOTSAttestation(whitelist, identitySk, otsProvider);
  await publishToRelays(pool, otsEvent, "kind:1040 OTS attestation");

  // Show OTS info
  const otsProofBytes = new Uint8Array(Buffer.from(otsEvent.content, "base64"));
  const otsTimestamp = read(otsProofBytes);
  console.log("\n   OTS proof details:");
  const otsInfo = info(otsTimestamp);
  // Extract calendar URLs from info output
  const calendarLines = otsInfo.split("\n").filter((l) => l.includes("calendar"));
  for (const line of calendarLines) {
    console.log(`   ${line.trim()}`);
  }
  console.log(`   OTS attestation event: ${njump(neventEncode({ id: otsEvent.id, relays: RELAYS, author: identityPubkey, kind: 1040 }))}`);
  console.log("\n   The OTS proof is PENDING — it will be confirmed in the next Bitcoin block (~10-60 min).");

  await waitForEnter("Press Enter to proceed with migration...");

  // Step 6: Publish kind:1777 migration
  console.log("\n6. Creating migration event (kind:1777)...");
  const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, otsEvent.id);
  await publishToRelays(pool, migration, "kind:1777 migration");
  const migrationNevent = neventEncode({ id: migration.id, relays: RELAYS, author: recoveryPubkey, kind: 1777 });
  console.log(`   Migration event: ${njump(migrationNevent)}`);
  console.log(`   Old identity: ${identityNpub}`);
  console.log(`   New identity: ${recoveryNpub}`);

  // Verify
  console.log("\n   Running verification...");
  const result = await verifyMigration(migration, whitelist, otsEvent, otsProvider);
  console.log(`   Valid: ${result.valid}`);
  if (result.reason) console.log(`   Reason: ${result.reason}`);
  if (!result.valid && result.reason?.includes("OTS")) {
    console.log("   (Expected — OTS proof needs Bitcoin block confirmation before it can be verified)");
  }

  // Summary
  console.log("\n=== Summary ===\n");
  console.log(`   Identity (old): ${identityNpub}`);
  console.log(`   Recovery (new): ${recoveryNpub}`);
  console.log(`   Profile:        ${njump(identityNpub)}`);
  console.log(`   GM note:        ${njump(noteNevent)}`);
  console.log(`   Whitelist:      ${njump(whitelistNevent)}`);
  console.log(`   Migration:      ${njump(migrationNevent)}`);
  console.log(`   Keys file:      ${keysFile}`);

  // Cleanup
  pool.close(RELAYS);
  console.log("\n   Done. Relay connections closed.\n");
}

main().catch(console.error);
