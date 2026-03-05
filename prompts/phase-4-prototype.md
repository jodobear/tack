# Phase 4: Working Prototype

## What We're Implementing

NIP-41 Key Migration (#829 by pablof7z). Spec: `specs/nip-41-key-migration.md`.

Two event kinds:
- `kind:1776` — whitelist a recovery pubkey, OTS-timestamped
- `kind:1777` — migrate to the whitelisted pubkey, with 21-day observation window

## Task

Build a TypeScript proof-of-concept in `prototype/` using hzrd149/applesauce.

## What to Build

### 1. Library (`prototype/src/`)

Functions implementing the NIP-41 primitives:

- **`createWhitelistEvent(currentPrivkey, recoveryPubkey)`** → signed `kind:1776` event
- **`createOTSAttestation(event, options?: { mock?: boolean })`** → signed `kind:1040` event (NIP-03)
  - Real path: submit event ID to OTS calendar servers, get proof
  - Mock path (`mock: true`): generate a fake attestation for demo/testing
- **`createMigrationEvent(recoveryPrivkey, oldPubkey, whitelistEventId, otsEventId)`** → signed `kind:1777` event
- **`verifyMigration(migrationEvent, whitelistEvent, otsEvent)`** → boolean
  - Check signatures on all events
  - Check `kind:1777`'s `pubkey` matches `kind:1776`'s `p` tag
  - Check `kind:1777`'s `e` tag references the `kind:1776` event
  - Check `kind:1040` attests to the `kind:1776` event
  - Check no competing `kind:1777` exists with an older valid OTS proof

### 2. Tests (`prototype/test/`)

- Happy path: whitelist → migrate → verify succeeds
- Wrong recovery key: migration signed by non-whitelisted key → verify rejects
- Competing migration: two `kind:1777` events, one with earlier OTS → correct one wins
- Signature tampering: modified event → verify rejects

### 3. CLI Demo (`prototype/demo.ts`)

A script that runs the full lifecycle:
1. Generate two keypairs (identity + recovery)
2. Create and sign `kind:1776` whitelisting the recovery key
3. Create `kind:1040` OTS attestation for the whitelist event (uses `--mock-ots` flag)
4. Create and sign `kind:1777` migration event from recovery key, referencing the OTS proof
5. Verify the migration (all three events)
6. Print all events and verification result

## Technology

- TypeScript, bun runtime
- hzrd149/applesauce (event creation, signing, verification)
- OTS is core to #829. Implement `kind:1040` attestation creation and verification per NIP-03. For the demo, accept a `--mock-ots` flag that generates a fake attestation (so the demo runs without waiting for Bitcoin confirmations), but the real code path must exist and be tested.

## NIP-03 Dependency

`kind:1040` events carry OpenTimestamps proofs. Key facts:
- Content: full `.ots` file with at least one Bitcoin attestation
- Tags: `["e", "<attested-event-id>", "<relay-url>"]`, `["k", "<attested-event-kind>"]`
- The OTS proof's digest must match the referenced event's ID
- Pending attestations are not valid — only confirmed Bitcoin attestations count

## Exit Criteria

- `bun test` passes
- `bun run demo` shows the full lifecycle
- A developer can clone, `bun install`, and run it
- README in `prototype/` explains what it demonstrates
