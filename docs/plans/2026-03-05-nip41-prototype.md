# NIP-41 Key Migration Prototype Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a working TypeScript proof-of-concept of NIP-41 (#829) key migration — kind:1776 whitelisting, kind:1040 OTS attestation, kind:1777 migration, and verification.

**Architecture:** Three source modules (events, ots, verify) exporting pure functions that take secret keys and return signed Nostr events. OTS uses a provider interface with a mock implementation for testing/demo. Verification is stateless — individual migration validation + a separate function for resolving competing migrations.

**Tech Stack:** TypeScript, bun runtime, nostr-tools (event creation/signing/verification), @noble/hashes (hex utils), @lacrypta/typescript-opentimestamps (real OTS)

**Why nostr-tools instead of applesauce-factory?** Our library creates protocol primitives — specific event kinds with exact tag structures. nostr-tools' `finalizeEvent(template, sk)` is synchronous and direct. applesauce-factory's `EventFactory` + `blueprint` pattern adds async overhead and signer abstraction designed for interactive clients, not library code. nostr-tools is applesauce's own foundation — same crypto, less ceremony.

---

### Task 1: Project scaffolding

**Files:**
- Create: `prototype/package.json`
- Create: `prototype/tsconfig.json`

**Step 1: Initialize project**

```bash
cd prototype && bun init -y
```

**Step 2: Install dependencies**

```bash
bun add nostr-tools @noble/hashes @lacrypta/typescript-opentimestamps
```

**Step 3: Configure tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "outDir": "dist",
    "declaration": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*", "demo.ts", "test/**/*"]
}
```

**Step 4: Add package.json scripts**

```json
{
  "scripts": {
    "test": "bun test",
    "demo": "bun run demo.ts"
  }
}
```

**Step 5: Commit**

```bash
git add prototype/
git commit -m "prototype: scaffold project with bun and nostr-tools"
```

---

### Task 2: Event creation functions + tests

**Files:**
- Create: `prototype/src/events.ts`
- Create: `prototype/test/events.test.ts`

**Step 1: Write failing tests for createWhitelistEvent and createMigrationEvent**

```typescript
// test/events.test.ts
import { describe, test, expect } from "bun:test";
import { verifyEvent } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

describe("createWhitelistEvent", () => {
  test("creates valid kind:1776 with correct tags", () => {
    const identitySk = generateSecretKey();
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);

    const event = createWhitelistEvent(identitySk, recoveryPubkey);

    expect(event.kind).toBe(1776);
    expect(event.tags).toContainEqual(["p", recoveryPubkey]);
    expect(event.tags).toContainEqual(["alt", "pubkey whitelisting event"]);
    expect(event.pubkey).toBe(getPublicKey(identitySk));
    expect(verifyEvent(event)).toBe(true);
  });
});

