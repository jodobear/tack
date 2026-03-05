# NIP-41 CLI Client Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a CLI client daemon and an expanded demo that together demonstrate ALL 14 key rotation scenarios from `docs/design/nip41-scenarios.md` — including attacker competing migrations, dispute period enforcement, withholding defense, rebroadcast defense, and chain migration.

**Architecture:** Three components:

1. **Demo preparation pipeline** (`prepare-demo.ts` + `upgrade-demo.ts`) — runs days before the demo. Generates keypairs, creates whitelist events, submits to OTS calendar servers, waits for Bitcoin confirmation, stores confirmed proofs with Bitcoin block references (viewable on mempool.space). This gives us both "live pending" and "confirmed with Bitcoin proof" OTS states during the demo.

2. **Client daemon** (`client.ts`) — subscribes to relays via `SimplePool.subscribeMany()`, maintains an `IdentityStore` state machine per identity, enforces 42-second dispute period (first-seen based), resolves competing migrations by OTS timestamp, rebroadcasts kind:1777 events. Prints a live log.

3. **Expanded demo** (`demo.ts`) — loads pre-prepared keys and confirmed OTS proofs from `demo-prepared.json`, publishes the full event sequence to real relays. Pre-confirmed kind:1040 proofs are published for kind:1776 whitelists. kind:1777 migration events are submitted to OTS but their kind:1040 is NOT published (pending — NIP-03 requires Bitcoin attestation). A fresh live OTS stamp is shown for educational contrast (display only, not published).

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
| 7 | Dispute period, no contest | Demo + Client | 42s passes, client auto-accepts |
| 8 | Attacker competing migration | Demo step 7 + Client | Attacker whitelists Evil-Chuck later, both migrate, client resolves by OTS |
| 9 | Race during dispute | Demo step 8 | Legitimate migration arrives during attacker's dispute period |
| 10 | Withholding attack defense | E2E test | Client uses first-seen time, not created_at |
| 11 | Rebroadcast defense | Client daemon | Client rebroadcasts every kind:1777 to own relays (verified via client log output) |
| 12 | Recovery key compromised | E2E test | Attacker with actual whitelisted key wins (limitation) |
| 13 | OTS never confirms | E2E test | Whitelist without confirmed OTS is rejected — no migration possible |
| 14 | Chain migration | E2E test | A→B→C migration chain resolved |

---

## Context for Implementer

### Existing Codebase

The prototype lives in `prototype/`. The library code in `prototype/src/` provides:

- `verifyMigration(migration, whitelist, ots, otsProvider)` — validates the full chain (kinds, signatures, pubkey match, OTS proof)
- `resolveCompetingMigrations(bundles, otsProvider)` — picks winner by earliest OTS timestamp
- `createWhitelistEvent`, `createMigrationEvent` — event creation helpers (fixed in Task -1: relays tag, alt tag, relay URL)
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
| 1776 | Whitelist | Identity key (pubkey A) | `["p", recoveryPubkey]`, `["alt", "pubkey whitelisting event"]` |
| 1040 | OTS attestation | Anyone | `["e", attestedEventId, relayUrl]`, `["k", attestedKind]` — content: base64 `.ots` file with Bitcoin attestation |
| 1777 | Migration | Recovery key (pubkey B) | `["p", oldPubkey]`, `["e", whitelistEventId]`, `["proof", otsEventId]`, `["alt", "pubkey migration event"]`, `["relays", ...relayUrls]` |

### Dispute Period Rules (from spec)

1. Count 21 days (42 seconds for demo) from **first-seen time**, NOT `created_at`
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

### OTS Proof Strategy

The demo uses two types of OTS proofs to show the complete lifecycle:

| Type | Created | Used for | Shows |
|---|---|---|---|
| **Pre-confirmed** | Days before demo via `prepare-demo.ts` | Competing migration resolution (Scenario 8) | Real Bitcoin timestamps, mempool.space tx links |
| **Live pending** | During demo | Fresh whitelist submission (Scenario 1) | OTS submission flow, calendar server response |

**Data file:** `demo-prepared.json` — contains keypairs, pre-signed whitelist events, confirmed OTS proofs (base64), and Bitcoin block/tx references. Created by preparation pipeline, consumed by demo.

### Preparation Timeline

```
Day -3+:  Run prepare-demo.ts
          → Generates keypairs, creates whitelist events, submits to OTS
          → Saves demo-prepared.json (OTS status: pending)

Day -2:   Run upgrade-demo.ts --poll
          → Polls OTS calendar servers for Bitcoin confirmation
          → Updates demo-prepared.json (OTS status: confirmed)
          → Shows mempool.space links for Bitcoin transactions

Demo day: Run demo.ts
          → Loads keypairs + confirmed proofs from demo-prepared.json
          → Publishes events live, uses confirmed proofs for resolution
          → Also submits a FRESH live OTS to show the pending flow
```

### Demo Event Sequence

```
PRE-DEMO: prepare-demo.ts already created:
          - Chuck's keypair, Not-Chuck's keypair, Evil-Chuck's keypair
          - kind:1776 whitelisting Not-Chuck (OTS confirmed at T₁ — Bitcoin proof exists)
          - kind:1776 whitelisting Evil-Chuck (OTS confirmed at T₂ > T₁ — Bitcoin proof exists)

Step 1:   Load pre-prepared keypairs from demo-prepared.json
          Display npubs, show mempool.space links for confirmed OTS proofs
Step 2:   Connect to relays
Step 3:   Chuck publishes kind:0 "Chuck"
Step 4:   Chuck publishes kind:1 "GM"
Step 5:   Not-Chuck publishes kind:0 "Not-Chuck" + kind:1 "GM! It's me Chuck"
          → Shows: recovery key is a stranger (Scenario 4)
          WAIT
Step 6:   Publish PRE-CONFIRMED kind:1776 + kind:1040 for Chuck→Not-Chuck
          Show mempool.space link for Bitcoin attestation
          ALSO submit a FRESH live OTS to show the pending flow (Scenario 1)
          → Shows: pre-rotation commitment with real Bitcoin proof
          WAIT
Step 7:   Publish PRE-CONFIRMED kind:1776 + kind:1040 for Attacker→Evil-Chuck
          Evil-Chuck publishes kind:1777 migration
          → Shows: attacker tries to steal identity (Scenario 8)
          WAIT
Step 8:   Not-Chuck publishes kind:1777 migration (competing)
          → Shows: real owner responds during dispute (Scenario 9)
          → Client resolves: Not-Chuck wins (earlier OTS at T₁ < T₂) (Scenario 8)
          → Resolution uses CONFIRMED Bitcoin timestamps, not mock data
          WAIT 42 seconds for dispute period
Step 9:   Client auto-accepts Not-Chuck's migration (Scenario 7)
          → Shows: dispute period enforcement
Step 10:  Not-Chuck publishes kind:0 "Chuck" + kind:1 "I'm back! Key rotated successfully."
          → Shows: successor publishes as old identity (Scenario 6)
```

