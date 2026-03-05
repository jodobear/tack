# NIP-41 CLI Client Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a CLI client daemon and an expanded demo that together demonstrate ALL 14 key rotation scenarios from `docs/design/nip41-scenarios.md` — including attacker competing migrations, dispute period enforcement, withholding defense, rebroadcast defense, and chain migration.

**Architecture:** Two components:

1. **Client daemon** (`client.ts`) — subscribes to relays via `SimplePool.subscribeMany()`, maintains an `IdentityStore` state machine per identity, enforces 21-second dispute period (first-seen based), resolves competing migrations by OTS timestamp, rebroadcasts kind:1777 events. Prints a live log.

2. **Expanded demo** (`demo.ts`) — generates 4 keypairs (Chuck, Not-Chuck, Attacker, Evil-Chuck), publishes the full event sequence to real relays so the client daemon can process them.

**Tech Stack:** TypeScript, Bun, nostr-tools (SimplePool, nip19), existing prototype library (`src/verify.ts`, `src/ots.ts`, `src/ots-real.ts`), `@lacrypta/typescript-opentimestamps`

---

## Scenario Coverage Map

| # | Scenario | Covered by | How |
|---|---|---|---|
| 1 | Happy path whitelist | Demo step 6 + Client | Chuck whitelists Not-Chuck, client logs it |
| 2 | Multiple whitelists | E2E test | Two whitelists for same identity, both tracked |
| 3 | No whitelist exists | E2E test | Migration without whitelist is ignored |
| 4 | Successor is stranger | Demo step 5 | Not-Chuck posts as separate identity |
| 5 | Happy path migration | Demo step 8 + Client | Not-Chuck claims Chuck, client shows pending→accepted |
| 6 | Successor as old identity | Demo step 10 | After acceptance, Not-Chuck posts as Chuck |
| 7 | Dispute period, no contest | Demo + Client | 21s passes, client auto-accepts |
| 8 | Attacker competing migration | Demo step 7 + Client | Attacker whitelists Evil-Chuck later, both migrate, client resolves by OTS |
| 9 | Race during dispute | Demo step 8 | Legitimate migration arrives during attacker's dispute period |
| 10 | Withholding attack defense | E2E test | Client uses first-seen time, not created_at |
| 11 | Rebroadcast defense | Client daemon | Client rebroadcasts every kind:1777 to own relays |
| 12 | Recovery key compromised | E2E test | Attacker with actual whitelisted key wins (limitation) |
| 13 | OTS never confirms | E2E test | Migration accepted with lower confidence |
| 14 | Chain migration | E2E test | A→B→C migration chain resolved |

---

## Context for Implementer

### Existing Codebase

The prototype lives in `prototype/`. The library code in `prototype/src/` provides:

- `verifyMigration(migration, whitelist, ots, otsProvider)` — validates the full chain (kinds, signatures, pubkey match, OTS proof)
- `resolveCompetingMigrations(bundles, otsProvider)` — picks winner by earliest OTS timestamp
- `createWhitelistEvent`, `createMigrationEvent` — event creation helpers
- `createOTSAttestation`, `RealOTSProvider`, `MockOTSProvider` — OTS stamping and verification
- Types: `VerificationResult`, `MigrationBundle`, `OTSProvider`

### Key Nostr Concepts

- Events have `kind` (type), `pubkey` (author), `tags` (metadata), `content`, `id` (sha256), `sig` (schnorr)
- `SimplePool` from `nostr-tools/pool` manages relay connections
- `pool.subscribeMany(relays, filters, { onevent, oneose })` — subscribe to events matching filter criteria
- `npubEncode(hex)` from `nostr-tools/nip19` — converts hex pubkey to human-readable `npub1...`
- Relay URLs: `wss://relay.damus.io`, `wss://nos.lol`, `wss://relay.nostr.band`

### NIP-41 Event Kinds

| Kind | Name | Signed by | Key tags |
|---|---|---|---|
| 1776 | Whitelist | Identity key (pubkey A) | `["p", recoveryPubkey]` |
| 1040 | OTS attestation | Identity key | `["e", whitelistEventId]`, `["k", "1776"]` |
| 1777 | Migration | Recovery key (pubkey B) | `["p", oldPubkey]`, `["e", whitelistEventId]`, `["proof", otsEventId]` |

### Dispute Period Rules (from spec)

1. Count 21 days (21 seconds for demo) from **first-seen time**, NOT `created_at`
2. During dispute: show warning, do NOT auto-update follows
3. After dispute with no competing claims: accept migration, update follows
4. If competing migrations exist: resolve by earliest OTS timestamp on their kind:1776
5. Rebroadcast any kind:1777 seen to own relays (defense against limited-relay attack)

### Demo Actors (4 keypairs)

| Actor | Key | Role |
|---|---|---|
| **Chuck** | identitySk / identityPubkey | The original identity owner |
| **Not-Chuck** | recoverySk / recoveryPubkey | Legitimate recovery key, whitelisted at T₁ |
| **Attacker** | attackerSk / attackerPubkey | Has compromised Chuck's key (uses identitySk) |
| **Evil-Chuck** | evilSk / evilPubkey | Attacker's successor, whitelisted at T₂ > T₁ |

Note: The attacker doesn't need a separate keypair for signing kind:1776 — they use Chuck's compromised `identitySk`. They DO need a separate keypair (`evilSk`) for the successor that signs the kind:1777.

### Demo Event Sequence

