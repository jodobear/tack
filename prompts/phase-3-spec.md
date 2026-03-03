# Phase 3: Protocol Specification

## Entry Criteria

Phase 2 complete. `docs/design/key-rotation-architecture.md` exists with concrete event kinds, tag schemas, and verification algorithms defined. The design document specifies which NIPs to draft and what each covers.

Read the Phase 2 output before starting. The spec implements the design — do not redesign during this phase.

## Task

Produce NIP draft(s) in the `specs/` directory. One file per NIP. Modular and composable — multiple small NIPs are preferred over one monolith.

## Spec Requirements

Each NIP draft must include:

- **Event kind definitions** with full tag schemas and example JSON
- **Verification algorithms** — step-by-step, implementable pseudocode. A developer reading this section alone should be able to implement verification.
- **Flow diagrams** — setup flow, rotation flow, recovery flow, verification flow
- **Security considerations** — explicit threat model, known limitations, what this NIP does NOT protect against
- **Backwards compatibility** — impact on existing relays, clients, and keys. What breaks, what doesn't.
- **Example flows** — complete worked examples with real (test) keys showing the full lifecycle

Follow existing NIP conventions: https://github.com/nostr-protocol/nips

## Exit Criteria

- All NIPs from the Phase 2 scope written and committed to `specs/`
- Each NIP is self-contained and implementable from the spec alone
- Security considerations are honest about limitations
- A developer unfamiliar with the project could implement from the specs
- Clear prototype scope defined for Phase 4
