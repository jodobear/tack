import { readFileSync } from "node:fs";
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

const POLL_INTERVAL_SECONDS = 30;

async function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.log("Usage: bun run check-ots.ts <base64-proof> [--poll]");
    console.log("       bun run check-ots.ts --file <path-to-ots-file> [--poll]");
    console.log("");
    console.log("  --poll    Keep checking every 30s until confirmed");
    console.log("  --file    Read binary .ots proof from file instead of base64 argument");
    process.exit(1);
  }

  const poll = args.includes("--poll");
  const fileIdx = args.indexOf("--file");

  let proofBytes: Uint8Array;

  if (fileIdx !== -1) {
    const filePath = args[fileIdx + 1];
    if (!filePath) {
      console.error("Error: --file requires a path argument");
      process.exit(1);
    }
    proofBytes = new Uint8Array(readFileSync(filePath));
  } else {
    const base64Proof = args.find((a) => a !== "--poll") ?? "";
    if (!base64Proof) {
      console.error("Usage: check-ots <base64-proof | file.ots> [--poll]");
      process.exit(1);
    }
    proofBytes = new Uint8Array(Buffer.from(base64Proof, "base64"));
  }

  let timestamp = read(proofBytes);

  console.log("=== OTS Proof Status ===\n");
  console.log(info(timestamp));

  if (canVerify(timestamp)) {
    console.log("\nStatus: CONFIRMED");
    const { attestations, errors } = await otsVerify(timestamp, verifiers);
    const times = Object.keys(attestations)
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    if (times.length > 0) {
      const earliest = Math.min(...times);
      console.log(`Bitcoin timestamp: ${new Date(earliest * 1000).toISOString()}`);
      console.log(`Verifiers: ${Object.values(attestations).flat().join(", ")}`);
    }
    if (Object.keys(errors).length > 0) {
      console.log("Verification errors:", errors);
    }
    return;
  }

  if (!canUpgrade(timestamp)) {
    console.log("\nStatus: NO PENDING LEAVES (nothing to upgrade)");
    return;
  }

  console.log("\nStatus: PENDING — attempting upgrade...");

  const attempt = async (): Promise<boolean> => {
    const { timestamp: upgraded, errors } = await upgrade(timestamp);
    if (errors.length > 0) {
      console.log(`  Upgrade errors: ${errors.map((e) => e.message).join(", ")}`);
    }

    if (canVerify(upgraded)) {
      timestamp = upgraded;
      console.log("\nStatus: CONFIRMED!");
      console.log(info(upgraded));

      const { attestations } = await otsVerify(upgraded, verifiers);
      const times = Object.keys(attestations)
        .map(Number)
        .filter((n) => !Number.isNaN(n));
      if (times.length > 0) {
        const earliest = Math.min(...times);
        console.log(`\nBitcoin timestamp: ${new Date(earliest * 1000).toISOString()}`);
        console.log(`Verifiers: ${Object.values(attestations).flat().join(", ")}`);
      }

      // Output upgraded proof as base64
      const upgradedBytes = write(upgraded);
      console.log(`\nUpgraded proof (base64):\n${Buffer.from(upgradedBytes).toString("base64")}`);

      return true;
    }

    console.log(`  Still pending...`);
    timestamp = upgraded; // may have partial upgrades
    return false;
  };

  if (await attempt()) return;

  if (!poll) {
    console.log("\nRun with --poll to keep checking until confirmed.");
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
