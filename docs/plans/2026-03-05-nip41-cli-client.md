# NIP-41 CLI Client Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a CLI client daemon that subscribes to NIP-41 events on the Nostr network and demonstrates the full key rotation lifecycle — identity linking, dispute period enforcement (21 seconds for demo), competing migration resolution, and the withholding attack defense.

**Architecture:** A long-running daemon that subscribes to kind:1776, kind:1777, kind:1040, kind:0, and kind:1 events via `SimplePool.subscribeMany()`. It maintains an in-memory state machine per identity: tracking whitelists, migrations, dispute timers (first-seen based), and OTS proof status. Output is a live log showing what the client "sees" and how it interprets NIP-41 events in real-time. For demo purposes, the dispute period is 21 seconds instead of 21 days.

**Tech Stack:** TypeScript, Bun, nostr-tools (SimplePool, nip19), existing prototype library (`src/verify.ts`, `src/ots.ts`, `src/ots-real.ts`), `@lacrypta/typescript-opentimestamps`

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
4. If competing migrations exist: resolve by earliest OTS timestamp
5. Rebroadcast any kind:1777 seen to own relays (defense against limited-relay attack)

### Demo Flow

The demo script (`demo.ts`) publishes events to real relays. The CLI client daemon runs separately and watches for these events. The demo sequence:

1. Chuck publishes kind:0 profile, kind:1 "GM"
2. Not-Chuck publishes kind:0 "Not-Chuck" profile, kind:1 "GM! It's me Chuck"
3. Chuck publishes kind:1776 whitelisting Not-Chuck, kind:1040 OTS
4. Not-Chuck publishes kind:1777 migration
5. CLI client sees all this and enforces dispute period in real-time

---

### Task 1: Identity State Machine

The core data structure that tracks what the client knows about each identity.

**Files:**
- Create: `prototype/src/client/state.ts`
- Test: `prototype/test/client/state.test.ts`