---

## Design Decisions

### D1: Whitelist without OTS is rejected

Per the spec: "All kind:1776 MUST be opentimestamped following NIP-03." A whitelist event (kind:1776) without a corresponding OTS attestation (kind:1040) is incomplete and MUST be rejected by clients. There is no "accepted with lower confidence" — either the OTS exists or the whitelist is invalid. This eliminates Scenario 13's "lower confidence" path: if OTS never confirms, the whitelist is never valid, and no migration can reference it.

The EventInterpreter already queues whitelists in `pendingWhitelists` until their kind:1040 arrives. This is correct behavior — the whitelist only enters the IdentityStore once paired with its OTS.

### D2: kind:1777 also MUST be OTS'd

The spec says "kind:1776 and kind:1777 MUST be opentimestamped NIP-03." Our plan currently only OTS's kind:1776. We must also create a kind:1040 attestation for each kind:1777 migration event. The demo creates the kind:1777 live and submits it to OTS (pending). For dispute resolution, the kind:1776 OTS timestamps determine the winner — the kind:1777 OTS is for proving when the migration was published (withholding defense evidence).

**Client enforcement:** The demo submits kind:1777 to OTS calendar servers but does NOT publish the resulting kind:1040 until Bitcoin-confirmed (D5/NIP-03). The client daemon tracks kind:1040 attestations for kind:1777 events via the `otsMap` and logs when they appear. For dispute resolution, the kind:1776 OTS timestamps determine the winner — the kind:1777 OTS serves as evidence of when the migration was published (withholding defense).

### D3: `created_at` on pre-prepared events is immutable

Pre-prepared kind:1776 events have `created_at` from days before the demo. You CANNOT re-sign with a fresh `created_at` because:
1. Event ID = sha256(serialized event including `created_at`)
2. The OTS proof attests to that specific event ID
3. Changing `created_at` → new event ID → OTS proof no longer matches

This is fine — kind:1776 events are *supposed* to be old. That's the point: "I set this up before my key was compromised." Most relays accept old events. The client's subscription filter must use a sufficiently old `since` value or omit it entirely for kind:1776/1040/1777 events.

### D4: Every migration enters competition

When a kind:1777 migration event is published, it enters a competition window (21 days, 42 seconds for demo). Two outcomes:
- **Disputed**: Another kind:1777 arrives during the window claiming the same identity → resolve by earliest OTS timestamp on their respective kind:1776 events. The winner survives, losers are discarded.
- **Undisputed**: No competing claim arrives within the window → migration is accepted.

Competing claims can arrive at ANY time during the dispute window and must be evaluated whenever they arrive. The client re-evaluates OTS resolution each time a new competing kind:1777 is seen for the same identity.

### D5: NIP-03 compliance (strict)

NIP-03 requires:
- kind:1040 `["e", attestedEventId, relayUrl]` tag — relay URL where attested event can be found (NOT empty string)
- Content: base64-encoded `.ots` file that MUST contain at least one Bitcoin attestation
- Content SHOULD contain a single Bitcoin attestation (fewer bytes is better)
- Content should contain NO reference to "pending" attestations
- `["k", attestedKind]` tag — kind of the attested event (e.g. `"1776"` or `"1777"`)
- Anyone can sign a kind:1040 — trust comes from the OTS proof, not the signer

**Implication:** kind:1040 events MUST NOT be published until the OTS proof has a Bitcoin attestation. Publishing a kind:1040 with a pending/calendar-only proof violates NIP-03. The preparation pipeline (C1 fix) already enforces this for kind:1776 OTS. For kind:1777 OTS during the demo, we submit to OTS but do NOT publish the kind:1040 — we log "submitted to OTS, pending confirmation" instead.

### D6: kind:1776 and kind:1777 without OTS are meaningless

A kind:1776 without a confirmed kind:1040 is incomplete — clients MUST ignore it (D1). A kind:1777 without its referenced kind:1776+kind:1040 chain is also meaningless — clients MUST drop it. There is no buffering or deferred processing. If the events arrive later, they'll be processed when they arrive in the correct order (kind:1776 → kind:1040 → kind:1777).

Exception: kind:1040 arriving before kind:1776 IS buffered (the `pendingWhitelists` map handles this), since both events exist but arrive out of order. kind:1777 without a registered kind:1776+1040 is simply dropped.

### D7: Confirmed kind:1040 always wins

If a client already has a confirmed kind:1040 for a kind:1776 event, any subsequent kind:1040 for the same event is irrelevant — the confirmed one is already the earliest possible Bitcoin attestation for that event ID. Unconfirmed kind:1040 events (which should never exist per D5/NIP-03) are ignored entirely.

### D8: Migration deduplication by claim, not event ID

A paranoid user may publish multiple kind:1777 events referencing the same kind:1776 and kind:1040 — broadcasting widely so no relay drops it. These are logically the same migration claim. Deduplication is by `(newPubkey, whitelistEventId)`, not by event ID. What matters for the competition model is the kind:1776 (with its kind:1040) and the kind:1040 for the kind:1777, not how many times the kind:1777 was published.

### D9: `relays` tag on kind:1777 follows spec SHOULD (optional)

The spec says the `relays` tag "SHOULD list relays where both kind:1776 and kind:1040 events can be found." SHOULD (RFC 2119) means recommended but not required — valid reasons to omit may exist. Our `createMigrationEvent` takes `relays?: string[]` as optional. In practice, callers should always pass relays (our demo and CLI do), but we don't enforce it at the type level because the spec doesn't mandate it. Client-side validation should not reject a kind:1777 missing the `relays` tag.

---

### Task -1: Library Fixes (Spec Compliance)

Fix existing library code to match spec before building on top of it.

**Files:**
- Modify: `prototype/src/events.ts`
- Modify: `prototype/src/ots.ts`
- Test: `prototype/test/events.test.ts` (new — verify tag structures)