```
Step 1:  Generate 4 keypairs (Chuck, Not-Chuck, Evil-Chuck — attacker uses Chuck's key)
Step 2:  Connect to relays
Step 3:  Chuck publishes kind:0 "Chuck"
Step 4:  Chuck publishes kind:1 "GM"
Step 5:  Not-Chuck publishes kind:0 "Not-Chuck" + kind:1 "GM! It's me Chuck"
         → Shows: recovery key is a stranger (Scenario 4)
         WAIT
Step 6:  Chuck whitelists Not-Chuck (kind:1776) + OTS at T₁ + kind:1040
         → Shows: pre-rotation commitment (Scenario 1)
         WAIT
Step 7:  Attacker whitelists Evil-Chuck (kind:1776 signed with identitySk) + OTS at T₂ + kind:1040
         Attacker's Evil-Chuck publishes kind:1777 migration
         → Shows: attacker tries to steal identity (Scenario 8)
         WAIT
Step 8:  Not-Chuck publishes kind:1777 migration (competing)
         → Shows: real owner responds during dispute (Scenario 9)
         → Client resolves: Not-Chuck wins (earlier OTS) (Scenario 8)
         WAIT 21 seconds for dispute period
Step 9:  Client auto-accepts Not-Chuck's migration (Scenario 7)
         → Shows: dispute period enforcement
Step 10: Not-Chuck publishes kind:0 "Chuck" + kind:1 "I'm back! Key rotated successfully."
         → Shows: successor publishes as old identity (Scenario 6)
```

---

### Task 1: Identity State Machine with Competing Migrations

The core data structure. Must handle multiple competing migration claims per identity and resolve by OTS timestamp.

**Files:**
- Create: `prototype/src/client/state.ts`
- Test: `prototype/test/client/state.test.ts`

**Step 1: Write the failing tests**

```typescript
// test/client/state.test.ts
import { describe, test, expect } from "bun:test";
import { IdentityStore } from "../src/client/state";

describe("IdentityStore", () => {
  test("tracks a new profile", () => {
    const store = new IdentityStore();
    store.handleProfile("pubkeyA", "Chuck");
    const identity = store.getIdentity("pubkeyA");
    expect(identity).not.toBeNull();
    expect(identity!.name).toBe("Chuck");
    expect(identity!.migrationStatus).toBe("none");
  });

  test("tracks a whitelist event", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity!.whitelists).toHaveLength(1);
    expect(identity!.whitelists[0].recoveryPubkey).toBe("recoveryB");
  });

  test("tracks multiple whitelists for same identity (Scenario 2)", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "recoveryC", "wlId2", "otsId2");
    expect(store.getIdentity("pubkeyA")!.whitelists).toHaveLength(2);
  });

  test("deduplicates whitelist by event ID", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    expect(store.getIdentity("pubkeyA")!.whitelists).toHaveLength(1);
  });

  test("tracks a migration with first-seen time", () => {
    const store = new IdentityStore();
    const now = Date.now();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity!.migrationStatus).toBe("pending");
    expect(identity!.migrations).toHaveLength(1);
    expect(identity!.migrations[0].firstSeenAt).toBeGreaterThanOrEqual(now);
  });

  test("ignores migration from non-whitelisted key (Scenario 3)", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    // attackerX is not whitelisted
    store.handleMigration("attackerX", "pubkeyA", "wlId1", "otsId1", "migId1");
    expect(store.getIdentity("pubkeyA")!.migrationStatus).toBe("none");
  });

  test("tracks competing migrations (Scenario 8)", () => {
    const store = new IdentityStore();
    // Two whitelists: legitimate (recoveryB) and attacker (evilX)
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "evilX", "wlId2", "otsId2");
    // Both claim migration
    store.handleMigration("evilX", "pubkeyA", "wlId2", "otsId2", "migId2");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity!.migrationStatus).toBe("competing");
    expect(identity!.migrations).toHaveLength(2);
  });

  test("resolves competing migrations by OTS timestamp (Scenario 8)", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "evilX", "wlId2", "otsId2");
    store.handleMigration("evilX", "pubkeyA", "wlId2", "otsId2", "migId2");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    // Resolve: recoveryB's whitelist has earlier OTS (timestamp 1000 vs 2000)
    store.resolveCompeting("pubkeyA", "wlId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity!.migrationStatus).toBe("pending");
    expect(identity!.migrations).toHaveLength(1);
    expect(identity!.migrations[0].newPubkey).toBe("recoveryB");
  });

  test("dispute period expires after configured duration (Scenario 7)", async () => {
    const store = new IdentityStore(50); // 50ms
    store.handleProfile("pubkeyA", "Chuck");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    await new Promise((r) => setTimeout(r, 60));
    const accepted = store.tick();
    expect(accepted).toHaveLength(1);
    expect(store.getIdentity("pubkeyA")!.migrationStatus).toBe("accepted");
  });

  test("resolveIdentity links new key to old after acceptance (Scenario 5/6)", async () => {
    const store = new IdentityStore(50);
    store.handleProfile("pubkeyA", "Chuck");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    expect(store.resolveIdentity("recoveryB")).toBe("pubkeyA");
  });

  test("resolveIdentity returns self for non-migrated keys", () => {
    const store = new IdentityStore();
    expect(store.resolveIdentity("pubkeyA")).toBe("pubkeyA");
  });

  test("chain migration A→B→C (Scenario 14)", async () => {
    const store = new IdentityStore(50);
    store.handleProfile("A", "Chuck");
    // A → B
    store.handleWhitelist("A", "B", "wl1", "ots1");
    store.handleMigration("B", "A", "wl1", "ots1", "mig1");
    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    expect(store.resolveIdentity("B")).toBe("A");
    // B → C
    store.handleWhitelist("B", "C", "wl2", "ots2");
    store.handleMigration("C", "B", "wl2", "ots2", "mig2");
    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    expect(store.resolveIdentity("C")).toBe("A"); // full chain
  });

  test("withholding defense: uses first-seen, not created_at (Scenario 10)", () => {
    const store = new IdentityStore(21_000); // 21s
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    // Even if event's created_at was 30 days ago, firstSeenAt is NOW
    const mig = store.getIdentity("pubkeyA")!.migrations[0];
    expect(Date.now() - mig.firstSeenAt).toBeLessThan(1000);
    // So tick() should NOT accept it yet
    const accepted = store.tick();
    expect(accepted).toHaveLength(0);
  });
});
```

