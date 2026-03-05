// src/verify.ts
import { verifyEvent } from "nostr-tools/pure";
import type { VerifiedEvent } from "nostr-tools/pure";
import { hexToBytes } from "nostr-tools/utils";
import type { OTSProvider } from "./ots";

export interface VerificationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Verify a single migration chain: kind:1777 → kind:1776 → kind:1040.
 *
 * Checks (per NIP-41 spec):
 * 1. All event signatures are valid
 * 2. kind:1777's pubkey matches kind:1776's p tag (recovery key was whitelisted)
 * 3. kind:1777's e tag references the kind:1776 event
 * 4. kind:1040 attests to the kind:1776 event
 */
export async function verifyMigration(
  migration: VerifiedEvent,
  whitelist: VerifiedEvent,
  otsAttestation: VerifiedEvent,
  otsProvider: OTSProvider
): Promise<VerificationResult> {
  // 1. Check event kinds
  if (migration.kind !== 1777)
    return { valid: false, reason: "migration event is not kind:1777" };
  if (whitelist.kind !== 1776)
    return { valid: false, reason: "whitelist event is not kind:1776" };
  if (otsAttestation.kind !== 1040)
    return { valid: false, reason: "OTS event is not kind:1040" };

  // 2. Verify signatures
  if (!verifyEvent(migration))
    return { valid: false, reason: "migration event signature invalid" };
  if (!verifyEvent(whitelist))
    return { valid: false, reason: "whitelist event signature invalid" };
  if (!verifyEvent(otsAttestation))
    return { valid: false, reason: "OTS event signature invalid" };

  // 3. Check kind:1777's pubkey matches kind:1776's p tag
  const whitelistedPubkey = whitelist.tags.find((t) => t[0] === "p")?.[1];
  if (migration.pubkey !== whitelistedPubkey)
    return {
      valid: false,
      reason: "migration pubkey does not match whitelisted recovery key",
    };

  // 4. Check kind:1777's e tag references the kind:1776 event
  const referencedWhitelistId = migration.tags.find((t) => t[0] === "e")?.[1];
  if (referencedWhitelistId !== whitelist.id)
    return {
      valid: false,
      reason: "migration does not reference the whitelist event",
    };

  // 5. Check kind:1040 attests to the kind:1776 event
  const attestedEventId = otsAttestation.tags.find((t) => t[0] === "e")?.[1];
  if (attestedEventId !== whitelist.id)
    return {
      valid: false,
      reason: "OTS attestation does not reference the whitelist event",
    };

  // 6. Verify OTS proof against whitelist event ID (content is base64-encoded)
  const proof = new Uint8Array(Buffer.from(otsAttestation.content, "base64"));
  const digest = hexToBytes(whitelist.id);
  if (!(await otsProvider.verify(proof, digest)))
    return { valid: false, reason: "OTS proof verification failed" };

  return { valid: true };
}

/**
 * Given multiple valid migration bundles for the same identity,
 * resolve which one wins based on earliest OTS timestamp.
 */
export interface MigrationBundle {
  migration: VerifiedEvent;
  whitelist: VerifiedEvent;
  ots: VerifiedEvent;
}

export async function resolveCompetingMigrations(
  bundles: MigrationBundle[],
  otsProvider: OTSProvider & {
    extractTimestamp(proof: Uint8Array): Promise<number | null>;
  }
): Promise<MigrationBundle | null> {
  if (bundles.length === 0) return null;

  let earliest: MigrationBundle | null = null;
  let earliestTimestamp = Infinity;

  for (const bundle of bundles) {
    const result = await verifyMigration(
      bundle.migration,
      bundle.whitelist,
      bundle.ots,
      otsProvider
    );
    if (!result.valid) continue;

    const proof = new Uint8Array(Buffer.from(bundle.ots.content, "base64"));
    const ts = await otsProvider.extractTimestamp(proof);
    if (ts !== null && ts < earliestTimestamp) {
      earliestTimestamp = ts;
      earliest = bundle;
    }
  }

  return earliest;
}
