# NIP-41 Key Migration Prototype

Implementation of [NIP-41](../specs/nip-41-key-migration.md) — pre-rotation key migration for Nostr with OpenTimestamps.

## Quick Start

```bash
bun install
bun test          # 43 tests covering all 14 scenarios
```

## Components

### Library (`src/`)

- `events.ts` — `createWhitelistEvent` (kind:1776), `createMigrationEvent` (kind:1777)
- `ots.ts` — `createOTSAttestation` (kind:1040), `MockOTSProvider`, `OTSProvider` interface
- `ots-real.ts` — `RealOTSProvider` using OpenTimestamps calendar servers
- `verify.ts` — `verifyMigration`, `resolveCompetingMigrations`
- `client/state.ts` — `IdentityStore` state machine (profiles, whitelists, migrations, dispute periods)
- `client/interpreter.ts` — `EventInterpreter` (parses Nostr events → IdentityStore calls)

### CLI Client (`client.ts`)

Live daemon that subscribes to relays and processes NIP-41 events:

```bash
bun run client                    # watch all events
bun run client <hex-pubkey> ...   # watch specific identities
```

Features: competing migration detection, OTS resolution, 42s dispute period, kind:1777 rebroadcast (Scenario 11), graceful shutdown with state dump.

### Demo (`demo.ts`)

10-step interactive demo with pre-confirmed Bitcoin-attested OTS proofs:

```bash
# Days before demo:
bun run prepare-demo              # generate keys, submit to OTS
bun run upgrade-demo -- --poll    # wait for Bitcoin confirmation

# Demo day:
bun run client                    # terminal 1: start client
bun run demo                      # terminal 2: run demo
```

Demo flow: Chuck → Not-Chuck migration, attacker with compromised key, competing migration resolved by earliest OTS timestamp, 42s dispute period, post-migration identity continuity.

## Scenario Coverage

| # | Scenario | Test |
|---|---|---|
| 1 | Happy path whitelist | scenarios.test.ts |
| 2 | Multiple whitelists | state.test.ts |
| 3 | No whitelist exists | scenarios.test.ts |
| 4 | Successor is stranger | scenarios.test.ts |
| 5 | Happy path migration | scenarios.test.ts |
| 6 | Successor as old identity | scenarios.test.ts |
| 7 | Dispute period, no contest | scenarios.test.ts |
| 8 | Attacker competing migration | scenarios.test.ts |
| 9 | Race during dispute | demo step 8 |
| 10 | Withholding attack defense | scenarios.test.ts |
| 11 | Rebroadcast defense | client.ts |
| 12 | Recovery key compromised | scenarios.test.ts |
| 13 | OTS never confirms | scenarios.test.ts |
| 14 | Chain migration | scenarios.test.ts |
