# NIP-41 Demo Guide — Step-by-Step Testing

This guide walks through testing the complete NIP-41 key migration implementation.
There are two testing paths: **automated tests** (instant) and **live demo** (requires Bitcoin confirmation).

---

## Part 1: Automated Tests (5 minutes)

These run entirely offline with mock OTS — no network or Bitcoin needed.

### Step 1: Install dependencies

```bash
cd prototype/
bun install
```

### Step 2: Run the full test suite

```bash
bun test
```

**Expected:** 48 tests pass across 7 files, 0 failures.

### Step 3: Understand what's being tested

| File | Tests | What it covers |
|------|-------|----------------|
| `test/events.test.ts` | 5 | kind:1776/1777/1040 tag structure per spec |
| `test/ots.test.ts` | 2 | OTS stamping + attestation creation |
| `test/ots-real.test.ts` | 2 | Real OTS calendar server (network), prints calendar URLs for verification |
| `test/verify.test.ts` | 9 | Migration verification + competing resolution |
| `test/client/state.test.ts` | 14 | IdentityStore state machine (incl. OTS verification gate) |
| `test/client/interpreter.test.ts` | 6 | EventInterpreter (Nostr event → state) |
| `test/client/scenarios.test.ts` | 7 | End-to-end scenario coverage |

### Step 4: Verify specific NIP-41 scenarios

Run a single test file to see detailed output:

```bash
bun test test/client/scenarios.test.ts
```

This covers:
- **Scenarios 1/5/7** — Happy path: whitelist → migration → dispute period expires → accepted
- **Scenario 4** — Successor is a stranger (no identity link before migration)
- **Scenario 6** — Post-migration identity resolution (new key maps to old identity)
- **Scenario 8** — Competing migrations resolved by earliest OTS timestamp
- **Scenario 3** — Migration rejected without whitelist
- **Scenario 10** — Withholding attack defense (first-seen time, not `created_at`)
- **Scenario 12** — Recovery key compromised (attacker and legitimate both claim)
- **Scenario 13** — OTS never confirms (migration stays in dispute)
- **Scenario 14** — Chain migration A → B → C
- **D8** — Deduplication by (newPubkey, whitelistEventId)

### Step 5: Verify real OTS submission

```bash
bun test test/ots-real.test.ts
```

This submits a random digest to real OTS calendar servers and prints:
- The digest hex
- Which calendar servers accepted the submission (e.g. `alice.btc.calendar.opentimestamps.org`)
- A link to https://opentimestamps.org for manual verification

### Step 6: Run state machine tests

```bash
bun test test/client/state.test.ts
```