describe("createMigrationEvent", () => {
  test("creates valid kind:1777 with correct tags", () => {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();

    const whitelist = createWhitelistEvent(identitySk, getPublicKey(recoverySk));
    const otsEventId = "a".repeat(64); // fake OTS event ID

    const migration = createMigrationEvent(
      recoverySk,
      identityPubkey,
      whitelist.id,
      otsEventId
    );

    expect(migration.kind).toBe(1777);
    expect(migration.pubkey).toBe(getPublicKey(recoverySk));
    expect(migration.tags).toContainEqual(["p", identityPubkey]);
    expect(migration.tags).toContainEqual(["e", whitelist.id]);
    expect(migration.tags).toContainEqual(["proof", otsEventId]);
    expect(migration.tags).toContainEqual(["alt", "pubkey migration event"]);
    expect(verifyEvent(migration)).toBe(true);
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
cd prototype && bun test
```

Expected: FAIL — module `../src/events` not found.

**Step 3: Implement event creation functions**

```typescript
// src/events.ts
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
  otsEventId: string
): VerifiedEvent {
  return finalizeEvent(
    {
      kind: 1777,
      content: "",
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["p", oldPubkey],
        ["e", whitelistEventId],
        ["proof", otsEventId],
        ["alt", "pubkey migration event"],
      ],
    },
    recoverySk
  );
}
```

**Step 4: Run tests to verify they pass**

```bash
cd prototype && bun test
```

Expected: PASS

**Step 5: Commit**

```bash
git add prototype/src/events.ts prototype/test/events.test.ts
git commit -m "prototype: event creation functions (kind:1776, kind:1777)"
```

---

### Task 3: OTS attestation (mock provider) + tests

**Files:**
- Create: `prototype/src/ots.ts`
- Create: `prototype/test/ots.test.ts`

**Step 1: Write failing tests**

```typescript
// test/ots.test.ts
import { describe, test, expect } from "bun:test";
import { verifyEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";
import { createWhitelistEvent } from "../src/events";

describe("createOTSAttestation", () => {
  test("creates valid kind:1040 referencing the target event", async () => {
    const sk = generateSecretKey();
    const recoverySk = generateSecretKey();
    const whitelist = createWhitelistEvent(sk, getPublicKey(recoverySk));
    const provider = new MockOTSProvider();

    const ots = await createOTSAttestation(whitelist, sk, provider);

    expect(ots.kind).toBe(1040);
    expect(ots.tags).toContainEqual(["e", whitelist.id, ""]);
    expect(ots.tags).toContainEqual(["k", "1776"]);
    expect(ots.content.length).toBeGreaterThan(0);
    expect(verifyEvent(ots)).toBe(true);
  });

  test("mock proof verifies against correct event ID", async () => {
    const provider = new MockOTSProvider();
    const digest = new Uint8Array(32).fill(0xab);
    const proof = await provider.stamp(digest);
    expect(await provider.verify(proof, digest)).toBe(true);
  });

  test("mock proof rejects wrong event ID", async () => {
    const provider = new MockOTSProvider();
    const digest = new Uint8Array(32).fill(0xab);
    const wrongDigest = new Uint8Array(32).fill(0xcd);
    const proof = await provider.stamp(digest);
    expect(await provider.verify(proof, wrongDigest)).toBe(false);
  });
});
```

**Step 2: Run tests to verify they fail**

```bash
cd prototype && bun test
```

Expected: FAIL — module `../src/ots` not found.

**Step 3: Implement OTS provider and attestation**

```typescript
// src/ots.ts
import { finalizeEvent } from "nostr-tools/pure";
import type { VerifiedEvent } from "nostr-tools/pure";
import { hexToBytes } from "@noble/hashes/utils";

/** Interface for OTS providers (mock or real). Async to support network-based providers. */
export interface OTSProvider {
  stamp(digest: Uint8Array): Promise<Uint8Array>;
  verify(proof: Uint8Array, digest: Uint8Array): Promise<boolean>;
  /** Timestamp encoded in the proof, if available. */
  extractTimestamp?(proof: Uint8Array): Promise<number | null>;
}

/** Mock OTS provider for testing and demos. */
export class MockOTSProvider implements OTSProvider {
  private timestamp: number;

  constructor(timestamp?: number) {
    this.timestamp = timestamp ?? Math.floor(Date.now() / 1000);
  }

  async stamp(digest: Uint8Array): Promise<Uint8Array> {
    // Format: "MOCK-OTS:" + hex(digest) + ":" + timestamp
    const encoder = new TextEncoder();
    const hexDigest = Array.from(digest)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return encoder.encode(`MOCK-OTS:${hexDigest}:${this.timestamp}`);
  }

  async verify(proof: Uint8Array, digest: Uint8Array): Promise<boolean> {
    const decoded = new TextDecoder().decode(proof);
    if (!decoded.startsWith("MOCK-OTS:")) return false;
    const hexDigest = Array.from(digest)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const parts = decoded.split(":");
    return parts[1] === hexDigest;
  }

  async extractTimestamp(proof: Uint8Array): Promise<number | null> {
    const decoded = new TextDecoder().decode(proof);
    const parts = decoded.split(":");
    return parts[2] ? parseInt(parts[2]) : null;
  }
}

/**
 * Create a kind:1040 OTS attestation event (NIP-03).
 * Content is the OTS proof bytes as a string.
 */
export async function createOTSAttestation(
  attestedEvent: VerifiedEvent,
  signerSk: Uint8Array,
  provider: OTSProvider
): Promise<VerifiedEvent> {
  const digest = hexToBytes(attestedEvent.id);
  const proof = await provider.stamp(digest);
  const content = new TextDecoder().decode(proof);

  return finalizeEvent(
    {
      kind: 1040,
      content,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["e", attestedEvent.id, ""],
        ["k", String(attestedEvent.kind)],
      ],
    },
    signerSk
  );
}
```

**Step 4: Run tests to verify they pass**

```bash
cd prototype && bun test
```

Expected: PASS

**Step 5: Commit**

```bash
git add prototype/src/ots.ts prototype/test/ots.test.ts
git commit -m "prototype: OTS attestation with mock provider (kind:1040)"
```

---

### Task 4: Verification functions + happy path test

**Files:**
- Create: `prototype/src/verify.ts`
- Create: `prototype/test/verify.test.ts`

**Step 1: Write failing happy path test**

```typescript
// test/verify.test.ts
import { describe, test, expect } from "bun:test";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "../src/events";
import { createOTSAttestation, MockOTSProvider } from "../src/ots";
import { verifyMigration } from "../src/verify";

describe("verifyMigration", () => {
  async function setupValidMigration() {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const recoveryPubkey = getPublicKey(recoverySk);
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    const migration = createMigrationEvent(
      recoverySk,
      identityPubkey,
      whitelist.id,
      ots.id
    );

    return { whitelist, ots, migration, provider, identitySk, recoverySk };
  }

  test("happy path: valid migration chain passes", async () => {
    const { migration, whitelist, ots, provider } = await setupValidMigration();
    const result = await verifyMigration(migration, whitelist, ots, provider);
    expect(result.valid).toBe(true);
  });
});
```

**Step 2: Run test to verify it fails**

```bash
cd prototype && bun test
```

Expected: FAIL — module `../src/verify` not found.

**Step 3: Implement verifyMigration**

```typescript
// src/verify.ts
import { verifyEvent } from "nostr-tools/pure";
import type { VerifiedEvent } from "nostr-tools/pure";
import { hexToBytes } from "@noble/hashes/utils";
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

  // 6. Verify OTS proof against whitelist event ID
  const proof = new TextEncoder().encode(otsAttestation.content);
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
  otsProvider: OTSProvider & { extractTimestamp(proof: Uint8Array): Promise<number | null> }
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

    const proof = new TextEncoder().encode(bundle.ots.content);
    const ts = await otsProvider.extractTimestamp(proof);
    if (ts !== null && ts < earliestTimestamp) {
      earliestTimestamp = ts;
      earliest = bundle;
    }
  }

  return earliest;
}
```

**Step 4: Run tests to verify happy path passes**

```bash
cd prototype && bun test
```

Expected: PASS

**Step 5: Commit**

```bash
git add prototype/src/verify.ts prototype/test/verify.test.ts
git commit -m "prototype: migration verification with happy path test"
```

---

### Task 5: Rejection and competing migration tests

**Files:**
- Modify: `prototype/test/verify.test.ts`

**Step 1: Add rejection tests to verify.test.ts**

```typescript
// Add to test/verify.test.ts, inside the describe("verifyMigration") block:

  test("rejects migration signed by non-whitelisted key", async () => {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);
    const recoverySk = generateSecretKey();
    const attackerSk = generateSecretKey();
    const provider = new MockOTSProvider();

    const whitelist = createWhitelistEvent(identitySk, getPublicKey(recoverySk));
    const ots = await createOTSAttestation(whitelist, identitySk, provider);
    // Attacker signs migration with their own key (not whitelisted)
    const migration = createMigrationEvent(
      attackerSk,
      identityPubkey,
      whitelist.id,
      ots.id
    );

    const result = await verifyMigration(migration, whitelist, ots, provider);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("whitelisted");
  });

  test("rejects tampered event (modified content)", async () => {
    const { migration, whitelist, ots, provider } = await setupValidMigration();
    // Tamper with the whitelist event content
    const tampered = { ...whitelist, content: "tampered" };
    const result = await verifyMigration(migration, tampered as any, ots, provider);
    expect(result.valid).toBe(false);
  });