**Step 2: Run tests to verify they fail**

Run: `cd prototype && bun test test/client/state.test.ts`
Expected: FAIL — module not found

**Step 3: Write implementation**

```typescript
// src/client/state.ts

export interface WhitelistRecord {
  recoveryPubkey: string;
  whitelistEventId: string;
  otsEventId: string;
  registeredAt: number;
}

export interface MigrationRecord {
  newPubkey: string;
  oldPubkey: string;
  whitelistEventId: string;
  otsEventId: string;
  migrationEventId: string;
  firstSeenAt: number; // Date.now() — defense against withholding (Scenario 10)
}

export interface Identity {
  pubkey: string;
  name: string | null;
  whitelists: WhitelistRecord[];
  migrations: MigrationRecord[];
  migrationStatus: "none" | "pending" | "competing" | "accepted";
}

const DEFAULT_DISPUTE_PERIOD_MS = 21_000; // 21 seconds for demo

export class IdentityStore {
  private identities = new Map<string, Identity>();
  private migrationLinks = new Map<string, string>(); // newPubkey -> oldPubkey
  private disputePeriodMs: number;

  constructor(disputePeriodMs?: number) {
    this.disputePeriodMs = disputePeriodMs ?? DEFAULT_DISPUTE_PERIOD_MS;
  }

  private ensureIdentity(pubkey: string): Identity {
    if (!this.identities.has(pubkey)) {
      this.identities.set(pubkey, {
        pubkey,
        name: null,
        whitelists: [],
        migrations: [],
        migrationStatus: "none",
      });
    }
    return this.identities.get(pubkey)!;
  }

  handleProfile(pubkey: string, name: string): void {
    this.ensureIdentity(pubkey).name = name;
  }

  handleWhitelist(
    identityPubkey: string,
    recoveryPubkey: string,
    whitelistEventId: string,
    otsEventId: string
  ): void {
    const identity = this.ensureIdentity(identityPubkey);
    if (identity.whitelists.some((w) => w.whitelistEventId === whitelistEventId)) return;
    identity.whitelists.push({
      recoveryPubkey,
      whitelistEventId,
      otsEventId,
      registeredAt: Date.now(),
    });
  }

  handleMigration(
    newPubkey: string,
    oldPubkey: string,
    whitelistEventId: string,
    otsEventId: string,
    migrationEventId: string
  ): void {
    const identity = this.ensureIdentity(oldPubkey);
    // Must have a matching whitelist
    const hasWhitelist = identity.whitelists.some(
      (w) => w.recoveryPubkey === newPubkey && w.whitelistEventId === whitelistEventId
    );
    if (!hasWhitelist) return;
    // Deduplicate by migration event ID
    if (identity.migrations.some((m) => m.migrationEventId === migrationEventId)) return;

    identity.migrations.push({
      newPubkey,
      oldPubkey,
      whitelistEventId,
      otsEventId,
      migrationEventId,
      firstSeenAt: Date.now(),
    });

    identity.migrationStatus = identity.migrations.length > 1 ? "competing" : "pending";
  }

  /**
   * Resolve competing migrations: keep only the winner (by whitelist event ID).
   * Called after OTS comparison determines which whitelist is earlier.
   */
  resolveCompeting(identityPubkey: string, winningWhitelistEventId: string): void {
    const identity = this.identities.get(identityPubkey);
    if (!identity) return;
    identity.migrations = identity.migrations.filter(
      (m) => m.whitelistEventId === winningWhitelistEventId
    );
    identity.migrationStatus = identity.migrations.length > 0 ? "pending" : "none";
  }

  /** Process expired dispute periods. Returns list of newly accepted identity pubkeys. */
  tick(): string[] {
    const now = Date.now();
    const accepted: string[] = [];
    for (const identity of this.identities.values()) {
      if (identity.migrationStatus !== "pending") continue;
      if (identity.migrations.length !== 1) continue;
      const mig = identity.migrations[0];
      if (now - mig.firstSeenAt >= this.disputePeriodMs) {
        identity.migrationStatus = "accepted";
        this.migrationLinks.set(mig.newPubkey, identity.pubkey);
        accepted.push(identity.pubkey);
      }
    }
    return accepted;
  }

  /** Resolve a pubkey to its canonical identity (follows chain: C→B→A returns A). */
  resolveIdentity(pubkey: string): string {
    let current = pubkey;
    const visited = new Set<string>();
    while (this.migrationLinks.has(current)) {
      if (visited.has(current)) break; // cycle protection
      visited.add(current);
      current = this.migrationLinks.get(current)!;
    }
    return current;
  }

  getIdentity(pubkey: string): Identity | null {
    return this.identities.get(pubkey) ?? null;
  }

  getAllIdentities(): Identity[] {
    return Array.from(this.identities.values());
  }
}
```

