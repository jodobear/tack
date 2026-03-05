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
bun test        # run test suite (uses mock OTS, no network)
bun run demo    # interactive demo on the live Nostr network
```

## Demo

The demo runs an interactive NIP-41 key migration on the real Nostr network:

1. Generates an identity ("Chuck") and a recovery keypair
2. Publishes a profile and a "GM" note — verifiable on njump.me
3. Publishes a `kind:1776` whitelist event and timestamps it via real OTS calendar servers
4. Publishes a `kind:1777` migration event from the recovery key
5. Runs verification (OTS proof will be pending until Bitcoin block confirmation)

Keys are saved to `demo-keys.json` (gitignored).

Relays: `relay.damus.io`, `nos.lol`, `relay.nostr.band`

## Project Structure

- `src/events.ts` — Event creation (kind:1776, kind:1777)
- `src/ots.ts` — OTS provider interface, mock provider, and `createOTSAttestation`
- `src/ots-real.ts` — Real OTS provider using calendar servers and Bitcoin attestation
- `src/verify.ts` — Migration verification and competing migration resolution
- `test/` — Test suite covering happy path, rejection cases, and competing migrations
- `demo.ts` — Interactive demo on the live Nostr network

## Spec Reference

- NIP-41 spec: `../specs/nip-41-key-migration.md`
- NIP-03 (OTS attestations): https://github.com/nostr-protocol/nips/blob/master/03.md