```

**Step 2: Add competing migration test**

```typescript
// Add to test/verify.test.ts:
import { resolveCompetingMigrations } from "../src/verify";

describe("resolveCompetingMigrations", () => {
  test("earlier OTS timestamp wins", async () => {
    const identitySk = generateSecretKey();
    const identityPubkey = getPublicKey(identitySk);

    // First whitelist (earlier timestamp)
    const recovery1Sk = generateSecretKey();
    const provider1 = new MockOTSProvider(1000);
    const whitelist1 = createWhitelistEvent(identitySk, getPublicKey(recovery1Sk));
    const ots1 = await createOTSAttestation(whitelist1, identitySk, provider1);
    const migration1 = createMigrationEvent(
      recovery1Sk,
      identityPubkey,
      whitelist1.id,
      ots1.id
    );

    // Second whitelist (later timestamp)
    const recovery2Sk = generateSecretKey();
    const provider2 = new MockOTSProvider(2000);
    const whitelist2 = createWhitelistEvent(identitySk, getPublicKey(recovery2Sk));
    const ots2 = await createOTSAttestation(whitelist2, identitySk, provider2);
    const migration2 = createMigrationEvent(
      recovery2Sk,
      identityPubkey,
      whitelist2.id,
      ots2.id
    );

    // Use a fresh provider for verification (it can verify both mock formats)
    const resolver = new MockOTSProvider();
    const winner = await resolveCompetingMigrations(
      [
        { migration: migration2, whitelist: whitelist2, ots: ots2 },
        { migration: migration1, whitelist: whitelist1, ots: ots1 },
      ],
      resolver
    );

    expect(winner).not.toBeNull();
    expect(winner!.whitelist.id).toBe(whitelist1.id);
  });
});
```

**Step 3: Run all tests**

```bash
cd prototype && bun test
```

Expected: ALL PASS

**Step 4: Commit**

```bash
git add prototype/test/verify.test.ts
git commit -m "prototype: rejection and competing migration tests"
```

---

### Task 6: Index module + demo script

**Files:**
- Create: `prototype/src/index.ts`
- Create: `prototype/demo.ts`

**Step 1: Create index re-export**

```typescript
// src/index.ts
export { createWhitelistEvent, createMigrationEvent } from "./events";
export { createOTSAttestation, MockOTSProvider } from "./ots";
export type { OTSProvider } from "./ots";
export { RealOTSProvider } from "./ots-real";
export { verifyMigration, resolveCompetingMigrations } from "./verify";
export type { VerificationResult, MigrationBundle } from "./verify";
```

**Step 2: Create demo script**

```typescript
// demo.ts
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { createWhitelistEvent, createMigrationEvent } from "./src/events";
import { createOTSAttestation, MockOTSProvider } from "./src/ots";
import { verifyMigration } from "./src/verify";
import type { OTSProvider } from "./src/ots";