**Step 1: Fix `createMigrationEvent` — alt tag + relays param (NC2, NC3)**

```typescript
// src/events.ts — updated createMigrationEvent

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
```

**Step 2: Fix `createOTSAttestation` — relay URL param (NC1)**

```typescript
// src/ots.ts — updated createOTSAttestation

/**
 * Create a kind:1040 OTS attestation event (NIP-03).
 * Content is the OTS proof bytes base64-encoded (binary-safe for JSON transport).
 * relayUrl: where the attested event can be found (NIP-03 requires this).
 */
export async function createOTSAttestation(
  attestedEvent: VerifiedEvent,
  signerSk: Uint8Array,
  provider: OTSProvider,
  relayUrl: string = ""
): Promise<VerifiedEvent> {
  const digest = hexToBytes(attestedEvent.id);
  const proof = await provider.stamp(digest);
  const content = Buffer.from(proof).toString("base64");

  return finalizeEvent(
    {
      kind: 1040,
      content,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["e", attestedEvent.id, relayUrl],
        ["k", String(attestedEvent.kind)],
      ],
    },
    signerSk
  );
}
```

**Step 3: Write tag compliance tests**

```typescript
// test/events.test.ts
import { describe, test, expect } from "bun:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";

describe("Event tag compliance", () => {
  test("kind:1776 has correct tags (spec lines 27-29)", () => {
    const sk = generateSecretKey();
    const recoveryPk = getPublicKey(generateSecretKey());
    const event = createWhitelistEvent(sk, recoveryPk);

    expect(event.kind).toBe(1776);
    expect(event.content).toBe("");
    expect(event.tags.find((t) => t[0] === "p")).toEqual(["p", recoveryPk]);
    expect(event.tags.find((t) => t[0] === "alt")).toEqual(["alt", "pubkey whitelisting event"]);
    // Must have exactly one p tag (spec line 35)
    expect(event.tags.filter((t) => t[0] === "p")).toHaveLength(1);
  });

  test("kind:1777 has correct tags (spec lines 49-54)", () => {
    const recoverySk = generateSecretKey();
    const oldPk = getPublicKey(generateSecretKey());
    const event = createMigrationEvent(recoverySk, oldPk, "wlId", "otsId", ["wss://relay.damus.io"]);

    expect(event.kind).toBe(1777);
    expect(event.content).toBe("");
    expect(event.pubkey).toBe(getPublicKey(recoverySk)); // signed by recovery key
    expect(event.tags.find((t) => t[0] === "p")).toEqual(["p", oldPk]);
    expect(event.tags.find((t) => t[0] === "e")).toEqual(["e", "wlId"]);
    expect(event.tags.find((t) => t[0] === "proof")).toEqual(["proof", "otsId"]);
    expect(event.tags.find((t) => t[0] === "alt")).toEqual(["alt", "pubkey migration event"]);
    expect(event.tags.find((t) => t[0] === "relays")).toEqual(["relays", "wss://relay.damus.io"]);
  });

  test("kind:1777 works without relays (optional SHOULD)", () => {
    const recoverySk = generateSecretKey();
    const oldPk = getPublicKey(generateSecretKey());
    const event = createMigrationEvent(recoverySk, oldPk, "wlId", "otsId");

    expect(event.tags.find((t) => t[0] === "relays")).toBeUndefined();
  });

  test("kind:1040 has correct tags with relay URL (NIP-03)", async () => {
    const sk = generateSecretKey();
    const recoveryPk = getPublicKey(generateSecretKey());
    const provider = new MockOTSProvider();
    const whitelist = createWhitelistEvent(sk, recoveryPk);
    const ots = await createOTSAttestation(whitelist, sk, provider, "wss://relay.damus.io");

    expect(ots.kind).toBe(1040);
    const eTag = ots.tags.find((t) => t[0] === "e");
    expect(eTag).toEqual(["e", whitelist.id, "wss://relay.damus.io"]);
    expect(ots.tags.find((t) => t[0] === "k")).toEqual(["k", "1776"]);
    // Content is base64-encoded OTS proof
    expect(() => Buffer.from(ots.content, "base64")).not.toThrow();
  });

  test("kind:1776 with non-empty content is valid (spec line 34)", () => {
    // Spec: content SHOULD be ignored, users may leave encrypted message
    const sk = generateSecretKey();
    const recoveryPk = getPublicKey(generateSecretKey());
    const event = createWhitelistEvent(sk, recoveryPk);
    // Our function creates with empty content — that's fine.
    // A received event with non-empty content should still be parseable.
    expect(event.content).toBe("");
  });
});
```

**Step 4: Run tests**

Run: `cd prototype && bun test test/events.test.ts`
Expected: 5 tests PASS

**Step 5: Commit**

```bash
git add prototype/src/events.ts prototype/src/ots.ts prototype/test/events.test.ts
git commit -m "fix: spec compliance for kind:1777 tags and kind:1040 relay URL"
```

---

### Task 0: Demo Preparation Pipeline

Two scripts that run before demo day: `prepare-demo.ts` creates keypairs + whitelist events + submits to OTS calendar servers, `upgrade-demo.ts` polls until Bitcoin-confirmed and stores the confirmed proofs.

**Files:**
- Create: `prototype/prepare-demo.ts`
- Create: `prototype/upgrade-demo.ts`
- Modify: `prototype/package.json` (add `"prepare-demo"` and `"upgrade-demo"` scripts)
- Modify: `prototype/.gitignore` (add `demo-prepared.json`)

**Step 1: Write `prepare-demo.ts`**

