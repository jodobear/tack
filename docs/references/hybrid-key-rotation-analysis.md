# Hybrid Key Rotation: Mixing PR #1056 and PR #1032

## Source Material

- [PR #1056](https://github.com/nostr-protocol/nips/pull/1056) — vitorpamplona, "Key Revocation" (NIP-22)
- [PR #1032](https://github.com/nostr-protocol/nips/pull/1032) — gzuuus, "Identity Management" (NIP-41)
- [Key comment thread](https://github.com/nostr-protocol/nips/pull/1032#issuecomment-1950224036) where both authors converge

---

## What Each Proposal Does

**PR #1056 — Social Key Revocation**

One event (`kind:18`) signals "I'm moving to a new key." Zero cryptographic proof — deliberately so. Trust comes entirely from Web of Trust propagation: friends verify out-of-band, update their contact lists, repost the revocation. The `kind:18` itself is treated as untrusted by design — it could be the owner or an attacker.

**PR #1032 — Identity Management via Master/Sub-key Hierarchy**

Two tiers: cold master key + hot sub-keys. `kind:1775` (secure checkpoint with hashed secret), `kind:1776` (sub-key rotation), `kind:1777` (revocation certificate with proofs). OTS timestamps, social proof via designated witnesses, 30/60 day waiting windows. BIP-32 HD derivation for sub-keys.

---

## The Pivot: Both Authors Already Agree

Three comments on #1032 show both authors converging on a hybrid:

**gzuuus** ([1950224036](https://github.com/nostr-protocol/nips/pull/1032#issuecomment-1950224036)):
> "I like [#1056], the flow is similar... but eliminating the proofs. Do you think these proofs could be added to your proposal? It would be ideal to **segregate the complexity into different NIPs** to achieve modularity and composability."

**vitorpamplona** ([1950225512](https://github.com/nostr-protocol/nips/pull/1032#issuecomment-1950225512)):
> "I think so. The goal is to offer a way to **move current keys to new key schemes** so that we can introduce key derivation to most users today. Most identity management proposals are held back by their need to make it work with current keys. **#1056 starts something everyone can implement** that can get us out of this hole."

**gzuuus** ([1950252100](https://github.com/nostr-protocol/nips/pull/1032#issuecomment-1950252100)):
> "First it would be convenient to **successfully migrate to a new and fresh key** (for this makes sense #1056), then create the checkpoint event and this would be the way that would give more security when **creating a secured identity**."

---

## The Hybrid: A Two-Phase Identity System

### Phase 1: Social Key Migration (from #1056)

Use `kind:18` as the bootstrap migration path for all existing Nostr keys. No prerequisites, no setup-ahead-of-time, no proofs. Pure WoT propagation. This solves the chicken-and-egg problem — you can't require proof infrastructure for keys that were created before the infrastructure existed.

### Phase 2: Secured Identity Enrollment (from #1032, simplified)

Once migrated to a fresh key, the user sets up a master/sub-key hierarchy:
- Publish `kind:1775` secure checkpoint (hashed secret, OTS-stamped)
- Master key declares active sub-key via `kind:1776`
- Sub-key does daily operations; master stays cold
- If sub-key is compromised → master rotates instantly (no waiting period, no WoT needed)
- If master is compromised → revocation certificate (`kind:1777`) with checkpoint preimage proof + optional social witnesses

### The Bridge

`kind:18` gets you from "legacy naked key" to "fresh key." Once on the fresh key, you enroll into the secured identity system. Future sub-key rotations are instant and proof-based. You only fall back to social recovery for the catastrophic master-key-compromised case.

```
Legacy key ──kind:18──▶ Fresh key ──enroll──▶ Secured identity (master + sub-keys)
   (Phase 1: social)                            (Phase 2: cryptographic + social)
```

---

## Complexity Assessment

**Phase 1** is genuinely trivial:
- One new event kind (`kind:18`), one `p` tag
- Client work: add `kind:18` to subscription filters, show a warning, check follow lists for corroboration
- Relay work: refuse `kind:5` deletion requests for `kind:18`
- A competent client developer could ship this in a weekend
- Hard part isn't code — it's UX decisions (how aggressively to warn, when to prompt)

**Phase 2** is a different animal:
- Three new event kinds (`1775`, `1776`, `1777`)
- OTS dependency (NIP-03, `kind:1040` attestations)
- BIP-32 key derivation or any master/sub-key relationship
- Checkpoint secret management (hashing, preimage reveal)
- Optional witness voting with threshold logic
- Client needs to: track master-to-sub-key mappings, validate cross-signed rotation events, verify OTS proofs, manage time windows for disputed master rotations
- New UX surface: "set up your secured identity," "store your master key cold," "designate witnesses"
- Months of dedicated work, requiring coordination across clients, signers, and relays

**The bridge** adds its own complexity — clients need to recognize when a user has graduated from simple identity to secured identity and change their verification logic. Two code paths for the same conceptual operation.

Phase 1 is a **2-3 on a 10-point difficulty scale**. Phase 2 is a **7-8**. The hybrid as a whole lands around **6** because Phase 1 ships independently and buys time.

---

## Pros

| Advantage | Source |
|---|---|
| Works for existing keys today — no setup required | #1056 |
| Simple for clients to implement initially | #1056 |
| Graduated security — start simple, upgrade to secured identity | Both |
| No waiting period for sub-key rotation — master key is proof enough | #1032 |
| Cold storage for master key — daily signing never touches root of identity | #1032 |
| Modular NIP design — each phase is a separate NIP, composable not monolithic | Both authors' explicit wish |
| Escape velocity from the current hole — solves the legacy key problem first | #1056 |
| Both authors already agree it works | The three flagged comments |

## Cons

| Disadvantage | Source | Severity |
|---|---|---|
| Phase 1 has zero cryptographic guarantees — attacker with old key can publish competing `kind:18`. Entirely dependent on social reach and out-of-band verification | #1056's design | High for isolated users, low for well-connected |
| Phase 1 is irreversible and aggressive — `kind:18` must deprecate old key entirely. mikedilger: "I want to post under both keys for a while." One bad click = identity death | Comments from melvincarvalho, mikedilger | Medium |
| Proofs can become attack vectors — any proof the honest user can produce, the attacker can produce first. OTS timestamps, checkpoint secrets — all forgeable before the user knows they're compromised. "Attackers are just waiting for #1032 to become a reality" | vitorpamplona | High — the fundamental tension |
| BIP-32 hardened derivation conflict — hardened paths prevent public proof that a sub-key belongs to a master. The `kind:0` `p`-tag pointing to master is social, not cryptographic | #1032 architecture | Medium — solvable with explicit delegation events |
| Complexity cliff between phases — Phase 1 trivial, Phase 2 introduces 3 event kinds, OTS dependencies, witness voting, time windows. staab: "it's unlikely that the majority of clients will implement this" | #1032 comments | High for ecosystem adoption |
| Agent keys don't benefit from Phase 1 — agents don't have friends for WoT. Hybrid doesn't solve agent key rotation unless agents enroll directly into Phase 2 | Gap in both | Medium |
| No key recovery — "Lost keys get lost forever. This is not a key recovery protocol." If you lose the key and haven't set up Phase 2, you're done | vitorpamplona | Accepted limitation |
| Relay cooperation required — both phases need relays that won't delete revocation events. Phase 2 needs OTS-supporting relays. Soft centralization pressure | Both | Low-Medium |

---

## The Critical Tension: Do Proofs Help or Hurt?

The deepest disagreement between the authors, and the question any hybrid must answer.

**vitorpamplona's position**: Proofs are false comfort. If you need WoT to validate proofs anyway (because the attacker can forge them), then proofs add complexity without adding security. They can even reduce security by making users think they don't need to verify out-of-band.

> "If you rely on Web of Trust, then you don't need proofs. If you don't trust `kind:18`s, you are also not trusting the key and all past and future events."

His attack scenario: an attacker with the key fabricates DMs to the victim's closest friends, creates a convincing backstory over 60 days using timestamped events selectively broadcast only to targets, and uses the proof infrastructure itself to *decrease* the perceived need for out-of-band verification. The proofs become the weapon.

**gzuuus's position**: Without proofs, distinguishing valid rotation from attack becomes "difficult to distinguish, and therefore less reliable and expensive." Proofs give clients something concrete to check before bothering humans.

> "I think for the protocol to be more robust clients and users need to have proofs that are easily verifiable and difficult to crack, then they can make the best decision with the minimum of headache."

**Resolution for the hybrid**: Proofs are data points, not trust anchors. Clients display them as evidence alongside WoT signals but never auto-act on proofs alone. This respects vitorpamplona's insight (proofs can be forged) while retaining gzuuus's point (proofs make verification cheaper when combined with social signals).

---

## Open Design Questions

1. **Should `kind:18` allow a grace period?** vitorpamplona says no — deprecation must be immediate to prevent attacker exploitation. mikedilger and melvincarvalho want a transition period. The aggressive stance is safer but worse UX.

2. **Can Phase 2 live in specialized clients only?** staab suggested a "special purpose crawler" rather than requiring every client to implement the full stack. General clients could consume results (updated follow lists, trust signals) without implementing verification logic. This could be the architectural key to adoption.

3. **How do agents enroll?** Agent keys can't do Phase 1 (no social graph for WoT). They'd need to start directly in Phase 2, or a third mechanism entirely. This is an unaddressed gap.

4. **What replaces OTS if Bitcoin anchoring is too heavy?** Both proposals lean on NIP-03 OpenTimestamps. If that dependency is too much friction, what's the alternative? Relay-attested timestamps? Nothing?

5. **Who builds it?** The comment from vitorpamplona that hangs over everything: proposals stall with approvals and no merge because nobody builds the thing. Phase 1 has a likely builder (vitorpamplona, who develops Amethyst). Phase 2 has a likely builder (gzuuus, who was working on a "Sparrow Wallet for nostr identities"). Whether either ships depends on whether the NIPs merge.
