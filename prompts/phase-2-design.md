# Phase 2: Architectural Design

## Entry Criteria

Phase 1 complete. `docs/research/nip41-comparative-analysis.md` and `docs/research/frostr-evaluation.md` exist with a clear recommendation for design direction.

Read the Phase 1 outputs before starting. Your design must build on that analysis, not repeat it.

## Task

Produce `docs/design/key-rotation-architecture.md` — the architectural design for Nostr key rotation.

## What the Design Must Cover

### Problem Decomposition

Define the sub-problems explicitly. At minimum:
- Compromise recovery (key is stolen)
- Proactive rotation (rotate before compromise, limit exposure window)
- Device loss (key is gone, not stolen)
- Organizational key management (multiple humans, one identity)
- Agent/bot key rotation (no social graph, no human in the loop)

For each sub-problem, specify which approach (or combination) addresses it.

### Shared Protocol Language

This is the core design challenge. Define:
- What common abstractions do all rotation approaches share?
- What event structures and tag conventions are universal vs. approach-specific?
- How does a client implement ONE verification flow that works regardless of which rotation strategy a user chose?
- What is the minimum a relay needs to know (ideally nothing)?

### Interoperability

How do different approaches coexist? If user A uses hash-chain rotation and user B uses social recovery, how does a client that follows both of them handle key changes coherently?

### Threat Models

For each proposed mechanism, state explicitly:
- Attacker capabilities assumed
- What is protected, what is not
- The attack that breaks it

### Open Design Questions

Address these from the NIP-41 discourse:
- Should migration be immediate or allow a grace period?
- Can complexity be isolated in specialized "vault" clients?
- How do agents enroll without social graphs?
- What replaces OTS if Bitcoin anchoring is too heavy?
- How do proofs and social verification compose?
- How does key rotation interact with NIP-46, NIP-07, and FROSTR?

## Critical Questions for This Phase

4. **What is the minimum viable shared protocol** that lets different rotation strategies coexist?
5. **How does key rotation compose with signing infrastructure** (NIP-46, NIP-07, FROSTR)?
6. **What does key rotation look like for an AI agent** that signs thousands of events per day with no social graph?

## Exit Criteria

- Design document written and committed
- All sub-problems addressed with specific proposed solutions
- Shared protocol language defined concretely (event kinds, tag schemas, verification algorithms — not hand-waving)
- Threat models explicit for each mechanism
- Clear specification scope defined for Phase 3 (which NIPs to draft, what each covers)