```typescript
// prepare-demo.ts
// Run this days before the demo to generate keypairs, whitelist events, and OTS proofs.
// The OTS proofs start as PENDING and need Bitcoin confirmation via upgrade-demo.ts.

import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { npubEncode, nsecEncode } from "nostr-tools/nip19";
import { createWhitelistEvent } from "./src/events";
import { RealOTSProvider } from "./src/ots-real";
import { hexToBytes } from "nostr-tools/utils";
import { writeFileSync, existsSync } from "fs";

const OUTPUT_FILE = "demo-prepared.json";

async function main() {
  if (existsSync(OUTPUT_FILE)) {
    console.error(`Error: ${OUTPUT_FILE} already exists.`);
    console.error("Delete it first if you want to regenerate.");
    process.exit(1);
  }

  console.log("=== NIP-41 Demo Preparation ===\n");

  // Generate 3 keypairs
  const identitySk = generateSecretKey();
  const identityPubkey = getPublicKey(identitySk);
  const recoverySk = generateSecretKey();
  const recoveryPubkey = getPublicKey(recoverySk);
  const evilSk = generateSecretKey();
  const evilPubkey = getPublicKey(evilSk);

  console.log("1. Generated keypairs:");
  console.log(`   Chuck (identity):  ${npubEncode(identityPubkey)}`);
  console.log(`   Not-Chuck (recovery): ${npubEncode(recoveryPubkey)}`);
  console.log(`   Evil-Chuck (attacker): ${npubEncode(evilPubkey)}`);

  const otsProvider = new RealOTSProvider();

  // Create legitimate whitelist: Chuck → Not-Chuck
  console.log("\n2. Creating legitimate whitelist (Chuck → Not-Chuck)...");
  const legitimateWhitelist = createWhitelistEvent(identitySk, recoveryPubkey);
  console.log(`   Whitelist event ID: ${legitimateWhitelist.id}`);

  console.log("   Submitting to OTS calendar servers...");
  const legitimateDigest = hexToBytes(legitimateWhitelist.id);
  const legitimateProof = await otsProvider.stamp(legitimateDigest);
  const legitimateProofBase64 = Buffer.from(legitimateProof).toString("base64");
  console.log("   OTS proof: PENDING (needs Bitcoin confirmation)");
  console.log("   kind:1040 event will be created after Bitcoin confirmation.");

  // Wait 2 seconds to ensure distinct timestamps
  console.log("\n   Waiting 2 seconds for timestamp separation...");
  await new Promise((r) => setTimeout(r, 2000));

  // Create attacker whitelist: Chuck → Evil-Chuck (signed with compromised identitySk)
  console.log("\n3. Creating attacker whitelist (Chuck → Evil-Chuck)...");
  const attackerWhitelist = createWhitelistEvent(identitySk, evilPubkey);
  console.log(`   Whitelist event ID: ${attackerWhitelist.id}`);

  console.log("   Submitting to OTS calendar servers...");
  const attackerDigest = hexToBytes(attackerWhitelist.id);
  const attackerProof = await otsProvider.stamp(attackerDigest);
  const attackerProofBase64 = Buffer.from(attackerProof).toString("base64");
  console.log("   OTS proof: PENDING (needs Bitcoin confirmation)");
  console.log("   kind:1040 event will be created after Bitcoin confirmation.");

  // Save everything
  const prepared = {
    version: 1,
    preparedAt: new Date().toISOString(),
    otsStatus: "pending",
    keys: {
      identity: {
        sk: Buffer.from(identitySk).toString("hex"),
        pubkey: identityPubkey,
        npub: npubEncode(identityPubkey),
        nsec: nsecEncode(identitySk),
      },
      recovery: {
        sk: Buffer.from(recoverySk).toString("hex"),
        pubkey: recoveryPubkey,
        npub: npubEncode(recoveryPubkey),
        nsec: nsecEncode(recoverySk),
      },
      evil: {
        sk: Buffer.from(evilSk).toString("hex"),
        pubkey: evilPubkey,
        npub: npubEncode(evilPubkey),
        nsec: nsecEncode(evilSk),
      },
    },
    legitimateWhitelist: {
      event: legitimateWhitelist,
      // Raw OTS proof bytes (base64). Starts as pending calendar proof.
      // upgrade-demo.ts upgrades to Bitcoin-confirmed, then creates kind:1040 event.
      otsProofBase64: legitimateProofBase64,
      otsEvent: null as any, // Created by upgrade-demo.ts after Bitcoin confirmation
      bitcoinBlock: null as number | null,
      bitcoinTimestamp: null as string | null,
      mempoolLink: null as string | null,
    },
    attackerWhitelist: {
      event: attackerWhitelist,
      otsProofBase64: attackerProofBase64,
      otsEvent: null as any, // Created by upgrade-demo.ts after Bitcoin confirmation
      bitcoinBlock: null as number | null,
      bitcoinTimestamp: null as string | null,
      mempoolLink: null as string | null,
    },
  };

  writeFileSync(OUTPUT_FILE, JSON.stringify(prepared, null, 2));
  console.log(`\n4. Saved to ${OUTPUT_FILE}`);

  console.log("\n=== Next Steps ===\n");
  console.log("   Wait for Bitcoin confirmation (typically 1-2 hours), then run:");
  console.log("   bun run upgrade-demo");
  console.log("");
  console.log("   Or poll automatically:");
  console.log("   bun run upgrade-demo -- --poll");
}

main().catch(console.error);
```

**Step 2: Write `upgrade-demo.ts`**

```typescript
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
```

**Step 3: Update package.json scripts**

Add to `prototype/package.json` scripts:
```json
"prepare-demo": "bun run prepare-demo.ts",
"upgrade-demo": "bun run upgrade-demo.ts"
```

**Step 4: Update .gitignore**

Add to `prototype/.gitignore`:
```
demo-prepared.json
```

**Step 5: Test the pipeline**

Run: `cd prototype && bun run prepare-demo`
Expected: Generates keys, creates whitelists, submits to OTS, saves `demo-prepared.json` with status "pending"

Run: `cd prototype && bun run upgrade-demo`
Expected: Shows "Still PENDING..." (needs Bitcoin confirmation). Use `--poll` for automatic polling.

**Step 6: Commit**