const useRealOTS = process.argv.includes("--real-ots");

async function main() {
  let provider: OTSProvider;
  if (useRealOTS) {
    const { RealOTSProvider } = await import("./src/ots-real");
    provider = new RealOTSProvider();
    console.log("=== NIP-41 Key Migration Demo (REAL OTS) ===\n");
  } else {
    provider = new MockOTSProvider();
    console.log("=== NIP-41 Key Migration Demo (mock OTS) ===\n");
  }

  // 1. Generate keypairs
  const identitySk = generateSecretKey();
  const identityPubkey = getPublicKey(identitySk);
  const recoverySk = generateSecretKey();
  const recoveryPubkey = getPublicKey(recoverySk);

  console.log("1. Generated keypairs:");
  console.log(`   Identity:  ${identityPubkey}`);
  console.log(`   Recovery:  ${recoveryPubkey}\n`);

  // 2. Create kind:1776 whitelist
  const whitelist = createWhitelistEvent(identitySk, recoveryPubkey);
  console.log("2. Created kind:1776 whitelist event:");
  console.log(`   ID:     ${whitelist.id}`);
  console.log(`   Pubkey: ${whitelist.pubkey} (identity)`);
  console.log(`   P-tag:  ${whitelist.tags.find((t) => t[0] === "p")?.[1]} (recovery)\n`);

  // 3. Create kind:1040 OTS attestation
  if (useRealOTS) console.log("   Submitting to OTS calendar servers...");
  const ots = await createOTSAttestation(whitelist, identitySk, provider);
  console.log("3. Created kind:1040 OTS attestation:");
  console.log(`   ID:      ${ots.id}`);
  console.log(`   Attests: ${ots.tags.find((t) => t[0] === "e")?.[1]}`);
  if (useRealOTS) console.log("   Note: proof is PENDING — needs Bitcoin block confirmation to verify");
  console.log();

  // 4. Create kind:1777 migration
  const migration = createMigrationEvent(
    recoverySk,
    identityPubkey,
    whitelist.id,
    ots.id
  );
  console.log("4. Created kind:1777 migration event:");
  console.log(`   ID:        ${migration.id}`);
  console.log(`   Pubkey:    ${migration.pubkey} (recovery, now claiming identity)`);
  console.log(`   Old key:   ${migration.tags.find((t) => t[0] === "p")?.[1]}`);
  console.log(`   Whitelist: ${migration.tags.find((t) => t[0] === "e")?.[1]}`);
  console.log(`   OTS proof: ${migration.tags.find((t) => t[0] === "proof")?.[1]}\n`);

  // 5. Verify
  const result = await verifyMigration(migration, whitelist, ots, provider);
  console.log("5. Verification result:");
  console.log(`   Valid:  ${result.valid}`);
  if (result.reason) console.log(`   Reason: ${result.reason}`);

  console.log("\n=== Full Events (JSON) ===\n");
  console.log("kind:1776 (whitelist):");
  console.log(JSON.stringify(whitelist, null, 2));
  console.log("\nkind:1040 (OTS attestation):");
  console.log(JSON.stringify(ots, null, 2));
  console.log("\nkind:1777 (migration):");
  console.log(JSON.stringify(migration, null, 2));
}

