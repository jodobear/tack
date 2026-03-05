# Phase 3: NIP Specifications

## Entry Criteria

Phase 2 complete. Design research in `docs/research/`. Decision: implement #829 (with 21-day window) and #1056 (as-is) as separate NIPs.

## Task

Produce NIP specs in `specs/`. Implement in this order:

### 1. #829: Pre-rotation and Cryptographic Migration
- Source: `docs/research/raw/pr-829.md` and https://github.com/nostr-protocol/nips/pull/829
- Implement as-is with one change: 21-day observation window instead of 60 days
- `kind:1776` (pre-rotation commitment) + `kind:1777` (migration event)

### 2. #1056: Social Key Migration
- Source: `docs/research/raw/pr-1056.md` and https://github.com/nostr-protocol/nips/pull/1056
- Implement as-is. No modifications.
- `kind:18` (key revocation)

## Spec Requirements

Each NIP draft must include:

- **Event kind definitions** with full tag schemas and example JSON
- **Verification algorithms** — implementable pseudocode
- **Security considerations** — explicit threat model, known limitations
- **Backwards compatibility** — impact on existing relays, clients, keys
- **Example flows** — complete worked examples showing the full lifecycle

Follow existing NIP conventions: https://github.com/nostr-protocol/nips

## Exit Criteria

- Both NIPs written and committed to `specs/`
- Each NIP is self-contained and implementable from the spec alone
- A developer unfamiliar with the project could implement from the specs