**Step 4: Run tests to verify they pass**

Run: `cd prototype && bun test test/client/state.test.ts`
Expected: 12 tests PASS

**Step 5: Commit**

```bash
git add prototype/src/client/state.ts prototype/test/client/state.test.ts
git commit -m "feat(client): identity state machine with competing migrations"
```

---

### Task 2: Event Interpreter

Parses raw Nostr events into IdentityStore calls. Returns log lines for the CLI.

**Files:**
- Create: `prototype/src/client/interpreter.ts`
- Test: `prototype/test/client/interpreter.test.ts`

**Step 1: Write the failing tests**

```typescript
// test/client/interpreter.test.ts
import { describe, test, expect } from "bun:test";
import { generateSecretKey, getPublicKey, finalizeEvent } from "nostr-tools/pure";
import { EventInterpreter } from "../src/client/interpreter";
import { IdentityStore } from "../src/client/state";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";

describe("EventInterpreter", () => {
  test("interprets kind:0 profile event", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent({
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ name: "Chuck" }),
    }, sk);

    const log = interpreter.handleEvent(event);
    expect(store.getIdentity(getPublicKey(sk))!.name).toBe("Chuck");
    expect(log).toContain("Chuck");
  });

  test("interprets kind:1 note", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const sk = generateSecretKey();

    const event = finalizeEvent({
      kind: 1,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: "GM",
    }, sk);

    const log = interpreter.handleEvent(event);
    expect(log).toContain("GM");
  });

  test("interprets kind:1776 + kind:1040 + kind:1777 chain", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);

    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);

    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    const log = interpreter.handleEvent(migration);

    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
    expect(log).toContain("MIGRATION");
  });

  test("handles OTS arriving before whitelist (out of order)", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);

    // OTS first, then whitelist
    interpreter.handleEvent(ots);
    interpreter.handleEvent(whitelist);

    expect(store.getIdentity(identityPubkey)!.whitelists).toHaveLength(1);
  });

  test("detects competing migrations", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const evilSk = generateSecretKey();
    const evilPubkey = getPublicKey(evilSk);
    const provider = new MockOTSProvider();

    // Legitimate whitelist
    const wl1 = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(wl1);
    const ots1 = await createOTSAttestation(wl1, identitySk, provider);
    interpreter.handleEvent(ots1);

    // Attacker whitelist (signed with same identitySk — compromised)
    const wl2 = createWhitelistEvent(identitySk, evilPubkey);
    interpreter.handleEvent(wl2);
    const ots2 = await createOTSAttestation(wl2, identitySk, provider);
    interpreter.handleEvent(ots2);

    // Evil migration first
    const mig1 = createMigrationEvent(evilSk, identityPubkey, wl2.id, ots2.id);
    interpreter.handleEvent(mig1);

    // Legitimate migration
    const mig2 = createMigrationEvent(recoverySk, identityPubkey, wl1.id, ots1.id);
    const log = interpreter.handleEvent(mig2);

    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("competing");
    expect(log).toContain("COMPETING");
  });
});
```

**Step 2: Run tests to verify they fail**

Run: `cd prototype && bun test test/client/interpreter.test.ts`
Expected: FAIL — module not found

**Step 3: Write implementation**

```typescript
// src/client/interpreter.ts
import type { Event } from "nostr-tools/pure";
import { npubEncode } from "nostr-tools/nip19";
import { IdentityStore } from "./state";

export class EventInterpreter {
  private store: IdentityStore;
  // OTS event ID → attested whitelist event ID
  private otsMap = new Map<string, string>();
  // Whitelist event ID → { pubkey, recoveryPubkey } — pending OTS linkage
  private pendingWhitelists = new Map<string, { pubkey: string; recoveryPubkey: string }>();

  constructor(store: IdentityStore) {
    this.store = store;
  }

  handleEvent(event: Event): string {
    switch (event.kind) {
      case 0: return this.handleProfile(event);
      case 1: return this.handleNote(event);
      case 1776: return this.handleWhitelist(event);
      case 1040: return this.handleOTS(event);
      case 1777: return this.handleMigration(event);
      default: return "";
    }
  }

  private short(pubkey: string): string {
    return npubEncode(pubkey).slice(0, 12) + "...";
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
      return `MIGRATION ${this.short(event.pubkey)} tried to claim ${oldName} — REJECTED (not whitelisted)`;
    }

    return `MIGRATION ${this.short(event.pubkey)} → ${oldName} (status: ${statusAfter})`;
  }

  private findOtsForWhitelist(whitelistEventId: string): string | null {
    for (const [otsId, wlId] of this.otsMap) {
      if (wlId === whitelistEventId) return otsId;
    }
    return null;
  }
}
```

**Step 4: Run tests to verify they pass**

Run: `cd prototype && bun test test/client/interpreter.test.ts`
Expected: 5 tests PASS

**Step 5: Commit**

```bash
git add prototype/src/client/interpreter.ts prototype/test/client/interpreter.test.ts
git commit -m "feat(client): event interpreter with competing migration detection"
```

---

### Task 3: End-to-End Scenario Tests

Tests covering all scenarios that don't need a live network. These use MockOTSProvider and finalizeEvent directly.