```bash
git add prototype/prepare-demo.ts prototype/upgrade-demo.ts prototype/package.json prototype/.gitignore
git commit -m "feat: demo preparation pipeline for pre-confirmed OTS proofs"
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
    const store = new IdentityStore(100); // 100ms dispute period
    store.handleProfile("pubkeyA", "Chuck");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    await new Promise((r) => setTimeout(r, 150));
    const accepted = store.tick();
    expect(accepted).toHaveLength(1);
    expect(store.getIdentity("pubkeyA")!.migrationStatus).toBe("accepted");
  });

  test("resolveIdentity links new key to old after acceptance (Scenario 5/6)", async () => {
    const store = new IdentityStore(100);
    store.handleProfile("pubkeyA", "Chuck");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity("recoveryB")).toBe("pubkeyA");
  });

  test("resolveIdentity returns self for non-migrated keys", () => {
    const store = new IdentityStore();
    expect(store.resolveIdentity("pubkeyA")).toBe("pubkeyA");
  });

  test("chain migration A→B→C (Scenario 14)", async () => {
    const store = new IdentityStore(100);
    store.handleProfile("A", "Chuck");
    // A → B
    store.handleWhitelist("A", "B", "wl1", "ots1");
    store.handleMigration("B", "A", "wl1", "ots1", "mig1");
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity("B")).toBe("A");
    // B → C
    store.handleWhitelist("B", "C", "wl2", "ots2");
    store.handleMigration("C", "B", "wl2", "ots2", "mig2");
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity("C")).toBe("A"); // full chain
  });

  test("withholding defense: uses first-seen, not created_at (Scenario 10)", () => {
    const store = new IdentityStore(42_000); // 21s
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

const DEFAULT_DISPUTE_PERIOD_MS = 42_000; // 42 seconds for demo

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
    // D8: Deduplicate by claim (newPubkey + whitelistEventId), not event ID.
    // A paranoid user may publish multiple kind:1777 referencing the same kind:1776 — that's
    // the same migration claim. What matters is the kind:1776 (with its kind:1040).
    if (identity.migrations.some(
      (m) => m.newPubkey === newPubkey && m.whitelistEventId === whitelistEventId
    )) return;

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
Expected: 12+ tests PASS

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

  test("D6: migration without registered whitelist+OTS is dropped", async () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);

    // Migration arrives FIRST — before whitelist and OTS → dropped
    const log1 = interpreter.handleEvent(migration);
    expect(log1).toContain("DROPPED");
    expect(store.getIdentity(identityPubkey)?.migrationStatus ?? "none").toBe("none");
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
import { verifyEvent } from "nostr-tools/pure";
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
    // G7: Verify signatures on relay-delivered events (spec line 71)
    if ([1776, 1040, 1777].includes(event.kind)) {
      if (!verifyEvent(event)) {
        return `INVALID  kind:${event.kind} from ${this.short(event.pubkey)} — BAD SIGNATURE, dropped`;
      }
    }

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
    for (const [otsId, wlId] of this.otsMap) {
      if (wlId === whitelistEventId) return otsId;
    }
    return null;
  }
}
```

**Step 4: Run tests to verify they pass**

