// upgrade-demo.ts
// Polls OTS calendar servers until both proofs are Bitcoin-confirmed.
// Updates demo-prepared.json with confirmed proofs and Bitcoin block info.

import {
  read,
  write,
  upgrade,
  canVerify,
  canUpgrade,
  info,
  verify as otsVerify,
  verifiers,
} from "@lacrypta/typescript-opentimestamps";
import { finalizeEvent } from "nostr-tools/pure";
import { readFileSync, writeFileSync } from "fs";

const INPUT_FILE = "demo-prepared.json";
const POLL_INTERVAL_SECONDS = 60;

interface PreparedWhitelist {
  event: any;
  otsEvent: any;
  otsProofBase64: string;
  bitcoinBlock: number | null;
  bitcoinTimestamp: string | null;
  mempoolLink: string | null;
}

async function upgradeProof(
  label: string,
  wl: PreparedWhitelist
): Promise<boolean> {
  const proofBytes = new Uint8Array(Buffer.from(wl.otsProofBase64, "base64"));
  let timestamp = read(proofBytes);

  if (canVerify(timestamp)) {
    console.log(`   ${label}: Already CONFIRMED`);
    return true;
  }

  if (!canUpgrade(timestamp)) {
    console.log(`   ${label}: No pending leaves to upgrade`);
    return false;
  }

  const { timestamp: upgraded, errors } = await upgrade(timestamp);
  if (errors.length > 0) {
    console.log(
      `   ${label}: Upgrade errors: ${errors.map((e) => e.message).join(", ")}`
    );
  }

  if (canVerify(upgraded)) {
    // Confirmed! Extract Bitcoin attestation details
    const { attestations } = await otsVerify(upgraded, verifiers);
    const times = Object.keys(attestations)
      .map(Number)
      .filter((n) => !isNaN(n));

    if (times.length > 0) {
      const earliest = Math.min(...times);
      wl.bitcoinTimestamp = new Date(earliest * 1000).toISOString();
      // Note: OTS doesn't directly expose block height, but the timestamp
      // corresponds to a specific Bitcoin block
      console.log(
        `   ${label}: CONFIRMED at ${wl.bitcoinTimestamp}`
      );
      console.log(
        `   ${label}: Verifiers: ${Object.values(attestations).flat().join(", ")}`
      );
    }

    // Save upgraded proof (kind:1040 event created later, after both proofs confirmed)
    const upgradedBytes = write(upgraded);
    wl.otsProofBase64 = Buffer.from(upgradedBytes).toString("base64");

    // Show info for mempool reference
    const proofInfo = info(upgraded);
    const bitcoinLines = proofInfo
      .split("\n")
      .filter((l) => l.includes("Bitcoin") || l.includes("bitcoin") || l.includes("block"));
    for (const line of bitcoinLines) {
      console.log(`   ${label}: ${line.trim()}`);
    }

    return true;
  }

  console.log(`   ${label}: Still PENDING...`);
  // Save any partial upgrades
  const partialBytes = write(upgraded);
  wl.otsProofBase64 = Buffer.from(partialBytes).toString("base64");
  return false;
}

async function main() {
  const args = process.argv.slice(2);
  const poll = args.includes("--poll");

  let prepared: any;
  try {
    prepared = JSON.parse(readFileSync(INPUT_FILE, "utf-8"));
  } catch {
    console.error(`Error: Cannot read ${INPUT_FILE}`);
    console.error("Run 'bun run prepare-demo' first.");
    process.exit(1);
  }

  if (prepared.otsStatus === "confirmed") {
    console.log("Both OTS proofs are already confirmed!");
    console.log(
      `   Legitimate: ${prepared.legitimateWhitelist.bitcoinTimestamp}`
    );
    console.log(
      `   Attacker: ${prepared.attackerWhitelist.bitcoinTimestamp}`
    );
    return;
  }

  console.log("=== Upgrading OTS Proofs ===\n");

  const attempt = async (): Promise<boolean> => {
    const legOk = await upgradeProof("Legitimate", prepared.legitimateWhitelist);
    const atkOk = await upgradeProof("Attacker", prepared.attackerWhitelist);

    // Save progress after each attempt
    writeFileSync(INPUT_FILE, JSON.stringify(prepared, null, 2));

    if (legOk && atkOk) {
      // Create kind:1040 events now that proofs are Bitcoin-confirmed (C1 fix)
      // Events are created HERE, not in prepare-demo.ts, because content must
      // contain the final confirmed proof — creating earlier would require
      // mutating content which invalidates the event signature.
      const identitySk = new Uint8Array(Buffer.from(prepared.keys.identity.sk, "hex"));
      const relayUrl = "wss://relay.damus.io"; // NIP-03: relay where attested event will be published
      for (const wl of [prepared.legitimateWhitelist, prepared.attackerWhitelist]) {
        wl.otsEvent = finalizeEvent({
          kind: 1040,
          content: wl.otsProofBase64,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ["e", wl.event.id, relayUrl],
            ["k", "1776"],
          ],
        }, identitySk);
        console.log(`   Created kind:1040 for whitelist ${wl.event.id.slice(0, 8)}... (event ID: ${wl.otsEvent.id.slice(0, 8)}...)`);
      }
      prepared.otsStatus = "confirmed";
      writeFileSync(INPUT_FILE, JSON.stringify(prepared, null, 2));
      console.log(`\nBoth proofs confirmed! kind:1040 events created. Updated ${INPUT_FILE}`);
      console.log("\nYou can now run the demo:");
      console.log("   bun run demo");
      return true;
    }
    return false;
  };

  if (await attempt()) return;

  if (!poll) {
    console.log("\nProofs not yet confirmed. Run with --poll to keep checking:");
    console.log(`   bun run upgrade-demo -- --poll`);
    return;
  }

  console.log(`\nPolling every ${POLL_INTERVAL_SECONDS}s...\n`);
  while (true) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_SECONDS * 1000));
    const now = new Date().toLocaleTimeString();
    console.log(`[${now}] Checking...`);
    if (await attempt()) return;
  }
}

main().catch(console.error);