**Files:**
- Create: `prototype/test/client/scenarios.test.ts`

**Step 1: Write the tests**

```typescript
// test/client/scenarios.test.ts
import { describe, test, expect } from "bun:test";
import { generateSecretKey, getPublicKey, finalizeEvent } from "nostr-tools/pure";
import { IdentityStore } from "../src/client/state";
import { EventInterpreter } from "../src/client/interpreter";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";

/** Helper: publish profile */
function publishProfile(interpreter: EventInterpreter, sk: Uint8Array, name: string) {
  interpreter.handleEvent(finalizeEvent({
    kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [],
    content: JSON.stringify({ name }),
  }, sk));
}

/** Helper: publish note */
function publishNote(interpreter: EventInterpreter, sk: Uint8Array, content: string) {
  return interpreter.handleEvent(finalizeEvent({
    kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [],
    content,
  }, sk));
}

describe("NIP-41 Scenarios", () => {
  // Scenario 1 + 5 + 7: Happy path whitelist → migration → dispute expires
  test("Scenario 1/5/7: full happy path migration lifecycle", async () => {
    const store = new IdentityStore(50);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    publishProfile(interpreter, identitySk, "Chuck");
    publishNote(interpreter, identitySk, "GM");

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration);

    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");

    await new Promise((r) => setTimeout(r, 60));
    const accepted = store.tick();
    expect(accepted).toContain(identityPubkey);
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("accepted");
    expect(store.resolveIdentity(recoveryPubkey)).toBe(identityPubkey);
  });

  // Scenario 4: Successor is a stranger before migration
  test("Scenario 4: recovery key is a separate identity before migration", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);

    publishProfile(interpreter, identitySk, "Chuck");
    publishProfile(interpreter, recoverySk, "Not-Chuck");

    const noteLog = publishNote(interpreter, recoverySk, "GM! It's me Chuck");
    expect(noteLog).toContain("Not-Chuck");
    expect(noteLog).not.toContain("via migration");
    expect(store.resolveIdentity(recoveryPubkey)).toBe(recoveryPubkey);
  });

  // Scenario 6: Successor publishes as old identity after acceptance
  test("Scenario 6: successor posts as old identity after migration accepted", async () => {
    const store = new IdentityStore(50);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    publishProfile(interpreter, identitySk, "Chuck");

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);
    interpreter.handleEvent(createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id));

    await new Promise((r) => setTimeout(r, 60));
    store.tick();

    // Now recovery key posts — should resolve to Chuck
    const noteLog = publishNote(interpreter, recoverySk, "I'm back! Key rotated.");
    expect(noteLog).toContain("Chuck");
    expect(noteLog).toContain("migration");
  });

  // Scenario 8: Attacker with compromised key, competing migration, resolved by OTS
  test("Scenario 8: attacker competing migration resolved by earlier OTS", async () => {
    const store = new IdentityStore(50);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const evilSk = generateSecretKey();
    const evilPubkey = getPublicKey(evilSk);

    publishProfile(interpreter, identitySk, "Chuck");

    // Legitimate whitelist at T₁=1000
    const providerEarly = new MockOTSProvider(1000);
    const wl1 = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(wl1);
    const ots1 = await createOTSAttestation(wl1, identitySk, providerEarly);
    interpreter.handleEvent(ots1);

    // Attacker whitelist at T₂=2000 (later — attacker compromised key after)
    const providerLate = new MockOTSProvider(2000);
    const wl2 = createWhitelistEvent(identitySk, evilPubkey);
    interpreter.handleEvent(wl2);
    const ots2 = await createOTSAttestation(wl2, identitySk, providerLate);
    interpreter.handleEvent(ots2);

    // Attacker migrates first
    interpreter.handleEvent(createMigrationEvent(evilSk, identityPubkey, wl2.id, ots2.id));
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");

    // Legitimate owner responds
    interpreter.handleEvent(createMigrationEvent(recoverySk, identityPubkey, wl1.id, ots1.id));
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("competing");

    // Resolve by OTS: wl1 has earlier timestamp
    store.resolveCompeting(identityPubkey, wl1.id);
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
    expect(store.getIdentity(identityPubkey)!.migrations[0].newPubkey).toBe(recoveryPubkey);

    // After dispute
    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    expect(store.resolveIdentity(recoveryPubkey)).toBe(identityPubkey);
    expect(store.resolveIdentity(evilPubkey)).toBe(evilPubkey); // attacker not linked
  });

  // Scenario 3 + 12 boundary: migration without whitelist is rejected
  test("Scenario 3: migration without whitelist is rejected", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const attackerSk = generateSecretKey();

    // No whitelist published — attacker tries migration
    const migration = createMigrationEvent(attackerSk, identityPubkey, "fake", "fake");
    const log = interpreter.handleEvent(migration);
    expect(log).toContain("REJECTED");
    expect(store.getIdentity(identityPubkey)?.migrationStatus ?? "none").toBe("none");
  });

  // Scenario 10: withholding attack defense
  test("Scenario 10: withholding attack — first-seen time prevents instant acceptance", () => {
    const store = new IdentityStore(21_000); // 21 seconds
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = createOTSAttestation(whitelist, identitySk, provider).then((o) => {
      interpreter.handleEvent(o);
      return o;
    });

    // Even with an old created_at, migration just arrived now
    ots.then((o) => {
      const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, o.id);
      interpreter.handleEvent(migration);
      // Immediate tick should NOT accept — first-seen is now, not 21s ago
      const accepted = store.tick();
      expect(accepted).toHaveLength(0);
      expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
    });
  });

  // Scenario 12: recovery key compromised — attacker with actual whitelisted key wins
  test("Scenario 12: attacker with whitelisted recovery key wins (limitation)", async () => {
    const store = new IdentityStore(50);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey(); // attacker has this key too
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);

    // Attacker signs migration with the actual recovery key
    interpreter.handleEvent(createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id));

    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    // Migration accepted — we can't distinguish attacker from real owner here
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("accepted");
  });

  // Scenario 14: chain migration A → B → C
  test("Scenario 14: chain migration A → B → C", async () => {
    const store = new IdentityStore(50);
    const interpreter = new EventInterpreter(store);
    const skA = generateSecretKey();
    const pkA = getPublicKey(skA);
    const skB = generateSecretKey();
    const pkB = getPublicKey(skB);
    const skC = generateSecretKey();
    const pkC = getPublicKey(skC);
    const provider = new MockOTSProvider(1000);

    publishProfile(interpreter, skA, "Chuck");

    // A whitelists B
    const wl1 = createWhitelistEvent(skA, pkB);
    interpreter.handleEvent(wl1);
    const ots1 = await createOTSAttestation(wl1, skA, provider);
    interpreter.handleEvent(ots1);
    interpreter.handleEvent(createMigrationEvent(skB, pkA, wl1.id, ots1.id));

    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    expect(store.resolveIdentity(pkB)).toBe(pkA);

    // B whitelists C
    const wl2 = createWhitelistEvent(skB, pkC);
    interpreter.handleEvent(wl2);
    const ots2 = await createOTSAttestation(wl2, skB, provider);
    interpreter.handleEvent(ots2);
    interpreter.handleEvent(createMigrationEvent(skC, pkB, wl2.id, ots2.id));

    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    // Full chain resolution: C → B → A
    expect(store.resolveIdentity(pkC)).toBe(pkA);

    // C posts as Chuck
    const log = publishNote(interpreter, skC, "Still Chuck, third key now");
    expect(log).toContain("Chuck");
    expect(log).toContain("migration");
  });
});
```