**Step 1: Write the failing test**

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
    store.handleWhitelist("pubkeyA", "recoveryPubkeyB", "whitelistEventId", "otsEventId");
    const identity = store.getIdentity("pubkeyA");
    expect(identity!.whitelists).toHaveLength(1);
    expect(identity!.whitelists[0].recoveryPubkey).toBe("recoveryPubkeyB");
  });

  test("tracks a migration event with first-seen time", () => {
    const store = new IdentityStore();
    const now = Date.now();
    store.handleWhitelist("pubkeyA", "recoveryPubkeyB", "wlId", "otsId");
    store.handleMigration("recoveryPubkeyB", "pubkeyA", "wlId", "otsId", "migrationId");
    const identity = store.getIdentity("pubkeyA");
    expect(identity!.migrationStatus).toBe("pending");
    expect(identity!.migration!.firstSeenAt).toBeGreaterThanOrEqual(now);
    expect(identity!.migration!.newPubkey).toBe("recoveryPubkeyB");
  });

  test("dispute period expires after configured duration", () => {
    const store = new IdentityStore(100); // 100ms dispute period
    store.handleWhitelist("pubkeyA", "recoveryPubkeyB", "wlId", "otsId");
    store.handleMigration("recoveryPubkeyB", "pubkeyA", "wlId", "otsId", "migId");
    expect(store.getIdentity("pubkeyA")!.migrationStatus).toBe("pending");
    // We'll check expiry in a follow-up test with setTimeout
  });

  test("links new key to old identity after dispute expires", async () => {
    const store = new IdentityStore(50); // 50ms dispute period for test
    store.handleProfile("pubkeyA", "Chuck");
    store.handleWhitelist("pubkeyA", "recoveryPubkeyB", "wlId", "otsId");
    store.handleMigration("recoveryPubkeyB", "pubkeyA", "wlId", "otsId", "migId");
    await new Promise((r) => setTimeout(r, 60));
    store.tick(); // process expired disputes
    expect(store.getIdentity("pubkeyA")!.migrationStatus).toBe("accepted");
    // New key's events should resolve to old identity
    expect(store.resolveIdentity("recoveryPubkeyB")).toBe("pubkeyA");
  });

  test("resolveIdentity returns self for non-migrated keys", () => {
    const store = new IdentityStore();
    store.handleProfile("pubkeyA", "Chuck");
    expect(store.resolveIdentity("pubkeyA")).toBe("pubkeyA");
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd prototype && bun test test/client/state.test.ts`
Expected: FAIL — module not found

**Step 3: Write minimal implementation**

```typescript
// src/client/state.ts

export interface WhitelistRecord {
  recoveryPubkey: string;
  whitelistEventId: string;
  otsEventId: string;
  registeredAt: number; // Date.now() when we first saw it
}

export interface MigrationRecord {
  newPubkey: string;
  oldPubkey: string;
  whitelistEventId: string;
  otsEventId: string;
  migrationEventId: string;
  firstSeenAt: number; // Date.now() — NOT event created_at
}

export interface Identity {
  pubkey: string;
  name: string | null;
  whitelists: WhitelistRecord[];
  migration: MigrationRecord | null;
  migrationStatus: "none" | "pending" | "accepted";
}

const DEFAULT_DISPUTE_PERIOD_MS = 21_000; // 21 seconds for demo

export class IdentityStore {
  private identities = new Map<string, Identity>();
  private migrations = new Map<string, string>(); // newPubkey -> oldPubkey (accepted only)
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
        migration: null,
        migrationStatus: "none",
      });
    }
    return this.identities.get(pubkey)!;
  }

  handleProfile(pubkey: string, name: string): void {
    const identity = this.ensureIdentity(pubkey);
    identity.name = name;
  }

  handleWhitelist(
    identityPubkey: string,
    recoveryPubkey: string,
    whitelistEventId: string,
    otsEventId: string
  ): void {
    const identity = this.ensureIdentity(identityPubkey);
    // Avoid duplicates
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
    // Only track if we have a matching whitelist
    const hasWhitelist = identity.whitelists.some(
      (w) => w.recoveryPubkey === newPubkey && w.whitelistEventId === whitelistEventId
    );
    if (!hasWhitelist) return; // ignore unwhitelisted migration attempts

    if (identity.migration) return; // already tracking a migration (first one wins for now)

    identity.migration = {
      newPubkey,
      oldPubkey,
      whitelistEventId,
      otsEventId,
      migrationEventId,
      firstSeenAt: Date.now(),
    };
    identity.migrationStatus = "pending";
  }

  /** Process expired dispute periods. Call periodically. */
  tick(): void {
    const now = Date.now();
    for (const identity of this.identities.values()) {
      if (
        identity.migrationStatus === "pending" &&
        identity.migration &&
        now - identity.migration.firstSeenAt >= this.disputePeriodMs
      ) {
        identity.migrationStatus = "accepted";
        this.migrations.set(identity.migration.newPubkey, identity.pubkey);
      }
    }
  }

  getIdentity(pubkey: string): Identity | null {
    return this.identities.get(pubkey) ?? null;
  }

  /** Resolve a pubkey to its canonical identity (follows migration chains). */
  resolveIdentity(pubkey: string): string {
    return this.migrations.get(pubkey) ?? pubkey;
  }

  getAllIdentities(): Identity[] {
    return Array.from(this.identities.values());
  }
}
```

**Step 4: Run test to verify it passes**

Run: `cd prototype && bun test test/client/state.test.ts`
Expected: 6 tests PASS

**Step 5: Commit**

```bash
git add prototype/src/client/state.ts prototype/test/client/state.test.ts
git commit -m "feat(client): identity state machine with dispute period"
```

---

### Task 2: Event Interpreter

Parses raw Nostr events and feeds them into the IdentityStore. Handles kind:0, kind:1, kind:1776, kind:1040, kind:1777.

**Files:**
- Create: `prototype/src/client/interpreter.ts`
- Test: `prototype/test/client/interpreter.test.ts`

**Step 1: Write the failing test**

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
    const pubkey = getPublicKey(sk);

    const event = finalizeEvent({
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ name: "Chuck", about: "test" }),
    }, sk);

    const log = interpreter.handleEvent(event);
    expect(store.getIdentity(pubkey)!.name).toBe("Chuck");
    expect(log).toContain("Chuck");
  });

  test("interprets kind:1 note with identity resolution", () => {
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

  test("interprets kind:1776 whitelist event", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(generateSecretKey());

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const log = interpreter.handleEvent(whitelist);

    const identity = store.getIdentity(getPublicKey(identitySk));
    expect(identity!.whitelists).toHaveLength(1);
    expect(log).toContain("1776");
  });

  test("interprets kind:1040 OTS attestation", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(generateSecretKey());

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);

    const provider = new MockOTSProvider();
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    const log = interpreter.handleEvent(ots);
    expect(log).toContain("1040");
  });

  test("interprets full migration chain", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);

    // Whitelist
    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);

    // OTS
    const provider = new MockOTSProvider();
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);

    // Migration
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    const log = interpreter.handleEvent(migration);

    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
    expect(log).toContain("1777");
    expect(log).toContain("MIGRATION");
  });
});
```