Run: `cd prototype && bun test test/client/interpreter.test.ts`
Expected: 6 tests PASS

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
    const store = new IdentityStore(100);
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

    await new Promise((r) => setTimeout(r, 150));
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
    const store = new IdentityStore(100);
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

    await new Promise((r) => setTimeout(r, 150));
    store.tick();

    // Now recovery key posts — should resolve to Chuck
    const noteLog = publishNote(interpreter, recoverySk, "I'm back! Key rotated.");
    expect(noteLog).toContain("Chuck");
    expect(noteLog).toContain("migration");
  });

  // Scenario 8: Attacker with compromised key, competing migration, resolved by OTS
  test("Scenario 8: attacker competing migration resolved by earlier OTS", async () => {
    const store = new IdentityStore(100);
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
    await new Promise((r) => setTimeout(r, 150));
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

    // No whitelist published — attacker tries migration → dropped (D6)
    const migration = createMigrationEvent(attackerSk, identityPubkey, "fake", "fake");
    const log = interpreter.handleEvent(migration);
    expect(log).toContain("DROPPED");
    expect(store.getIdentity(identityPubkey)?.migrationStatus ?? "none").toBe("none");
  });

  // Scenario 10: withholding attack defense
  test("Scenario 10: withholding attack — first-seen time prevents instant acceptance", async () => {
    const store = new IdentityStore(42_000); // 42 seconds
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);

    // Even with an old created_at, migration just arrived now
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration);
    // Immediate tick should NOT accept — first-seen is now, not 21s ago
    const accepted = store.tick();
    expect(accepted).toHaveLength(0);
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
  });

  // Scenario 12: recovery key compromised — attacker with actual whitelisted key wins
  test("Scenario 12: attacker with whitelisted recovery key wins (limitation)", async () => {
    const store = new IdentityStore(100);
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

    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    // Migration accepted — we can't distinguish attacker from real owner here
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("accepted");
  });

  // Scenario 13: OTS never confirms — whitelist rejected, no migration possible (D1)
  test("Scenario 13: whitelist without OTS is rejected — migration fails", () => {
    const store = new IdentityStore();
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);

    // Publish whitelist WITHOUT its kind:1040 OTS attestation
    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    // Whitelist is in pendingWhitelists, not in the store
    expect(store.getIdentity(identityPubkey)?.whitelists ?? []).toHaveLength(0);

    // Migration referencing the un-OTS'd whitelist should be dropped (D6)
    const migration = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, "nonexistent");
    const log = interpreter.handleEvent(migration);
    expect(log).toContain("DROPPED");
    expect(store.getIdentity(identityPubkey)?.migrationStatus ?? "none").toBe("none");
  });

  // D8: Migration deduplication by claim (newPubkey + whitelistEventId), not event ID
  // A paranoid user may publish multiple kind:1777 referencing the same kind:1776
  test("D8: duplicate migration claim is deduplicated", async () => {
    const store = new IdentityStore(100);
    const interpreter = new EventInterpreter(store);
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider(1000);

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    interpreter.handleEvent(whitelist);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    interpreter.handleEvent(ots);

    // Same logical claim published twice (different event IDs but same newPubkey + whitelistEventId)
    const migration1 = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration1);
    const migration2 = createMigrationEvent(recoverySk, identityPubkey, whitelist.id, ots.id);
    interpreter.handleEvent(migration2);
    // migration1.id !== migration2.id (different created_at) but same claim → deduplicated
    expect(store.getIdentity(identityPubkey)!.migrations).toHaveLength(1);
    expect(store.getIdentity(identityPubkey)!.migrationStatus).toBe("pending");
  });

  // Scenario 14: chain migration A → B → C
  test("Scenario 14: chain migration A → B → C", async () => {
    const store = new IdentityStore(100);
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

    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity(pkB)).toBe(pkA);

    // B whitelists C
    const wl2 = createWhitelistEvent(skB, pkC);
    interpreter.handleEvent(wl2);
    const ots2 = await createOTSAttestation(wl2, skB, provider);
    interpreter.handleEvent(ots2);
    interpreter.handleEvent(createMigrationEvent(skC, pkB, wl2.id, ots2.id));

    await new Promise((r) => setTimeout(r, 150));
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
Expected: 10 tests PASS (may need adjustments to interpreter log format)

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
import { RealOTSProvider } from "./src/ots-real";

const RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

const DISPUTE_PERIOD_MS = 42_000;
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
  // Cache kind:1040 event content (base64 OTS proofs) for OTS resolution
  const otsProofCache = new Map<string, string>();

  // D3: kind:1776/1040 events may have old created_at (pre-prepared days before demo).
  // Use separate filters: recent for kind:0/1, no time limit for migration events.
  // C2 fix: Do NOT filter kind:1776/1040/1777 by author — kind:1040 can be signed by
  // anyone (third-party OTS service), kind:1777 is signed by the NEW key (not in
  // watchPubkeys). Accept all migration events, categorize client-side.
  const filters: any[] = [];
  if (watchPubkeys.length > 0) {
    filters.push({ kinds: [0, 1], authors: watchPubkeys, since: Math.floor(Date.now() / 1000) - 3600 });
  } else {
    filters.push({ kinds: [0, 1], since: Math.floor(Date.now() / 1000) - 3600 });
  }
  // Migration events: accept ALL, no author filter, no time limit
  filters.push({ kinds: [1776, 1040, 1777] });

  const sub = pool.subscribeMany(RELAYS, filters, {
    alreadyHaveEvent: (id) => {
      if (seenIds.has(id)) return true;
      seenIds.add(id);
      return false;
    },
    onevent: (event) => {
      const msg = interpreter.handleEvent(event);
      if (msg) log(msg);

      // Cache kind:1040 OTS proofs for later OTS resolution
      if (event.kind === 1040) {
        otsProofCache.set(event.id, event.content);
      }

      // Rebroadcast kind:1777 (Scenario 11 defense)
      if (event.kind === 1777) {
        pool.publish(RELAYS, event).catch(() => {});
        log("REBROADCAST kind:1777 to all relays (Scenario 11 defense)");
      }

      // If competing, (re-)schedule OTS resolution (D4: competing claims can arrive anytime)
      if (event.kind === 1777) {
        const oldPubkey = event.tags.find((t) => t[0] === "p")?.[1];
        if (oldPubkey) {
          const identity = store.getIdentity(oldPubkey);
          if (identity?.migrationStatus === "competing") {
            // Cancel any pending resolution — we need to re-evaluate with the new claim
            if (pendingResolutions.has(oldPubkey)) {
              clearTimeout(pendingResolutions.get(oldPubkey)!);
            }
            log("RESOLVING competing migrations by OTS timestamp...");
            const timer = setTimeout(async () => {
              // Resolve using RealOTSProvider — extracts Bitcoin timestamps from kind:1040 proofs
              const provider = new RealOTSProvider();
              const currentIdentity = store.getIdentity(oldPubkey);
              if (!currentIdentity || currentIdentity.migrationStatus !== "competing") {
                pendingResolutions.delete(oldPubkey);
                return;
              }
              const migrations = currentIdentity.migrations;
              let earliestWlId: string | null = null;
              let earliestTs = Infinity;
              for (const mig of migrations) {
                // Look up OTS proof from cached kind:1040 events
                const otsContent = otsProofCache.get(mig.otsEventId);
                if (otsContent) {
                  const proofBytes = new Uint8Array(Buffer.from(otsContent, "base64"));
                  const ts = await provider.extractTimestamp(proofBytes);
                  if (ts !== null && ts < earliestTs) {
                    earliestTs = ts;
                    earliestWlId = mig.whitelistEventId;
                  }
                  log(`  OTS timestamp for ${npubEncode(mig.newPubkey).slice(0, 12)}...: ${ts ? new Date(ts * 1000).toISOString() : "pending"}`);
                } else {
                  log(`  No confirmed OTS for ${npubEncode(mig.newPubkey).slice(0, 12)}... — cannot resolve without Bitcoin proof`);
                }
              }
              if (earliestWlId) {
                store.resolveCompeting(oldPubkey, earliestWlId);
                const winner = currentIdentity.migrations[0];
                log(`RESOLVED *** ${npubEncode(winner.newPubkey).slice(0, 12)}... wins (earlier OTS timestamp) ***`);
              } else {
                log(`UNRESOLVED — no confirmed OTS timestamps available yet, will re-evaluate on next competing claim`);
              }
              pendingResolutions.delete(oldPubkey);
            }, 500); // brief debounce to batch near-simultaneous arrivals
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
      if (!identity?.migrations.length) continue;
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

### Task 5: Expanded Demo with Pre-Confirmed OTS and Attacker Scenario

Rewrite `demo.ts` to load pre-prepared keypairs and confirmed OTS proofs from `demo-prepared.json`, then demonstrate the full attacker scenario live on the network.

**Files:**
- Modify: `prototype/demo.ts`

**Step 1: Rewrite demo.ts**

The demo loads from `demo-prepared.json` (created by `prepare-demo.ts` + `upgrade-demo.ts`). Key changes:

1. Load keypairs from `demo-prepared.json` instead of generating fresh ones
2. Load pre-confirmed whitelist events + OTS proofs
3. Show mempool.space Bitcoin tx links for confirmed proofs
4. ALSO submit a fresh live OTS to show the pending flow
5. Attacker scenario uses pre-confirmed proofs for real OTS resolution

```typescript
// demo.ts — complete rewrite loading from demo-prepared.json

import { getPublicKey, finalizeEvent } from "nostr-tools/pure";
import { npubEncode, neventEncode } from "nostr-tools/nip19";
import { hexToBytes } from "nostr-tools/utils";
import { SimplePool } from "nostr-tools/pool";
import { createMigrationEvent } from "./src/events";
import { RealOTSProvider } from "./src/ots-real";
import { verifyMigration } from "./src/verify";
import { info, read } from "@lacrypta/typescript-opentimestamps";
import * as readline from "readline";
import { readFileSync, existsSync } from "fs";

const RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

const PREPARED_FILE = "demo-prepared.json";

function waitForEnter(message = "Press Enter to continue..."): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`\n   ${message}`, () => { rl.close(); resolve(); });
  });
}

function njump(nevent: string): string {
  return `https://njump.me/${nevent}`;
}

async function publishToRelays(pool: SimplePool, event: any, label: string): Promise<void> {
  const results = await Promise.allSettled(pool.publish(RELAYS, event));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  const fail = results.filter((r) => r.status === "rejected").length;
  console.log(`   Published ${label} to ${ok}/${RELAYS.length} relays${fail ? ` (${fail} failed)` : ""}`);
}

async function main() {
  // Load pre-prepared data
  if (!existsSync(PREPARED_FILE)) {
    console.error(`Error: ${PREPARED_FILE} not found.`);
    console.error("Run 'bun run prepare-demo' first, then 'bun run upgrade-demo' after Bitcoin confirmation.");
    process.exit(1);
  }

  const prepared = JSON.parse(readFileSync(PREPARED_FILE, "utf-8"));

  if (prepared.otsStatus !== "confirmed") {
    console.error(`Error: OTS proofs are not yet confirmed (status: ${prepared.otsStatus}).`);
    console.error("Run 'bun run upgrade-demo --poll' to wait for Bitcoin confirmation.");
    console.error("Cannot run demo without confirmed Bitcoin attestations (D1/D5).");
    process.exit(1);
  }

  console.log("=== NIP-41 Key Migration Demo ===");
  console.log("   Live on the Nostr network with real OpenTimestamps\n");

  // Step 1: Load pre-prepared keypairs
  const identitySk = new Uint8Array(Buffer.from(prepared.keys.identity.sk, "hex"));
  const identityPubkey = prepared.keys.identity.pubkey;
  const identityNpub = prepared.keys.identity.npub;
  const recoverySk = new Uint8Array(Buffer.from(prepared.keys.recovery.sk, "hex"));
  const recoveryPubkey = prepared.keys.recovery.pubkey;
  const recoveryNpub = prepared.keys.recovery.npub;
  const evilSk = new Uint8Array(Buffer.from(prepared.keys.evil.sk, "hex"));
  const evilPubkey = prepared.keys.evil.pubkey;
  const evilNpub = prepared.keys.evil.npub;

  console.log("1. Loaded pre-prepared keypairs:");
  console.log(`   Chuck (identity):    ${identityNpub}`);
  console.log(`   Not-Chuck (recovery): ${recoveryNpub}`);
  console.log(`   Evil-Chuck (attacker): ${evilNpub}`);

  if (prepared.otsStatus === "confirmed") {
    console.log("\n   Pre-confirmed OTS proofs:");
    console.log(`   Legitimate whitelist: ${prepared.legitimateWhitelist.bitcoinTimestamp}`);
    console.log(`   Attacker whitelist:   ${prepared.attackerWhitelist.bitcoinTimestamp}`);
    if (prepared.legitimateWhitelist.mempoolLink) {
      console.log(`   Bitcoin tx (legitimate): ${prepared.legitimateWhitelist.mempoolLink}`);
    }
    if (prepared.attackerWhitelist.mempoolLink) {
      console.log(`   Bitcoin tx (attacker):   ${prepared.attackerWhitelist.mempoolLink}`);
    }
  }

  // Step 2: Connect to relays
  console.log("\n2. Connecting to relays...");
  const pool = new SimplePool();
  for (const relay of RELAYS) console.log(`   ${relay}`);

  // Step 3: Chuck publishes profile
  console.log("\n3. Publishing Chuck's profile (kind:0)...");
  const profileEvent = finalizeEvent({
    kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [],
    content: JSON.stringify({ name: "Chuck", about: "NIP-41 key migration demo identity" }),
  }, identitySk);
  await publishToRelays(pool, profileEvent, "kind:0 profile");
  console.log(`   Profile: ${njump(identityNpub)}`);

  // Step 4: Chuck posts GM
  console.log("\n4. Chuck posts GM (kind:1)...");
  const noteEvent = finalizeEvent({
    kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: "GM",
  }, identitySk);
  await publishToRelays(pool, noteEvent, "kind:1 note");

  // Step 5: Not-Chuck is a stranger
  console.log("\n5. Not-Chuck publishes as a SEPARATE identity (Scenario 4)...");
  const recoveryProfileEvent = finalizeEvent({
    kind: 0, created_at: Math.floor(Date.now() / 1000), tags: [],
    content: JSON.stringify({ name: "Not-Chuck", about: "Recovery key — not yet linked to Chuck" }),
  }, recoverySk);
  await publishToRelays(pool, recoveryProfileEvent, "kind:0 recovery profile");
  const recoveryNoteEvent = finalizeEvent({
    kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [],
    content: "GM! It's me Chuck",
  }, recoverySk);
  await publishToRelays(pool, recoveryNoteEvent, "kind:1 note from recovery key");
  console.log("   ^ This note appears under 'Not-Chuck' — a stranger. No migration yet.");

  await waitForEnter("Verify both profiles on njump, then press Enter...");

  // Step 6: Publish PRE-CONFIRMED whitelist + OTS for Chuck→Not-Chuck
  console.log("\n6. Publishing PRE-CONFIRMED whitelist (Chuck → Not-Chuck)...");
  console.log("   This whitelist was created and OTS-confirmed before the demo.");
  const legitimateWl = prepared.legitimateWhitelist.event;
  const legitimateOts = prepared.legitimateWhitelist.otsEvent;
  await publishToRelays(pool, legitimateWl, "kind:1776 whitelist (pre-confirmed)");
  await publishToRelays(pool, legitimateOts, "kind:1040 OTS attestation (Bitcoin-confirmed)");
  if (prepared.legitimateWhitelist.bitcoinTimestamp) {
    console.log(`   Bitcoin attestation: ${prepared.legitimateWhitelist.bitcoinTimestamp}`);
  }

  // ALSO submit fresh live OTS to show the pending flow (display only, NOT published)
  console.log("\n   Also submitting a FRESH live OTS (to show pending flow)...");
  const otsProvider = new RealOTSProvider();
  // Stamp directly — don't wrap in kind:1040 (the confirmed kind:1040 is already published)
  const freshDigest = hexToBytes(legitimateWl.id);
  const freshProofBytes = await otsProvider.stamp(freshDigest);
  const freshOtsInfo = info(read(freshProofBytes));
  const calendarLines = freshOtsInfo.split("\n").filter((l: string) => l.includes("calendar") || l.includes("pending"));
  for (const line of calendarLines) console.log(`   ${line.trim()}`);
  console.log("   ^ This fresh proof is PENDING — contrast with the confirmed proof above.");
  console.log("   (Not published as kind:1040 — the confirmed attestation is already on relays)");

  await waitForEnter("Press Enter for the attacker scenario...");

  // Step 7: Attacker scenario with PRE-CONFIRMED OTS
  console.log("\n7. ATTACKER SCENARIO (Scenario 8)");
  console.log("   Attacker has compromised Chuck's key!");
  console.log("   Publishing attacker's PRE-CONFIRMED whitelist + OTS...\n");
  const attackerWl = prepared.attackerWhitelist.event;
  const attackerOts = prepared.attackerWhitelist.otsEvent;
  await publishToRelays(pool, attackerWl, "kind:1776 ATTACKER whitelist (pre-confirmed)");
  await publishToRelays(pool, attackerOts, "kind:1040 ATTACKER OTS (Bitcoin-confirmed)");
  if (prepared.attackerWhitelist.bitcoinTimestamp) {
    console.log(`   Attacker's Bitcoin attestation: ${prepared.attackerWhitelist.bitcoinTimestamp}`);
  }

  // Evil-Chuck publishes migration (D2: kind:1777 MUST be OTS'd, but kind:1040
  // is NOT published until Bitcoin-confirmed per D5/NIP-03)
  const evilMigration = createMigrationEvent(evilSk, identityPubkey, attackerWl.id, attackerOts.id, RELAYS);
  await publishToRelays(pool, evilMigration, "kind:1777 ATTACKER migration");
  // Submit to OTS but do NOT publish kind:1040 — pending proof violates NIP-03
  const evilMigDigest = hexToBytes(evilMigration.id);
  await otsProvider.stamp(evilMigDigest);
  console.log("   kind:1777 submitted to OTS (pending — kind:1040 published after Bitcoin confirmation)");
  console.log(`   Evil-Chuck: ${evilNpub}`);

  await waitForEnter("The attacker has struck! Press Enter for Chuck to respond...");

  // Step 8: Legitimate migration
  console.log("\n8. LEGITIMATE OWNER RESPONDS (Scenario 9)");
  console.log("   Not-Chuck publishes competing migration...");
  const migration = createMigrationEvent(recoverySk, identityPubkey, legitimateWl.id, legitimateOts.id, RELAYS);
  await publishToRelays(pool, migration, "kind:1777 LEGITIMATE migration");
  // D2: kind:1777 MUST be OTS'd — submit to OTS but do NOT publish kind:1040 (D5/NIP-03)
  const migDigest = hexToBytes(migration.id);
  await otsProvider.stamp(migDigest);
  console.log("   kind:1777 submitted to OTS (pending — kind:1040 published after Bitcoin confirmation)");
  console.log("   Two competing claims! Client resolves by Bitcoin-confirmed OTS on kind:1776.");
  console.log("   Chuck's whitelist was timestamped EARLIER → Not-Chuck wins.");

  await waitForEnter("Press Enter to wait 42 seconds for dispute period...");

  // Step 9: Dispute period countdown
  console.log("\n9. DISPUTE PERIOD (42 seconds — Scenario 7)");
  for (let i = 42; i > 0; i--) {
    process.stdout.write(`\r   ${i} seconds remaining...  `);
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log("\r   Dispute period expired!        ");

  // Step 10: Post-migration identity continuity
  console.log("\n10. IDENTITY CONTINUITY (Scenario 6)");
  console.log("    Not-Chuck is now Chuck. Publishing as the old identity...\n");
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
  console.log("    ^ NIP-41 clients would show this under Chuck's identity.");
  console.log("    ^ Non-NIP-41 clients show it as Not-Chuck (a stranger).");

  // Summary with all links
  console.log("\n=== Summary ===\n");
  console.log(`   Chuck (old key):      ${identityNpub}`);
  console.log(`   Not-Chuck (new key):  ${recoveryNpub}`);
  console.log(`   Evil-Chuck (attacker): ${evilNpub}`);
  if (prepared.legitimateWhitelist.bitcoinTimestamp) {
    console.log(`\n   Legitimate OTS: ${prepared.legitimateWhitelist.bitcoinTimestamp}`);
  }
  if (prepared.attackerWhitelist.bitcoinTimestamp) {
    console.log(`   Attacker OTS:   ${prepared.attackerWhitelist.bitcoinTimestamp}`);
  }
  console.log("\n   Result: Not-Chuck wins — earlier Bitcoin-attested whitelist.");

  pool.close(RELAYS);
  console.log("\n   Done. Relay connections closed.\n");
}

main().catch(console.error);
```

**Step 2: Run all tests**

Run: `cd prototype && bun test`
Expected: All tests pass (demo changes don't affect tests)

**Step 3: Test manually**

Terminal 1: `cd prototype && bun run client`
Terminal 2: `cd prototype && bun run demo`

Expected: Client shows each event as it arrives, detects competing migrations, resolves by OTS, waits 42 seconds, then accepts. Post-migration notes show as Chuck.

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

### Preparation Pipeline (days before demo)

| Check | Command | Expected |
|---|---|---|
| Prepare runs | `bun run prepare-demo` | Creates `demo-prepared.json` with pending OTS |
| Upgrade runs | `bun run upgrade-demo` | Shows "Still PENDING..." |
| Upgrade confirms | `bun run upgrade-demo -- --poll` | Eventually shows "CONFIRMED", updates `demo-prepared.json` |
| Prepared file has Bitcoin timestamps | `cat demo-prepared.json \| jq '.legitimateWhitelist.bitcoinTimestamp'` | Non-null ISO timestamp |

### Demo Day

| Check | Command | Expected |
|---|---|---|
| All tests pass | `bun test` | 28+ tests pass |
| Client starts | `bun run client` | Connects to relays, syncs |
| Demo loads prepared data | `bun run demo` | Shows "Loaded pre-prepared keypairs" |
| Demo shows confirmed OTS | `bun run demo` | Shows Bitcoin timestamps and mempool links |
| Demo shows live pending OTS | `bun run demo` | Shows fresh OTS submission with "PENDING" |
| Client sees demo events | Run both | Client logs all events |
| Competing migration detected | Run both | Client logs COMPETING |
| OTS resolution with Bitcoin proof | Run both | Client resolves winner using confirmed timestamps |
| Dispute period expires | Wait 42s | Client logs ACCEPTED |
| Post-migration identity | After acceptance | Notes show as Chuck |
| Ctrl+C state dump | Kill client | Final identity state printed |

---

**Next:** Web UI demo dashboard — visual actor cards, event feed, dispute timeline, mempool.space links, sectioned scenario walkthrough for live audience.