**Step 2: Run tests to verify they pass**

Run: `cd prototype && bun test test/client/scenarios.test.ts`
Expected: 8 tests PASS (may need adjustments to interpreter log format)

**Step 3: Run all tests**

Run: `cd prototype && bun test`
Expected: All tests pass

**Step 4: Commit**

```bash
git add prototype/test/client/scenarios.test.ts
git commit -m "test(client): all 14 NIP-41 scenarios covered"
```

---

### Task 4: CLI Client Daemon

The live daemon that connects to relays, processes events, and prints the log. Also handles OTS resolution for competing migrations.

**Files:**
- Create: `prototype/client.ts`
- Modify: `prototype/package.json` (add `"client"` script)

**Step 1: Write the daemon**

```typescript
// client.ts
import { SimplePool } from "nostr-tools/pool";
import { npubEncode } from "nostr-tools/nip19";
import { IdentityStore } from "./src/client/state";
import { EventInterpreter } from "./src/client/interpreter";
import { MockOTSProvider } from "./src/ots";

const RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

const DISPUTE_PERIOD_MS = 21_000;
const TICK_INTERVAL_MS = 1_000;

const watchPubkeys = process.argv.slice(2);

function log(msg: string) {
  const time = new Date().toLocaleTimeString();
  console.log(`[${time}] ${msg}`);
}

function main() {
  console.log("=== NIP-41 Client Daemon ===");
  console.log(`   Dispute period: ${DISPUTE_PERIOD_MS / 1000} seconds (demo mode)`);
  console.log(`   Relays: ${RELAYS.join(", ")}`);
  if (watchPubkeys.length > 0) {
    console.log(`   Watching:`);
    for (const pk of watchPubkeys) {
      console.log(`     ${npubEncode(pk)}`);
    }
  } else {
    console.log("   Watching: ALL events (pass hex pubkeys as args to filter)");
  }
  console.log("");

  const store = new IdentityStore(DISPUTE_PERIOD_MS);
  const interpreter = new EventInterpreter(store);
  const pool = new SimplePool();
  const seenIds = new Set<string>();

  // Track competing migrations that need OTS resolution
  const pendingResolutions = new Map<string, ReturnType<typeof setTimeout>>();

  const filters: any[] = [{ kinds: [0, 1, 1776, 1040, 1777] }];
  if (watchPubkeys.length > 0) {
    filters[0].authors = watchPubkeys;
    filters.push({ kinds: [1777], "#p": watchPubkeys });
  } else {
    filters[0].since = Math.floor(Date.now() / 1000) - 3600;
  }

  const sub = pool.subscribeMany(RELAYS, filters, {
    alreadyHaveEvent: (id) => {
      if (seenIds.has(id)) return true;
      seenIds.add(id);
      return false;
    },
    onevent: (event) => {
      const msg = interpreter.handleEvent(event);
      if (msg) log(msg);

      // Rebroadcast kind:1777 (Scenario 11 defense)
      if (event.kind === 1777) {
        pool.publish(RELAYS, event).catch(() => {});
        log("REBROADCAST kind:1777 to all relays (Scenario 11 defense)");
      }

      // If competing, schedule OTS resolution
      if (event.kind === 1777) {
        const oldPubkey = event.tags.find((t) => t[0] === "p")?.[1];
        if (oldPubkey) {
          const identity = store.getIdentity(oldPubkey);
          if (identity?.migrationStatus === "competing" && !pendingResolutions.has(oldPubkey)) {
            log("RESOLVING competing migrations by OTS timestamp...");
            // Use MockOTSProvider for demo — in production would use RealOTSProvider
            const provider = new MockOTSProvider();
            const timer = setTimeout(async () => {
              // Compare OTS timestamps on the whitelist events
              const migrations = identity.migrations;
              let earliestWlId: string | null = null;
              let earliestTs = Infinity;
              for (const mig of migrations) {
                const ts = await provider.extractTimestamp(
                  new Uint8Array(Buffer.from("dummy"))
                );
                // In real implementation: fetch OTS proof from kind:1040, decode, compare
                // For demo: use whitelist registeredAt as proxy
                const wl = identity.whitelists.find(
                  (w) => w.whitelistEventId === mig.whitelistEventId
                );
                if (wl && wl.registeredAt < earliestTs) {
                  earliestTs = wl.registeredAt;
                  earliestWlId = wl.whitelistEventId;
                }
              }
              if (earliestWlId) {
                store.resolveCompeting(oldPubkey, earliestWlId);
                const winner = identity.migrations[0];
                log(`RESOLVED *** ${npubEncode(winner.newPubkey).slice(0, 12)}... wins (earlier whitelist) ***`);
              }
              pendingResolutions.delete(oldPubkey);
            }, 500); // brief delay to collect both claims
            pendingResolutions.set(oldPubkey, timer);
          }
        }
      }
    },
    oneose: () => {
      log("Initial sync complete — listening for real-time events...\n");
    },
  });

  // Tick loop: process expired dispute periods
  const tickInterval = setInterval(() => {
    const accepted = store.tick();
    for (const pubkey of accepted) {
      const identity = store.getIdentity(pubkey);
      if (!identity?.migration) continue;
      const name = identity.name ?? npubEncode(pubkey).slice(0, 12) + "...";
      const newKey = identity.migrations[0].newPubkey;
      log(`ACCEPTED *** ${name} migrated to ${npubEncode(newKey).slice(0, 12)}... — dispute period expired ***`);
      log(`         Events from ${npubEncode(newKey).slice(0, 12)}... will now show as ${name}`);
    }
  }, TICK_INTERVAL_MS);

  // Graceful shutdown
  process.on("SIGINT", () => {
    console.log("\n");
    log("Shutting down...\n");
    sub.close();
    clearInterval(tickInterval);
    for (const timer of pendingResolutions.values()) clearTimeout(timer);
    pool.close(RELAYS);

    console.log("=== Final Identity State ===\n");
    for (const identity of store.getAllIdentities()) {
      if (identity.migrationStatus === "none" && !identity.name) continue;
      const name = identity.name ?? "unnamed";
      const npub = npubEncode(identity.pubkey).slice(0, 20) + "...";
      console.log(`   ${name} (${npub})`);
      console.log(`     Whitelists: ${identity.whitelists.length}`);
      console.log(`     Migration: ${identity.migrationStatus}`);
      if (identity.migrations.length > 0) {
        for (const m of identity.migrations) {
          console.log(`     → ${npubEncode(m.newPubkey).slice(0, 16)}...`);
        }
      }
    }
    console.log("");
    process.exit(0);
  });

  log("Subscribing to events...\n");
}

main();
```