**Step 2: Run test to verify it fails**

Run: `cd prototype && bun test test/client/interpreter.test.ts`
Expected: FAIL — module not found

**Step 3: Write minimal implementation**

```typescript
// src/client/interpreter.ts
import type { Event } from "nostr-tools/pure";
import { npubEncode } from "nostr-tools/nip19";
import { IdentityStore } from "./state";

export class EventInterpreter {
  private store: IdentityStore;
  // Track OTS event IDs → whitelist event IDs for linking whitelists to their OTS
  private otsMap = new Map<string, string>(); // otsEventId -> whitelistEventId
  // Track whitelist events we've seen (for linking with OTS when it arrives)
  private whitelistEvents = new Map<string, string>(); // whitelistEventId -> identityPubkey

  constructor(store: IdentityStore) {
    this.store = store;
  }

  /** Process a raw Nostr event. Returns a log line describing what happened. */
  handleEvent(event: Event): string {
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
    const suffix = resolved !== event.pubkey ? ` (migrated from ${this.nameOrShort(resolved)})` : "";
    return `NOTE     ${displayName}${suffix}: "${event.content.slice(0, 80)}"`;
  }

  private handleWhitelist(event: Event): string {
    const recoveryPubkey = event.tags.find((t) => t[0] === "p")?.[1];
    if (!recoveryPubkey) return `WHITELIST (invalid: no p tag) ${this.short(event.pubkey)}`;
    this.whitelistEvents.set(event.id, event.pubkey);
    // Check if we already have an OTS for this whitelist
    const otsEventId = this.findOtsForWhitelist(event.id);
    if (otsEventId) {
      this.store.handleWhitelist(event.pubkey, recoveryPubkey, event.id, otsEventId);
    }
    // Store temporarily pending OTS
    if (!otsEventId) {
      // We'll complete the whitelist when OTS arrives
      this.pendingWhitelists.set(event.id, { pubkey: event.pubkey, recoveryPubkey });
    }
    return `WHITELIST ${this.nameOrShort(event.pubkey)} whitelisted recovery key ${this.short(recoveryPubkey)} (kind:1776 ${event.id.slice(0, 8)}...)`;
  }

  private pendingWhitelists = new Map<string, { pubkey: string; recoveryPubkey: string }>();

  private findOtsForWhitelist(whitelistEventId: string): string | null {
    for (const [otsId, wlId] of this.otsMap) {
      if (wlId === whitelistEventId) return otsId;
    }
    return null;
  }

  private handleOTS(event: Event): string {
    const attestedEventId = event.tags.find((t) => t[0] === "e")?.[1];
    if (!attestedEventId) return `OTS      (invalid: no e tag) ${this.short(event.pubkey)}`;
    this.otsMap.set(event.id, attestedEventId);

    // Complete any pending whitelist that was waiting for this OTS
    const pending = this.pendingWhitelists.get(attestedEventId);
    if (pending) {
      this.store.handleWhitelist(pending.pubkey, pending.recoveryPubkey, attestedEventId, event.id);
      this.pendingWhitelists.delete(attestedEventId);
    }

    return `OTS      kind:1040 attests event ${attestedEventId.slice(0, 8)}...`;
  }

  private handleMigration(event: Event): string {
    const oldPubkey = event.tags.find((t) => t[0] === "p")?.[1];
    const whitelistEventId = event.tags.find((t) => t[0] === "e")?.[1];
    const otsEventId = event.tags.find((t) => t[0] === "proof")?.[1];
    if (!oldPubkey || !whitelistEventId || !otsEventId) {
      return `MIGRATION (invalid tags) ${this.short(event.pubkey)}`;
    }

    this.store.handleMigration(event.pubkey, oldPubkey, whitelistEventId, otsEventId, event.id);
    const oldName = this.nameOrShort(oldPubkey);
    return `MIGRATION *** ${this.short(event.pubkey)} claims identity of ${oldName} (kind:1777) — DISPUTE PERIOD STARTED ***`;
  }
}
```

