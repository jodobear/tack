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

  // Step 3: Publish identity profile as "Chuck"
  console.log("\n3. Publishing identity profile (kind:0) as 'Chuck'...");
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

  // Step 4: Publish kind:1 "GM" from identity
  console.log("\n4. Publishing note (kind:1) from Chuck...");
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

  // Step 5: Successor key publishes as "Not-Chuck" — a stranger
  console.log("\n5. Publishing successor profile (kind:0) as 'Not-Chuck'...");
  console.log("   This shows the recovery key is a SEPARATE identity before migration.");
  const recoveryProfileEvent = finalizeEvent(
    {
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({
        name: "Not-Chuck",
        about: "Recovery key — not yet linked to Chuck",
      }),
    },
    recoverySk
  );
  await publishToRelays(pool, recoveryProfileEvent, "kind:0 recovery profile");
  console.log(`   Not-Chuck profile: ${njump(recoveryNpub)}`);

  // Successor posts a note — appears under "Not-Chuck", not "Chuck"
  console.log("\n   Not-Chuck posts a note...");
  const recoveryNoteEvent = finalizeEvent(
    {
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: "GM! It's me Chuck",
    },
    recoverySk
  );
  await publishToRelays(pool, recoveryNoteEvent, "kind:1 note from recovery key");
  const recoveryNoteNevent = neventEncode({ id: recoveryNoteEvent.id, relays: RELAYS, author: recoveryPubkey, kind: 1 });
  console.log(`   Note: ${njump(recoveryNoteNevent)}`);
  console.log("   ^ This note appears under 'Not-Chuck' — the recovery key cannot claim Chuck's identity yet.");

  await waitForEnter("Verify both profiles on njump, then press Enter...");

  // Step 6: Publish kind:1776 whitelist + OTS
  console.log("\n6. Creating whitelist event (kind:1776)...");
  console.log("   Chuck's identity key pre-commits to the recovery key.");
  const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
  await publishToRelays(pool, whitelist, "kind:1776 whitelist");
  const whitelistNevent = neventEncode({ id: whitelist.id, relays: RELAYS, author: identityPubkey, kind: 1776 });
  console.log(`   Whitelist event: ${njump(whitelistNevent)}`);
  console.log(`   Whitelisted recovery key: ${recoveryNpub}`);

  console.log("\n   Submitting to OpenTimestamps calendar servers...");
  const otsProvider = new RealOTSProvider();
  const otsEvent = await createOTSAttestation(whitelist, identitySk, otsProvider);
  await publishToRelays(pool, otsEvent, "kind:1040 OTS attestation");

  // Show OTS info and save proof for later checking
  const otsProofBase64 = otsEvent.content;
  const otsProofBytes = new Uint8Array(Buffer.from(otsProofBase64, "base64"));
  const otsTimestamp = read(otsProofBytes);
  console.log("\n   OTS proof details:");
  const otsInfo = info(otsTimestamp);
  const calendarLines = otsInfo.split("\n").filter((l) => l.includes("calendar") || l.includes("pending"));
  for (const line of calendarLines) {
    console.log(`   ${line.trim()}`);
  }
  console.log(`   OTS attestation event: ${njump(neventEncode({ id: otsEvent.id, relays: RELAYS, author: identityPubkey, kind: 1040 }))}`);
  console.log("\n   The OTS proof is PENDING — will be anchored to Bitcoin in ~10-60 min.");
  console.log(`\n   To check OTS status later:\n   bun run check-ots.ts ${otsProofBase64.slice(0, 40)}... --poll`);

  // Save OTS proof to file for convenient checking
  writeFileSync("demo-ots-proof.b64", otsProofBase64);
  console.log("   OTS proof saved to: demo-ots-proof.b64");

  await waitForEnter("Press Enter to proceed with migration...");

  // Step 7: Publish kind:1777 migration
  console.log("\n7. Creating migration event (kind:1777)...");
  console.log("   The recovery key claims Chuck's identity.");
  const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, otsEvent.id);
  await publishToRelays(pool, migration, "kind:1777 migration");
  const migrationNevent = neventEncode({ id: migration.id, relays: RELAYS, author: recoveryPubkey, kind: 1777 });
  console.log(`   Migration event: ${njump(migrationNevent)}`);
  console.log(`   Old identity (Chuck): ${identityNpub}`);
  console.log(`   New identity (was Not-Chuck): ${recoveryNpub}`);

  // Verify
  console.log("\n   Running verification...");
  const result = await verifyMigration(migration, whitelist, otsEvent, otsProvider);
  console.log(`   Valid: ${result.valid}`);
  if (result.reason) console.log(`   Reason: ${result.reason}`);
  if (!result.valid && result.reason?.includes("OTS")) {
    console.log("   (Expected — OTS proof needs Bitcoin block confirmation before full verification)");
  }

  // Summary
  console.log("\n=== Summary ===\n");
  console.log(`   Chuck (old identity):     ${identityNpub}`);
  console.log(`   Not-Chuck (new identity): ${recoveryNpub}`);
  console.log(`   Chuck's profile:          ${njump(identityNpub)}`);
  console.log(`   Not-Chuck's profile:      ${njump(recoveryNpub)}`);
  console.log(`   Chuck's GM note:          ${njump(noteNevent)}`);
  console.log(`   Not-Chuck's GM note:      ${njump(recoveryNoteNevent)}`);
  console.log(`   Whitelist (kind:1776):    ${njump(whitelistNevent)}`);
  console.log(`   Migration (kind:1777):    ${njump(migrationNevent)}`);
  console.log(`   Keys file:                ${keysFile}`);
  console.log(`   OTS proof:                demo-ots-proof.b64`);
  console.log(`\n   Check OTS confirmation:`);
  console.log(`   bun run check-ots.ts "$(cat demo-ots-proof.b64)" --poll`);

  console.log("\n=== What Happens Next ===\n");
  console.log("   Without a NIP-41 client, the migration event is just data on relays.");
  console.log("   A NIP-41 client would:");
  console.log("   1. See the kind:1777 event and start a 21-day dispute period");
  console.log("   2. Wait for the OTS proof to confirm (Bitcoin block)");
  console.log("   3. Check for competing migrations during the dispute period");
  console.log("   4. After the dispute period, auto-update follow lists");
  console.log("   5. Show Not-Chuck's future posts under Chuck's identity");

  // Cleanup
  pool.close(RELAYS);
  console.log("\n   Done. Relay connections closed.\n");
}

main().catch(console.error);