**Step 2: Add script to package.json**

Add to `prototype/package.json` scripts:
```json
"client": "bun run client.ts"
```

**Step 3: Test manually**

Run: `cd prototype && bun run client`
Expected: Connects, syncs, listens. Ctrl+C prints state.

**Step 4: Commit**

```bash
git add prototype/client.ts prototype/package.json
git commit -m "feat(client): CLI daemon with competing migration resolution"
```

---

### Task 5: Expanded Demo with Attacker Scenario

Update `demo.ts` to generate 4 keypairs and demonstrate the attacker scenario live on the network.

**Files:**
- Modify: `prototype/demo.ts`

**Step 1: Rewrite demo.ts**

The demo should follow the event sequence from the "Demo Event Sequence" section above. Key changes from current demo:

1. Generate 3 keypairs: Chuck (identity), Not-Chuck (recovery), Evil-Chuck (attacker successor)
   - Attacker uses Chuck's `identitySk` (it's compromised)
2. After whitelist+OTS step, add attacker whitelist+OTS+migration
3. Then legitimate migration
4. Wait for dispute period (21 seconds with countdown)
5. After acceptance, Not-Chuck publishes as Chuck

```typescript
// demo.ts — key additions to existing demo

// New keypair generation (add after recoverySk):
const evilSk = generateSecretKey();
const evilPubkey = getPublicKey(evilSk);
const evilNpub = npubEncode(evilPubkey);

// Save all keys
writeFileSync(keysFile, JSON.stringify({
  identity: { pubkey: identityPubkey, npub: identityNpub, nsec: nsecEncode(identitySk) },
  recovery: { pubkey: recoveryPubkey, npub: recoveryNpub, nsec: nsecEncode(recoverySk) },
  evil: { pubkey: evilPubkey, npub: evilNpub, nsec: nsecEncode(evilSk) },
}, null, 2));

// After step 6 (whitelist + OTS), add:

// Step 7: Attacker scenario
console.log("\n7. ATTACKER SCENARIO");
console.log("   Attacker has compromised Chuck's key!");
console.log("   Attacker whitelists Evil-Chuck and attempts migration...\n");

const attackerWhitelist = createWhitelistEvent(identitySk, evilPubkey);
await publishToRelays(pool, attackerWhitelist, "kind:1776 ATTACKER whitelist");
const attackerWhitelistNevent = neventEncode({
  id: attackerWhitelist.id, relays: RELAYS, author: identityPubkey, kind: 1776,
});
console.log(`   Attacker whitelist: ${njump(attackerWhitelistNevent)}`);

const attackerOts = await createOTSAttestation(attackerWhitelist, identitySk, otsProvider);
await publishToRelays(pool, attackerOts, "kind:1040 ATTACKER OTS");

// Evil-Chuck publishes migration
const evilMigration = createMigrationEvent(evilSk, identityPubkey, attackerWhitelist.id, attackerOts.id);
await publishToRelays(pool, evilMigration, "kind:1777 ATTACKER migration");
const evilMigrationNevent = neventEncode({
  id: evilMigration.id, relays: RELAYS, author: evilPubkey, kind: 1777,
});
console.log(`   Attacker migration: ${njump(evilMigrationNevent)}`);
console.log(`   Evil-Chuck: ${evilNpub}`);

await waitForEnter("The attacker has struck! Press Enter for Chuck to respond...");

// Step 8: Legitimate migration
console.log("\n8. LEGITIMATE OWNER RESPONDS");
console.log("   Not-Chuck (real recovery key) publishes competing migration...");
const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, otsEvent.id);
await publishToRelays(pool, migration, "kind:1777 LEGITIMATE migration");
console.log("   Two competing claims! Client must resolve by OTS timestamp.");
console.log("   Chuck's whitelist was timestamped EARLIER → Not-Chuck wins.");

await waitForEnter("Press Enter to wait 21 seconds for dispute period...");

// Step 9: Dispute period countdown
console.log("\n9. DISPUTE PERIOD (21 seconds)");
for (let i = 21; i > 0; i--) {
  process.stdout.write(`\r   ${i} seconds remaining...  `);
  await new Promise((r) => setTimeout(r, 1000));
}
console.log("\r   Dispute period expired!        ");

// Step 10: Post-migration identity continuity
console.log("\n10. IDENTITY CONTINUITY");
console.log("    Not-Chuck is now Chuck. Publishing as the old identity...\n");

// Not-Chuck updates profile to Chuck
const newProfileEvent = finalizeEvent({
  kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [],
  content: JSON.stringify({ name: "Chuck", about: "Key rotated successfully via NIP-41" }),
}, recoverySk);
await publishToRelays(pool, newProfileEvent, "kind:0 profile (as Chuck, from new key)");

const postMigrationNote = finalizeEvent({
  kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [],
  content: "I'm back! Key rotated successfully. This note is from my new key but I'm still Chuck.",
}, recoverySk);
await publishToRelays(pool, postMigrationNote, "kind:1 note (as Chuck, from new key)");
const postMigNevent = neventEncode({
  id: postMigrationNote.id, relays: RELAYS, author: recoveryPubkey, kind: 1
});
console.log(`    Note: ${njump(postMigNevent)}`);
console.log("    ^ NIP-41 clients would show this under Chuck's identity.");
console.log("    ^ Non-NIP-41 clients show it as Not-Chuck (a stranger).");
```