main().catch(console.error);
```

**Step 3: Run demo**

```bash
cd prototype && bun run demo
```

Expected: Full lifecycle printed with `Valid: true`.

**Step 4: Commit**

```bash
git add prototype/src/index.ts prototype/demo.ts
git commit -m "prototype: demo script and index module"
```

---

### Task 7: Real OTS provider

**Files:**
- Create: `prototype/src/ots-real.ts`
- Create: `prototype/test/ots-real.test.ts`

**Step 1: Write test for RealOTSProvider**

```typescript
// test/ots-real.test.ts
import { describe, test, expect } from "bun:test";
import { RealOTSProvider } from "../src/ots-real";

describe("RealOTSProvider", () => {
  test("stamps a digest against real calendar servers", async () => {
    const provider = new RealOTSProvider();
    const digest = new Uint8Array(32);
    crypto.getRandomValues(digest);

    const proof = await provider.stamp(digest);

    // Should return non-empty OTS proof bytes
    expect(proof.length).toBeGreaterThan(0);
    // OTS files start with magic bytes: \x00 O p e n T i m e s t a m p s
    expect(proof[0]).toBe(0x00);
    expect(new TextDecoder().decode(proof.slice(1, 16))).toContain("OpenTimestamps");
  }, 15000); // 15s timeout for network call

  test("pending proof cannot be verified yet (no Bitcoin attestation)", async () => {
    const provider = new RealOTSProvider();
    const digest = new Uint8Array(32);
    crypto.getRandomValues(digest);

    const proof = await provider.stamp(digest);
    // Freshly stamped proof is pending — verify should return false
    const verified = await provider.verify(proof, digest);
    expect(verified).toBe(false);
  }, 15000);
});
```

**Step 2: Run test to verify it fails**

```bash
cd prototype && bun test test/ots-real.test.ts
```

Expected: FAIL — module `../src/ots-real` not found.

**Step 3: Implement RealOTSProvider**

```typescript
// src/ots-real.ts
import { submit, read, write, verify as otsVerify, verifiers } from "@lacrypta/typescript-opentimestamps";
import type { OTSProvider } from "./ots";

const DEFAULT_CALENDARS = [
  "https://a.pool.opentimestamps.org",
  "https://b.pool.opentimestamps.org",
  "https://alice.btc.calendar.opentimestamps.org",
];

/**
 * Real OTS provider using OpenTimestamps calendar servers.
 *
 * stamp() submits to calendar servers and returns a pending proof.
 * verify() checks for a confirmed Bitcoin attestation (will fail on pending proofs).
 */
