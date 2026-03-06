// src/client/interpreter.ts

import { npubEncode } from "nostr-tools/nip19";
import type { Event } from "nostr-tools/pure";
import { verifyEvent } from "nostr-tools/pure";
import type { IdentityStore } from "./state";

export class EventInterpreter {
  private store: IdentityStore;
  // OTS event ID → attested whitelist event ID
  private otsMap = new Map<string, string>();
  // Reverse: attested event ID → OTS event ID (O(1) lookup)
  private reverseOtsMap = new Map<string, string>();
  // Whitelist event ID → { pubkey, recoveryPubkey } — pending OTS linkage
  private pendingWhitelists = new Map<string, { pubkey: string; recoveryPubkey: string }>();

  constructor(store: IdentityStore) {
    this.store = store;
  }

  handleEvent(event: Event): string {
    // G7: Verify signatures on relay-delivered events (spec line 71)
    if ([1776, 1040, 1777].includes(event.kind)) {
      if (!verifyEvent(event)) {
        return `INVALID  kind:${event.kind} from ${this.short(event.pubkey)} — BAD SIGNATURE, dropped`;
      }
    }

    switch (event.kind) {
      case 0:
        return this.handleProfile(event);
      case 1:
        return this.handleNote(event);
      case 1776:
        return this.handleWhitelist(event);
      case 1040:
        return this.handleOTS(event);
      case 1777:
        return this.handleMigration(event);
      default:
        return "";
    }
  }

  private short(pubkey: string): string {
    return `${npubEncode(pubkey).slice(0, 12)}...`;
  }

  private nameOrShort(pubkey: string): string {
    const identity = this.store.getIdentity(pubkey);
    return identity?.name ?? this.short(pubkey);
  }

  private handleProfile(event: Event): string {
    try {
      const meta = JSON.parse(event.content);
      const name = meta.name ?? "unknown";
      this.store.handleProfile(event.pubkey, name);
      return `PROFILE  ${name} (${this.short(event.pubkey)})`;
    } catch {
      return `PROFILE  (invalid JSON) ${this.short(event.pubkey)}`;
    }
  }

  private handleNote(event: Event): string {
    const resolved = this.store.resolveIdentity(event.pubkey);
    const displayName = this.nameOrShort(resolved);
    const migrated = resolved !== event.pubkey;
    const suffix = migrated ? ` [posting as ${displayName} via migration]` : "";
    return `NOTE     ${migrated ? displayName : this.nameOrShort(event.pubkey)}${suffix}: "${event.content.slice(0, 80)}"`;
  }

  private handleWhitelist(event: Event): string {
    const recoveryPubkey = event.tags.find((t) => t[0] === "p")?.[1];
    if (!recoveryPubkey) return `WHITELIST (invalid: no p tag)`;

    // Check if we already have an OTS for this whitelist
    const otsEventId = this.findOtsForWhitelist(event.id);
    if (otsEventId) {
      this.store.handleWhitelist(event.pubkey, recoveryPubkey, event.id, otsEventId);
    } else {
      this.pendingWhitelists.set(event.id, { pubkey: event.pubkey, recoveryPubkey });
    }

    return `WHITELIST ${this.nameOrShort(event.pubkey)} whitelisted ${this.short(recoveryPubkey)} (kind:1776)`;
  }

  private handleOTS(event: Event): string {
    const attestedEventId = event.tags.find((t) => t[0] === "e")?.[1];
    if (!attestedEventId) return `OTS      (invalid: no e tag)`;
    this.otsMap.set(event.id, attestedEventId);
    this.reverseOtsMap.set(attestedEventId, event.id);

    // Complete pending whitelist
    const pending = this.pendingWhitelists.get(attestedEventId);
    if (pending) {
      this.store.handleWhitelist(pending.pubkey, pending.recoveryPubkey, attestedEventId, event.id);
      this.pendingWhitelists.delete(attestedEventId);
    }

    return `OTS      kind:1040 attests ${attestedEventId.slice(0, 8)}...`;
  }

  private handleMigration(event: Event): string {
    const oldPubkey = event.tags.find((t) => t[0] === "p")?.[1];
    const whitelistEventId = event.tags.find((t) => t[0] === "e")?.[1];
    const otsEventId = event.tags.find((t) => t[0] === "proof")?.[1];
    if (!oldPubkey || !whitelistEventId || !otsEventId) {
      return `MIGRATION (invalid tags)`;
    }

    // D6: kind:1777 without a registered kind:1776+kind:1040 is meaningless — drop it.
    // No buffering. If the whitelist arrives later, the user can re-publish kind:1777.
    const statusBefore = this.store.getIdentity(oldPubkey)?.migrationStatus ?? "none";
    this.store.handleMigration(event.pubkey, oldPubkey, whitelistEventId, otsEventId, event.id);
    const statusAfter = this.store.getIdentity(oldPubkey)?.migrationStatus ?? "none";

    const oldName = this.nameOrShort(oldPubkey);

    if (statusAfter === "competing") {
      return `MIGRATION *** COMPETING CLAIM: ${this.short(event.pubkey)} also claims ${oldName}! Needs OTS resolution ***`;
    }

    if (statusBefore === "none" && statusAfter === "pending") {
      return `MIGRATION *** ${this.short(event.pubkey)} claims identity of ${oldName} — DISPUTE PERIOD STARTED ***`;
    }

    if (statusAfter === "none") {
      return `MIGRATION ${this.short(event.pubkey)} tried to claim ${oldName} — DROPPED (no registered whitelist+OTS)`;
    }

    return `MIGRATION ${this.short(event.pubkey)} → ${oldName} (status: ${statusAfter})`;
  }

  private findOtsForWhitelist(whitelistEventId: string): string | null {
    return this.reverseOtsMap.get(whitelistEventId) ?? null;
  }
}
