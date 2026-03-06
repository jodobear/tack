// upgrade-demo.ts
// Polls OTS calendar servers until proofs are Bitcoin-confirmed.
// Processes all demo-prepared-*.json files.
//
// Usage:
//   bun run upgrade-demo              # check once
//   bun run upgrade-demo -- --poll    # poll until all confirmed

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  canUpgrade,
  canVerify,
  info,
  verify as otsVerify,
  read,
  upgrade,
  verifiers,
  write,
} from "@lacrypta/typescript-opentimestamps";
import { finalizeEvent } from "nostr-tools/pure";

const POLL_INTERVAL_SECONDS = 60;

interface PreparedWhitelist {
  event: any;
  otsEvent: any;
  otsProofBase64: string;
  bitcoinBlock: number | null;
  bitcoinTimestamp: string | null;
  mempoolLink: string | null;
}

function findDemoFiles(): string[] {
  return readdirSync(".")
    .filter((f) => f.match(/^demo-prepared-\d+\.json$/))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)?.[0] ?? "0", 10);
      const nb = parseInt(b.match(/\d+/)?.[0] ?? "0", 10);
      return na - nb;
    });
}

async function upgradeProof(label: string, wl: PreparedWhitelist): Promise<boolean> {
  const proofBytes = new Uint8Array(Buffer.from(wl.otsProofBase64, "base64"));
  const timestamp = read(proofBytes);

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
    console.log(`   ${label}: Upgrade errors: ${errors.map((e) => e.message).join(", ")}`);
  }

  if (canVerify(upgraded)) {
    const { attestations } = await otsVerify(upgraded, verifiers);
    const times = Object.keys(attestations)
      .map(Number)
      .filter((n) => !Number.isNaN(n));

    if (times.length > 0) {
      const earliest = Math.min(...times);
      wl.bitcoinTimestamp = new Date(earliest * 1000).toISOString();
      console.log(`   ${label}: CONFIRMED at ${wl.bitcoinTimestamp}`);
      console.log(`   ${label}: Verifiers: ${Object.values(attestations).flat().join(", ")}`);
    }

    const upgradedBytes = write(upgraded);
    wl.otsProofBase64 = Buffer.from(upgradedBytes).toString("base64");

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
  const partialBytes = write(upgraded);
  wl.otsProofBase64 = Buffer.from(partialBytes).toString("base64");
  return false;
}

async function upgradeFile(file: string): Promise<boolean> {
  let prepared: any;
  try {
    prepared = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    console.log(`   Cannot read ${file}, skipping`);
    return false;
  }

  if (prepared.otsStatus === "confirmed") {
    console.log(`   ${file}: Already confirmed (${prepared.legitimateWhitelist.bitcoinTimestamp})`);
    return true;
  }

  console.log(`   ${file}:`);
  const legOk = await upgradeProof("  Legitimate", prepared.legitimateWhitelist);
  const atkOk = await upgradeProof("  Attacker", prepared.attackerWhitelist);

  // Save progress after each attempt
  writeFileSync(file, JSON.stringify(prepared, null, 2));

  if (legOk && atkOk) {
    // Create kind:1040 events now that proofs are Bitcoin-confirmed (C1 fix)
    const identitySk = new Uint8Array(Buffer.from(prepared.keys.identity.sk, "hex"));
    const relayUrl = "wss://relay.damus.io";
    for (const wl of [prepared.legitimateWhitelist, prepared.attackerWhitelist]) {
      wl.otsEvent = finalizeEvent(
        {
          kind: 1040,
          content: wl.otsProofBase64,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ["e", wl.event.id, relayUrl],
            ["k", "1776"],
          ],
        },
        identitySk,
      );
    }
    prepared.otsStatus = "confirmed";
    writeFileSync(file, JSON.stringify(prepared, null, 2));
    console.log(`   ${file}: CONFIRMED — kind:1040 events created`);
    return true;
  }

  return false;
}

async function main() {
  const args = process.argv.slice(2);
  const poll = args.includes("--poll");

  const files = findDemoFiles();
  if (files.length === 0) {
    console.error("No demo-prepared-*.json files found.");
    console.error("Run 'bun run prepare-demo' first.");
    process.exit(1);
  }

  console.log(`=== Upgrading OTS Proofs (${files.length} set${files.length > 1 ? "s" : ""}) ===\n`);

  const attempt = async (): Promise<boolean> => {
    let allConfirmed = true;
    for (const file of files) {
      const ok = await upgradeFile(file);
      if (!ok) allConfirmed = false;
    }
    if (allConfirmed) {
      console.log(`\nAll ${files.length} set${files.length > 1 ? "s" : ""} confirmed! Run the demo with:`);
      console.log("   bun run demo           # uses set 1");
      console.log("   bun run demo -- 3      # uses set 3");
    }
    return allConfirmed;
  };

  if (await attempt()) return;

  if (!poll) {
    console.log("\nNot all proofs confirmed yet. Run with --poll to keep checking:");
    console.log("   bun run upgrade-demo -- --poll");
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
