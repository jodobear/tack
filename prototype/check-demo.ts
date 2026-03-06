// check-demo.ts — Show OTS status and calendar URLs for all prepared demo sets.
// Exports .ots files for verification on https://opentimestamps.org
//
// Usage:
//   bun run check-demo           # check all sets
//   bun run check-demo -- 3      # check set 3 only

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { canUpgrade, canVerify, info, read } from "@lacrypta/typescript-opentimestamps";

const OTS_DIR = "ots-proofs";

function findDemoFiles(setNumber?: number): string[] {
  if (setNumber) return [`demo-prepared-${setNumber}.json`];
  return readdirSync(".")
    .filter((f) => f.match(/^demo-prepared-\d+\.json$/))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)?.[0] ?? "0", 10);
      const nb = parseInt(b.match(/\d+/)?.[0] ?? "0", 10);
      return na - nb;
    });
}

function proofStatus(proofBase64: string): { status: string; calendarUrls: string[] } {
  const proofBytes = new Uint8Array(Buffer.from(proofBase64, "base64"));
  const timestamp = read(proofBytes);
  const proofInfo = info(timestamp);

  const calendarUrls = proofInfo
    .split("\n")
    .filter((l: string) => l.includes("pendingVerify"))
    .map((l: string) => l.match(/pendingVerify\(msg, (.+)\)/)?.[1])
    .filter(Boolean) as string[];

  if (canVerify(timestamp)) return { status: "CONFIRMED", calendarUrls };
  if (canUpgrade(timestamp)) return { status: "PENDING", calendarUrls };
  return { status: "NO PENDING LEAVES", calendarUrls };
}

function exportOtsFile(setNumber: number, label: string, proofBase64: string): string {
  if (!existsSync(OTS_DIR)) mkdirSync(OTS_DIR);
  const filename = `${OTS_DIR}/set${setNumber}-${label}.ots`;
  const proofBytes = Buffer.from(proofBase64, "base64");
  writeFileSync(filename, proofBytes);
  return filename;
}

function checkFile(file: string): void {
  let prepared: any;
  try {
    prepared = JSON.parse(readFileSync(file, "utf-8"));
  } catch {
    console.log(`   Cannot read ${file}, skipping`);
    return;
  }

  console.log(`\n--- ${file} (set ${prepared.set}) ---`);
  console.log(`   Prepared: ${prepared.preparedAt}`);
  console.log(`   Overall:  ${prepared.otsStatus}`);

  for (const [label, key] of [
    ["legitimate", "legitimateWhitelist"],
    ["attacker", "attackerWhitelist"],
  ] as const) {
    const wl = prepared[key];
    const displayLabel = label.charAt(0).toUpperCase() + label.slice(1);
    console.log(`\n   ${displayLabel} whitelist:`);
    console.log(`     Event ID: ${wl.event.id}`);

    const { status, calendarUrls } = proofStatus(wl.otsProofBase64);
    console.log(`     OTS:      ${status}`);

    if (wl.bitcoinTimestamp) {
      console.log(`     Bitcoin:  ${wl.bitcoinTimestamp}`);
    }

    if (calendarUrls.length > 0) {
      for (const url of calendarUrls) {
        console.log(`     Calendar: ${url}`);
      }
    }

    // Export .ots file for opentimestamps.org verification
    const otsFile = exportOtsFile(prepared.set, label, wl.otsProofBase64);
    console.log(`     .ots file: ${otsFile}`);
  }
}

function main() {
  const arg = process.argv[2];
  const setNumber = arg ? parseInt(arg, 10) : undefined;
  const files = findDemoFiles(setNumber);

  if (files.length === 0) {
    console.error("No demo-prepared-*.json files found.");
    console.error("Run 'bun run prepare-demo' first.");
    process.exit(1);
  }

  console.log(`=== OTS Status Check (${files.length} set${files.length > 1 ? "s" : ""}) ===`);

  for (const file of files) {
    checkFile(file);
  }

  console.log("\n=== How to Verify ===\n");
  console.log(`   .ots proof files exported to ${OTS_DIR}/`);
  console.log("   1. Go to https://opentimestamps.org");
  console.log(`   2. Drag any .ots file from ${OTS_DIR}/ onto the page`);
  console.log("   3. Status will show PENDING or the Bitcoin block timestamp\n");
}

main();
