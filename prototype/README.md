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
- **RealOTSProvider** (`--real-ots`) — submits to real OTS calendar servers. The proof is initially *pending*; it needs a Bitcoin block confirmation (~1-2 hours) before it can be verified.

## Spec Reference

- NIP-41 spec: `../specs/nip-41-key-migration.md`
- NIP-03 (OTS attestations): https://github.com/nostr-protocol/nips/blob/master/03.md