Key behaviors to verify:
- Multiple whitelists per identity (Scenario 2)
- Dispute period timing (first-seen, not `created_at`)
- `tick()` requires **both** OTS verification AND dispute period expiry (PR#829 check #4)
- `tick()` does NOT accept when OTS is unverified (even after dispute period)
- `resolveCompeting()` picks winner by whitelist event ID and marks OTS as verified
- Chain resolution with cycle protection

---

## Part 2: Live Demo on Nostr (requires ~2 hours setup)

This publishes real events to Nostr relays with Bitcoin-attested OTS proofs.

### Prerequisites

- Bitcoin OTS confirmation takes 1-2 hours (1 block minimum)
- Two terminal windows
- Network access to relays and OTS calendar servers

### Day Before Demo

#### Step 7: Generate keys and submit to OTS

Prepare multiple demo sets so you have spares (each set has unique keys and OTS proofs):

```bash
cd prototype/
bun run prepare-demo -- 5       # prepare 5 sets
```

**What happens per set:**
1. Generates 3 keypairs: Chuck (identity), Not-Chuck (recovery), Evil-Chuck (attacker)
2. Creates 2 whitelist events (Chuck→Not-Chuck, Chuck→Evil-Chuck)
3. Submits both to OTS calendar servers (2 second gap for distinct timestamps)
4. Saves to `demo-prepared-1.json` through `demo-prepared-5.json` (gitignored)

Existing sets are skipped — safe to run again if you want to add more.

#### Step 8: Wait for Bitcoin confirmation

```bash
bun run upgrade-demo -- --poll
```

**What happens:**
- Processes ALL `demo-prepared-*.json` files
- Polls OTS calendar servers every 60 seconds
- When both proofs in a set are Bitcoin-confirmed, creates kind:1040 events
- Saves progress after each poll (safe to interrupt and resume)

**Expected:** After ~1-2 hours (1 Bitcoin block):
```
=== Upgrading OTS Proofs (5 sets) ===

   demo-prepared-1.json:
     Legitimate: CONFIRMED at 2026-03-05T...
     Attacker: CONFIRMED at 2026-03-05T...
   demo-prepared-1.json: CONFIRMED — kind:1040 events created
   ...

All 5 sets confirmed! Run the demo with:
   bun run demo           # uses set 1
   bun run demo -- 3      # uses set 3
```

### Demo Day

#### Step 9: Start the client daemon (Terminal 1)

```bash
cd prototype/
bun run client
```

**What you'll see:**
```
=== NIP-41 Client Daemon ===
   Dispute period: 42 seconds (demo mode)
   Relays: wss://relay.damus.io, wss://nos.lol, wss://relay.nostr.band
   Watching: ALL events
```

The client subscribes to all kind:0, kind:1, kind:1776, kind:1040, and kind:1777 events.
Leave this running.

#### Step 10: Run the interactive demo (Terminal 2)

```bash
cd prototype/
bun run demo              # uses set 1 (demo-prepared-1.json)
bun run demo -- 3         # uses set 3 (demo-prepared-3.json)
```

Each set can only be used once (keys are published to relays). Use a different set number for each demo run.

**The demo walks through 10 steps interactively (press Enter between each):**

| Step | What happens | What to watch in client |
|------|-------------|------------------------|
| 1 | Load pre-prepared keypairs | — |
| 2 | Connect to relays | — |
| 3 | Chuck publishes profile (kind:0) | `PROFILE Chuck` |
| 4 | Chuck posts GM (kind:1) | `NOTE from Chuck: GM` |
| 5 | Not-Chuck publishes as stranger (Scenario 4) | `PROFILE Not-Chuck` — separate identity |
| 6 | Pre-confirmed whitelist + OTS published | `WHITELIST for npub1...`, `OTS for whitelist...` |
| 7 | Attacker publishes whitelist + OTS + migration | `WHITELIST (attacker)`, `MIGRATION: competing!` |
| 8 | Legitimate owner responds with migration | `MIGRATION: competing!`, `RESOLVING...`, `RESOLVED *** Not-Chuck wins ***` |
| 9 | 42-second dispute period countdown | Client ticks, then `ACCEPTED *** Chuck migrated to Not-Chuck ***` |
| 10 | Post-migration identity continuity | New notes from recovery key show as Chuck |

#### Step 11: Verify on njump

During the demo, njump links are printed for each profile. Open them in a browser to see:
- Chuck's profile and notes
- Not-Chuck as a separate identity (before migration)
- After migration: NIP-41-aware clients would merge these identities

#### Step 12: Check client shutdown state

Press `Ctrl+C` in the client terminal. It prints:

```
=== Final Identity State ===

   Chuck (npub1abc123...)
     Whitelists: 2
     Migration: accepted
     → npub1def456...
```

This confirms the migration was accepted and the identity graph is correct.

---

## What Each Scenario Demonstrates

| # | Scenario | Where tested |
|---|----------|-------------|
| 1 | Happy path whitelist | `scenarios.test.ts`, demo step 6 |
| 2 | Multiple whitelists | `state.test.ts` |
| 3 | No whitelist exists | `scenarios.test.ts` |
| 4 | Successor is stranger | `scenarios.test.ts`, demo step 5 |
| 5 | Happy path migration | `scenarios.test.ts`, demo step 8 |
| 6 | Successor as old identity | `scenarios.test.ts`, demo step 10 |
| 7 | Dispute period, no contest | `scenarios.test.ts`, demo step 9 |
| 8 | Attacker competing migration | `scenarios.test.ts`, demo steps 7-8 |
| 9 | Race during dispute | Demo steps 7-8 (live race) |
| 10 | Withholding attack defense | `scenarios.test.ts` |
| 11 | Rebroadcast defense | `client.ts` (auto-rebroadcasts kind:1777) |
| 12 | Recovery key compromised | `scenarios.test.ts` |
| 13 | OTS never confirms | `scenarios.test.ts` |
| 14 | Chain migration | `scenarios.test.ts` |

---

## Troubleshooting

**`demo-prepared-N.json not found`** — Run `bun run prepare-demo -- N` first.

**`OTS proofs are not yet confirmed`** — Run `bun run upgrade-demo -- --poll` and wait for Bitcoin confirmation.

**Client not seeing events** — Relays may be slow. The demo has built-in delays. If events don't appear, check relay connectivity.

**Tests show different count** — Make sure you're running from the `prototype/` directory, not the project root.

**Need more demo sets** — Run `bun run prepare-demo -- 10` to add sets 6-10 (existing sets are skipped).
