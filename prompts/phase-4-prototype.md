# Phase 4: Working Prototype

## Entry Criteria

Phase 3 complete. NIP specs exist in `specs/` with implementable verification algorithms and example flows.

Read the specs before starting. The prototype implements the specs — do not redesign during this phase.

## Task

Build a proof-of-concept in `prototype/` that demonstrates the key rotation protocol works end-to-end.

## Minimum Scope

- A library implementing the core key rotation protocol primitives from the specs
- At least one complete rotation flow: setup → compromise/trigger → rotation → verification
- Tests that exercise the threat model (simulate attacks, verify the protocol rejects them)
- A simple CLI or script that demonstrates the flow with real Nostr events

## Technology

TypeScript is the pragmatic default (nostr-tools ecosystem, bifrost if FROSTR is relevant). Rust is acceptable if justified. The choice should have been made in Phase 2.

## Exit Criteria

- Prototype runs and demonstrates a complete key rotation lifecycle
- Tests pass, including adversarial scenarios from the threat model
- A developer can clone the repo and run the demo
- README in `prototype/` explains how to run it and what it demonstrates