export class RealOTSProvider implements OTSProvider {
  private calendars: string[];

  constructor(calendars?: string[]) {
    this.calendars = calendars ?? DEFAULT_CALENDARS;
  }

  async stamp(digest: Uint8Array): Promise<Uint8Array> {
    const timestamp = await submit(digest, this.calendars);
    return write(timestamp);
  }

  async verify(proof: Uint8Array, digest: Uint8Array): Promise<boolean> {
    try {
      const timestamp = read(proof);
      const { attestations } = await otsVerify(timestamp, verifiers);
      return Object.keys(attestations).length > 0;
    } catch {
      return false;
    }
  }

  async extractTimestamp(proof: Uint8Array): Promise<number | null> {
    try {
      const timestamp = read(proof);
      const { attestations } = await otsVerify(timestamp, verifiers);
      const times = Object.keys(attestations).map(Number).filter((n) => !isNaN(n));
      return times.length > 0 ? Math.min(...times) : null;
    } catch {
      return null;
    }
  }
}
```

**Step 4: Run test**

```bash
cd prototype && bun test test/ots-real.test.ts
```

Expected: PASS — stamp succeeds (network call to calendar servers), verify returns false (proof is pending, no Bitcoin attestation yet).

**Note:** These tests require network access. They hit real OTS calendar servers. The test timeout is set to 15s.

**Step 5: Commit**

```bash
git add prototype/src/ots-real.ts prototype/test/ots-real.test.ts
git commit -m "prototype: real OTS provider using @lacrypta/typescript-opentimestamps"
```

---

### Task 8: README

**Files:**
- Create: `prototype/README.md`

**Step 1: Write README**

```markdown
# NIP-41 Key Migration Prototype

Proof-of-concept implementation of [NIP-41 (#829)](https://github.com/nostr-protocol/nips/pull/829) — cryptographic key migration for Nostr using pre-rotation commitments and OpenTimestamps.

## What It Demonstrates

1. **Whitelist** (`kind:1776`): Identity key pre-commits to a recovery pubkey
2. **Attest** (`kind:1040`): OpenTimestamps proof anchors the whitelist to a point in time (NIP-03)
3. **Migrate** (`kind:1777`): Recovery key claims the identity, referencing the whitelist and OTS proof
4. **Verify**: Clients validate the full chain — signatures, cross-references, and OTS proof

## Quick Start

```bash
bun install
bun test
bun run demo              # uses mock OTS
bun run demo --real-ots   # uses real OTS calendar servers
```

## Project Structure

- `src/events.ts` — Event creation (kind:1776, kind:1777)
- `src/ots.ts` — OTS provider interface, mock provider, and `createOTSAttestation`
- `src/ots-real.ts` — Real OTS provider using calendar servers and Bitcoin attestation
- `src/verify.ts` — Migration verification and competing migration resolution
- `test/` — Test suite covering happy path, rejection cases, and competing migrations
- `demo.ts` — CLI demo of the full lifecycle

## OTS Providers

Two OTS providers implement the same `OTSProvider` interface:

- **MockOTSProvider** (default) — deterministic fake proofs for testing and fast demos
- **RealOTSProvider** (`--real-ots`) — submits to real OTS calendar servers. The proof is initially *pending*; it needs a Bitcoin block confirmation (~1-2 hours) before it can be verified. Use `upgrade()` on the proof later to check for confirmation.

## Spec Reference

- NIP-41 spec: `../specs/nip-41-key-migration.md`
- NIP-03 (OTS attestations): https://github.com/nostr-protocol/nips/blob/master/03.md
```

**Step 2: Commit**

```bash
git add prototype/README.md
git commit -m "prototype: README"
```

---

### Task 9: Final verification

**Step 1: Run full test suite**

```bash
cd prototype && bun test
```

Expected: ALL PASS (4+ tests)

**Step 2: Run demo**

```bash
cd prototype && bun run demo
```

Expected: Full lifecycle output with `Valid: true`

**Step 3: Verify clean install**

```bash
rm -rf prototype/node_modules && cd prototype && bun install && bun test && bun run demo
```

Expected: All green from a clean slate.

**Step 4: Final commit if any changes**

```bash
git add -A prototype/ && git status
```
