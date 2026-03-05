import { finalizeEvent } from "nostr-tools/pure";
import type { VerifiedEvent } from "nostr-tools/pure";

/**
 * Create a kind:1776 whitelist event.
 * Signs with the current identity key, whitelisting a recovery pubkey.
 */
export function createWhitelistEvent(
  currentSk: Uint8Array,
  recoveryPubkey: string
): VerifiedEvent {
  return finalizeEvent(
    {
      kind: 1776,
      content: "",
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["p", recoveryPubkey],
        ["alt", "pubkey whitelisting event"],
      ],
    },
    currentSk
  );
}

/**
 * Create a kind:1777 migration event.
 * Signs with the recovery key, claiming migration from the old pubkey.
 */
export function createMigrationEvent(
  recoverySk: Uint8Array,
  oldPubkey: string,
  whitelistEventId: string,
  otsEventId: string,
  relays?: string[]
): VerifiedEvent {
  const tags: string[][] = [
    ["p", oldPubkey],
    ["e", whitelistEventId],
    ["proof", otsEventId],
    ["alt", "pubkey migration event"],
  ];
  if (relays && relays.length > 0) {
    tags.push(["relays", ...relays]);
  }
  return finalizeEvent(
    {
      kind: 1777,
      content: "",
      created_at: Math.floor(Date.now() / 1000),
      tags,
    },
    recoverySk
  );
}