**Step 4: Run test to verify it passes**

Run: `cd prototype && bun test test/client/interpreter.test.ts`
Expected: 5 tests PASS

**Step 5: Commit**

```bash
git add prototype/src/client/interpreter.ts prototype/test/client/interpreter.test.ts
git commit -m "feat(client): event interpreter for NIP-41 event kinds"
```

---

### Task 3: CLI Client Daemon

The main daemon that connects to relays, subscribes to events, and prints a live log. Runs until killed.

**Files:**
- Create: `prototype/client.ts`
- Modify: `prototype/package.json` (add `"client"` script)

**Step 1: Write the daemon**

No TDD for this — it's a top-level script like `demo.ts`. Test by running it.

```typescript
// client.ts
import { SimplePool } from "nostr-tools/pool";
import { npubEncode } from "nostr-tools/nip19";
import { IdentityStore } from "./src/client/state";
import { EventInterpreter } from "./src/client/interpreter";

const RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

const DISPUTE_PERIOD_MS = 21_000; // 21 seconds for demo
const TICK_INTERVAL_MS = 1_000;

// Optional: filter to specific pubkeys via CLI args
const watchPubkeys = process.argv.slice(2);

function main() {
  console.log("=== NIP-41 Client Daemon ===");
  console.log(`   Dispute period: ${DISPUTE_PERIOD_MS / 1000} seconds (demo mode)`);
  console.log(`   Relays: ${RELAYS.join(", ")}`);
  if (watchPubkeys.length > 0) {
    console.log(`   Watching pubkeys:`);
    for (const pk of watchPubkeys) {
      console.log(`     ${npubEncode(pk)}`);
    }
  } else {
    console.log("   Watching: ALL pubkeys (pass hex pubkeys as args to filter)");
  }
  console.log("");

  const store = new IdentityStore(DISPUTE_PERIOD_MS);
  const interpreter = new EventInterpreter(store);
  const pool = new SimplePool();
  const seenIds = new Set<string>();

  // Subscribe to NIP-41 relevant event kinds
  const filters: any[] = [
    { kinds: [0, 1, 1776, 1040, 1777] },
  ];

  // If watching specific pubkeys, add author filter
  if (watchPubkeys.length > 0) {
    filters[0].authors = watchPubkeys;
    // Also watch for migrations TO these pubkeys (where they appear in p tags)
    filters.push({ kinds: [1777], "#p": watchPubkeys });
  } else {
    // Without filter, limit to recent events
    filters[0].since = Math.floor(Date.now() / 1000) - 3600; // last hour
  }

  const sub = pool.subscribeMany(RELAYS, filters, {
    alreadyHaveEvent: (id) => {
      if (seenIds.has(id)) return true;
      seenIds.add(id);
      return false;
    },
    onevent: (event) => {
      const log = interpreter.handleEvent(event);
      if (log) {
        const time = new Date().toLocaleTimeString();
        console.log(`[${time}] ${log}`);
      }

      // Rebroadcast kind:1777 to own relays (NIP-41 defense)
      if (event.kind === 1777) {
        pool.publish(RELAYS, event).catch(() => {});
      }
    },
    oneose: () => {
      console.log("[info]    Initial sync complete — listening for real-time events...\n");
    },
  });

  // Tick loop: process expired dispute periods
  const tickInterval = setInterval(() => {
    const before = store.getAllIdentities().filter((i) => i.migrationStatus === "pending");
    store.tick();
    const after = store.getAllIdentities().filter((i) => i.migrationStatus === "accepted");

    // Report newly accepted migrations
    for (const identity of after) {
      if (before.some((b) => b.pubkey === identity.pubkey && b.migrationStatus === "pending")) {
        const time = new Date().toLocaleTimeString();
        const name = identity.name ?? npubEncode(identity.pubkey).slice(0, 12) + "...";
        const newKey = identity.migration!.newPubkey;
        console.log(`[${time}] ACCEPTED *** Migration of ${name} to ${npubEncode(newKey).slice(0, 12)}... is now ACCEPTED — dispute period expired ***`);
        console.log(`         Future events from ${npubEncode(newKey).slice(0, 12)}... will be shown as ${name}`);
      }
    }
  }, TICK_INTERVAL_MS);

  // Graceful shutdown
  process.on("SIGINT", () => {
    console.log("\n[info]    Shutting down...");
    sub.close();
    clearInterval(tickInterval);
    pool.close(RELAYS);

    // Print final state
    console.log("\n=== Final Identity State ===\n");
    for (const identity of store.getAllIdentities()) {
      if (identity.migrationStatus === "none" && !identity.name) continue;
      const name = identity.name ?? "unnamed";
      console.log(`   ${name} (${npubEncode(identity.pubkey).slice(0, 16)}...)`);
      console.log(`     Whitelists: ${identity.whitelists.length}`);
      console.log(`     Migration: ${identity.migrationStatus}`);
      if (identity.migration) {
        console.log(`     New key: ${npubEncode(identity.migration.newPubkey).slice(0, 16)}...`);
      }
    }
    console.log("");
    process.exit(0);
  });

  console.log("[info]    Subscribing to events...\n");
}

main();
```

