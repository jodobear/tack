# Phase 2 Design Discussion Log

**Date**: 2026-03-04
**Context**: Discussions during architecture document review that shaped v1 → v2 simplification.

---

## 1. Kind Number Availability

**Question**: Why kinds 21-24? Are they available?

**Finding**: All placeholder numbers were taken:
- kind:18 — NIP-18 (Reposts). #1056's choice of kind:18 conflicts.
- kind:21, 22 — NIP-71 (Video events)
- kind:24 — NIP-A4 (Public Message)

**Available ranges from existing NIP-41 proposals**:
- 360-362 (from #2137, unclaimed)
- 1776-1777 (from #829, unclaimed)

**Decision**: Defer kind number assignment to Phase 3. Use descriptive names in architecture doc.

**Political consideration**: Reusing kind numbers from existing proposals (e.g., 1776 for pre-rotation) signals "building on your work" rather than "replacing it." This matters for the NIP review process.

---

## 2. Proof Type Simplification

**Question**: Do we need three proof types (whitelist, migrationkey, hashchain)?

**Analysis**:
- **Whitelist (#829)** and **migration key (#2137)** do the same thing at the protocol level: commit to a recovery pubkey ahead of time, OTS-stamp it, use it later. Whether the successor is pre-generated or on-demand is an implementation choice, not a protocol distinction.
- **Hashchain (#158)** adds a mathematical relationship between old and new keys. But from the protocol's perspective, the verification is still: "does the recovery key in the precommit match the signer of the migration event?"
- Hash-chain derivation is an implementation optimization (you can derive recovery keys from a seed instead of generating independent ones). It provides an additional layer of mathematical assurance but the protocol verification path is the same.

**Decision**: Collapse to one proof mechanism: **precommit**. "Publish a pre-rotation event committing to a recovery pubkey, OTS-stamp it, when you need to rotate, the recovery key signs the migration event."

---

## 3. Dispute Window

**Question**: Do we need a waiting period? #829 had 60 days, #1032 had 30 days.

**Analysis**:
- Waiting periods were the most contentious element in NIP-41 discourse
- staab (2023-10-23): "the user is effectively temporarily banned from nostr"
- For precommit-backed migration: OTS timestamp proves temporal priority. The "dispute" is resolved by comparing OTS timestamps, not by waiting.
- For social-only migration: the "waiting period" is organic — it takes time for friends to verify. No artificial gate needed.
- The OTS confirmation time (hours for Bitcoin blocks) is the natural minimum, not 60 days.

**Decision**: No protocol-mandated waiting period. The dispute window is emergent from OTS verification and social propagation. Clients MAY implement a configurable delay.

### OPEN QUESTION: Is the emergent dispute window sufficient?

**Scenario that needs more analysis**: Two competing precommits exist (user published one, attacker with compromised key published another). The one with earlier OTS wins. But what if:
- The attacker's precommit has an earlier OTS because the attacker had the key BEFORE the user set up their precommit?
- A client sees the attacker's precommit first (propagation timing) and acts on it before the user's earlier precommit propagates?

In #829's model, the 60-day window exists precisely to allow both claims to surface. Without a mandated window, fast-acting clients might commit to the wrong migration.

**Possible mitigations**:
- Clients could wait for a short window (e.g., 24-72 hours) before auto-updating for precommit-backed migrations, to allow competing claims to propagate
- This could be a SHOULD-level recommendation in the NIP, not a MUST
- For HIGH confidence (precommit + strong social attestation), shorter or no wait

**Status**: This remains an open design question. Needs adversarial analysis in Phase 3.

---

## 4. Key Generation for New Keys

**Question**: What key generation scheme should new keys use for cryptographic assurances?

**Options evaluated**:
- **Option A: Normal keypair + precommit** — Generate standard secp256k1 pair, generate recovery pair, publish precommit, OTS-stamp. No new key generation scheme. Simplest.
- **Option B: Seed-derived keys (arthurfranca's #158 simplification)** — Derive identity and recovery keys from a seed. Hash-chain commitment embedded in key. Requires custom key generation no client uses today.
- **Option C: FROST threshold key** — DKG among n participants. Most resilient, most complex.

**Decision**: Option A. Zero changes to how Nostr clients generate keys today. The protection comes from the protocol step (publish precommit), not the key generation scheme. Options B and C are valid implementation choices transparent to the protocol.

---

## 5. Migration Lifecycle

**Question**: How do we get existing users onto protected keys? Should the protocol urge migration?

**Analysis**:
- The protocol defines HOW migration works. It doesn't "urge."
- Client UX is where nudging happens: "You have no recovery key set up" warnings, default pre-rotation setup during onboarding.
- The social migration layer IS the bridge: it enables existing users to move to keys with cryptographic assurances.
- vitorpamplona (PR #1056, 2024-02-17): "The goal is to offer a way to migrate current keys to new key schemes."

**Decision**: The lifecycle is:
1. Existing key (no protection) → social migration → new key with precommit
2. New key with precommit → precommit-backed migration → next key with precommit
3. Repeat

The first link is social. Every subsequent link is crypto-protected. The protocol makes the bridge painless; clients nudge users across it.

---

## 6. Org Delegation and Revocation

**Question**: Does our architecture address orgs? Should it?

**Critical analysis** (user-prompted adversarial review):

### Problems with on-protocol delegation in Nostr

1. **Relay persistence**: A delegation event must be available for EVERY event from a delegated key, forever. Migration events are checked once (when you see the migration). Delegation events are checked for every event (O(events) vs O(follows)). Fatal asymmetry.

2. **DDoS surface**: If relays MUST persist delegation events, attackers can spam millions of them. Relays can't distinguish legitimate delegations from spam without understanding the model — violates "relays stay dumb."

3. **Client burden**: Every pubkey encountered needs a delegation check. This is a massive performance hit compared to migration (check only followed keys).

4. **NIP-26 precedent**: Delegated event signing was deprecated because universal client adoption was unrealistic. fiatjaf argued against it. Same problem applies here.

5. **Sub-key attribution**: If an org member signs with a sub-key, the event's `pubkey` is the sub-key, not the org. Clients need to "attribute" the event to the org — which requires checking delegation status for every event. See point 1.

### What already solves org access control

- **NIP-46 (bunker)**: Org runs a bunker, members connect via NIP-46, bunker signs with org's key. Revocation = remove connection from bunker's allow list. No protocol changes needed. Works today.
- **FROST**: t-of-n threshold signing. Members hold shares. Departure = share refresh. The signing protocol handles access control internally. No delegation events needed.
- **Shared nsec**: Current status quo. No revocation possible without changing key for everyone. Bad but common.

### Decision

**Remove delegation and revocation from the key rotation protocol.** They are access control problems, not key rotation problems. NIP-46 and FROST solve access control. Our protocol solves what happens when the KEY needs to change.

This eliminated:
- The delegation event kind
- The revocation event kind
- Org-specific sections from the architecture
- Agent-specific sections from the architecture
- Two of the three proposed NIPs (NIP-ZZ for delegation/revocation)

---

## 7. Revocation Event Elimination

**Question**: With delegation removed, is a revocation event still needed?

**Analysis**: The remaining use case for revocation was canceling a pre-rotation commitment (recovery key compromised before it was needed). But:
- Pre-rotation is a replaceable event. Publishing a new one supersedes the old.
- A dedicated revocation event does NOT solve the race condition: an attacker can trigger migration before the revocation propagates, just as they can trigger migration before a new pre-rotation propagates.
- The race is inherent to any distributed system without a central coordinator.
- Adding a revocation kind adds complexity without adding security.

**Decision**: Remove revocation event. Pre-rotation replaceability handles the recovery key rotation case.

---

## 8. Summary: v1 → v2 Changes

| Aspect | v1 | v2 | Reason |
|---|---|---|---|
| Event kinds | 5 (migration, attestation, pre-rotation, delegation, revocation) | 3 (migration, attestation, pre-rotation) | Delegation is access control (NIP-46/FROST). Revocation is redundant (replaceable pre-rotation). |
| Proof types | 3 (ots, hashchain, migrationkey) | 1 (precommit) | All three do the same thing at protocol level. Implementation differences are transparent. |
| Kind numbers | 21-24 (placeholders) | TBD | All placeholders were taken. Deferred to Phase 3. |
| Key generation | Unspecified | Normal keypair + recovery keypair | No special scheme needed. KISS. |
| Dispute window | None (implicit) | None (explicit decision, with open question) | Emergent from OTS. No identity limbo. |
| Org/agent scope | In scope (delegation + revocation) | Out of scope | Fatal problems with on-protocol delegation in Nostr. NIP-46 solves it. |
| NIPs planned | 3 (core, proofs, delegation) | 2 (core, pre-rotation) | Delegation NIP eliminated. |
| Migration lifecycle | Not specified | Social bridge → crypto chain | Critical gap identified: how do existing users get to protected keys? |