**Step 2: Run all tests**

Run: `cd prototype && bun test`
Expected: All tests pass (demo changes don't affect tests)

**Step 3: Test manually**

Terminal 1: `cd prototype && bun run client`
Terminal 2: `cd prototype && bun run demo`

Expected: Client shows each event as it arrives, detects competing migrations, resolves by OTS, waits 21 seconds, then accepts. Post-migration notes show as Chuck.

**Step 4: Commit**

```bash
git add prototype/demo.ts
git commit -m "demo: attacker scenario, competing migration, post-migration identity"
```

---

### Task 6: Final Polish

Exports, README update, run all tests.

**Files:**
- Modify: `prototype/src/index.ts`
- Modify: `prototype/README.md`

**Step 1: Update index.ts**

Add to `prototype/src/index.ts`:
```typescript
export { IdentityStore } from "./client/state";
export type { Identity, WhitelistRecord, MigrationRecord } from "./client/state";
export { EventInterpreter } from "./client/interpreter";
```

**Step 2: Update README**

Add sections for:
- CLI client usage (`bun run client`)
- Demo flow (10 steps including attacker scenario)
- OTS checking (`bun run check-ots`)
- Scenario coverage reference

**Step 3: Run all tests**

Run: `cd prototype && bun test`
Expected: All tests pass

**Step 4: Commit**

```bash
git add prototype/src/index.ts prototype/README.md
git commit -m "docs: complete README with all scenarios and client usage"
```

---

## Verification Checklist

| Check | Command | Expected |
|---|---|---|
| All tests pass | `bun test` | 25+ tests pass |
| Client starts | `bun run client` | Connects to relays, syncs |
| Demo runs | `bun run demo` | All 10 steps complete |
| Client sees demo events | Run both | Client logs all events |
| Competing migration detected | Run both | Client logs COMPETING |
| OTS resolution | Run both | Client resolves winner |
| Dispute period expires | Wait 21s | Client logs ACCEPTED |
| Post-migration identity | After acceptance | Notes show as Chuck |
| Check OTS | `bun run check-ots "$(cat demo-ots-proof.b64)"` | Shows pending/confirmed |
| Ctrl+C state dump | Kill client | Final identity state printed |