**Step 2: Add script to package.json**

Modify `prototype/package.json`:
```json
"scripts": {
  "test": "bun test",
  "demo": "bun run demo.ts",
  "check-ots": "bun run check-ots.ts",
  "client": "bun run client.ts"
}
```

**Step 3: Test manually**

Run: `cd prototype && bun run client` (Ctrl+C to stop)
Expected: Connects to relays, prints initial sync, then listens for events. When the demo is run in another terminal, the client should log each event as it arrives.

**Step 4: Commit**

```bash
git add prototype/client.ts prototype/package.json
git commit -m "feat(client): NIP-41 CLI client daemon with dispute period"
```

---

### Task 4: End-to-End Integration

Test the full flow: run the client daemon, run the demo, verify the client correctly processes all events and the dispute period expires.

**Files:**
- Test: `prototype/test/client/e2e.test.ts`

**Step 1: Write the integration test**

This test uses MockOTSProvider and simulates the full event sequence without network.

```typescript
// test/client/e2e.test.ts
import { describe, test, expect } from "bun:test";
import { generateSecretKey, getPublicKey, finalizeEvent } from "nostr-tools/pure";
import { IdentityStore } from "../src/client/state";
import { EventInterpreter } from "../src/client/interpreter";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";

describe("end-to-end NIP-41 client flow", () => {
  test("full migration lifecycle with dispute period", async () => {
    const store = new IdentityStore(50); // 50ms dispute for test
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    // 1. Chuck publishes profile
    interpreter.handleEvent(finalizeEvent({
      kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [],
      content: JSON.stringify({ name: "Chuck" }),
    }, identitySk));
    expect(store.getIdentity(identityPubkey)!.name).toBe("Chuck");

    // 2. Not-Chuck publishes profile
    interpreter.handleEvent(finalizeEvent({
      kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [],
      content: JSON.stringify({ name: "Not-Chuck" }),
    }, recoverySk));

    // 3. Chuck's note
    interpreter.handleEvent(finalizeEvent({
      kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [],
      content: "GM",
    }, identitySk));

    // 4. Not-Chuck's note — should NOT resolve to Chuck yet
    interpreter.handleEvent(finalizeEvent({
      kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [],
      content: "GM! It's me Chuck",
    }, recoverySk));
    expect(store.resolveIdentity(recoveryPubkey)).toBe(recoveryPubkey); // still separate

    // 5. Whitelist + OTS
    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);
    expect(store.getIdentity(identityPubkey)!.whitelists).toHaveLength(1);

    // 6. Migration
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration);
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
    expect(store.resolveIdentity(recoveryPubkey)).toBe(recoveryPubkey); // not yet accepted

    // 7. Wait for dispute period
    await new Promise((r) => setTimeout(r, 60));
    store.tick();
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("accepted");
    expect(store.resolveIdentity(recoveryPubkey)).toBe(identityPubkey); // now linked!
  });

  test("ignores migration from non-whitelisted key", async () => {
    const store = new IdentityStore(50);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const attackerSk = generateSecretKey();
    const provider = new MockOTSProvider();

    // Whitelist a different recovery key
    const realRecoverySk = generateSecretKey();
    const whitelist = createWhitelistEvent(identitySk, getPublicKey(realRecoverySk));
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);

    // Attacker tries to migrate
    const migration = createMigrationEvent(attackerSk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration);

    // Should not accept
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("none");
  });

  test("events arrive out of order (OTS before whitelist)", async () => {
    const store = new IdentityStore(50);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);

    // OTS arrives first
    interpreter.handleEvent(ots);
    // Then whitelist
    interpreter.handleEvent(whitelist);

    expect(store.getIdentity(identityPubkey)!.whitelists).toHaveLength(1);

    // Migration should still work
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration);
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
  });
});
```

**Step 2: Run test to verify it passes**

Run: `cd prototype && bun test test/client/e2e.test.ts`
Expected: 3 tests PASS

**Step 3: Run all tests**

Run: `cd prototype && bun test`
Expected: All tests PASS (existing 11 + new ~14)

**Step 4: Commit**

```bash
git add prototype/test/client/e2e.test.ts
git commit -m "test(client): end-to-end migration lifecycle tests"
```

---

### Task 5: Final Polish

Update exports, README, and verify everything works together.

**Files:**
- Modify: `prototype/src/index.ts` (add client exports)
- Modify: `prototype/README.md` (add client documentation)

**Step 1: Update index.ts**

Add to `prototype/src/index.ts`:
```typescript
export { IdentityStore } from "./client/state";
export type { Identity, WhitelistRecord, MigrationRecord } from "./client/state";
export { EventInterpreter } from "./client/interpreter";
```

**Step 2: Update README**

Add to `prototype/README.md` under Quick Start:

```markdown
## CLI Client

The client daemon subscribes to NIP-41 events and demonstrates the full key rotation lifecycle:

```bash
# Watch all events (last hour)
bun run client

# Watch specific pubkeys (hex format)
bun run client <pubkey1> <pubkey2>
```

The client logs events as they arrive and enforces a 21-second dispute period (21 days in production). After the dispute period expires with no competing claims, it accepts the migration and links the new key to the old identity.

### Demo Flow

1. Start the client in one terminal: `bun run client`
2. Run the demo in another terminal: `bun run demo`
3. Watch the client process events in real-time
4. After 21 seconds, the migration is accepted

### OTS Proof Checking

```bash
# Check if OTS proof is confirmed
bun run check-ots "$(cat demo-ots-proof.b64)"

# Poll until confirmed
bun run check-ots "$(cat demo-ots-proof.b64)" --poll
```
```

**Step 3: Run all tests**

Run: `cd prototype && bun test`
Expected: All tests PASS

**Step 4: Commit**

```bash
git add prototype/src/index.ts prototype/README.md
git commit -m "docs: CLI client documentation and exports"
```

---

## Verification Checklist

1. `bun test` — all tests pass
2. `bun run client` — connects to relays, prints events, Ctrl+C prints final state
3. `bun run demo` (in another terminal) — publishes events
4. Client logs show: profiles, notes, whitelist, OTS, migration event, then after 21s "ACCEPTED"
5. After acceptance, notes from recovery key show as Chuck's identity
6. `bun run check-ots "$(cat demo-ots-proof.b64)"` — shows OTS proof status
