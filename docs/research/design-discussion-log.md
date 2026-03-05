# Phase 2 Design Discussion Log

**Date**: 2026-03-04 – 2026-03-05
**Context**: Design discussions that led to adopting #829 for cryptographic rotation and #1056 for social migration.

---

## 1. Why #829 — Proof Type Simplification

**Question**: Do we need three proof types (recovery key commitment/#829, migrationkey/#2137, hashchain/#158)?

**Analysis**: All three do the same thing at protocol level — commit to a recovery pubkey ahead of time, OTS-stamp it, use it later. Whether the successor is pre-generated or on-demand is an implementation choice, not a protocol distinction. Hash-chain derivation is an implementation optimization, not a protocol distinction.

**Decision**: One proof mechanism: precommit. This IS #829's mechanism.

---

## 2. Why #829 — Verification Against Primary Source

**Date**: 2026-03-05

During design, we initially believed our design differed from #829 in several ways. Verification against the primary source (PR #829) revealed most claimed differences were wrong:

### Errors corrected

1. **Trusted relays misattributed to #829**: Trusted relays are a **#2137 (staab)** requirement. #829 has no trusted relay requirement. Source: #2137 body text vs #829 relay requirements.
2. **"Whitelist" implies multiple keys**: #829 uses a **single backup pubkey** per `kind:1776` event. "Whitelist" means "whitelisting one key as authorized," not a list.
3. **"User banned during window"**: The spec says nothing about banning. "Banned from Nostr" was staab's criticism (2023-10-23), not the spec. pablof7z envisioned WoT verification during the window.
4. **"60-day MUST"**: Spec language is SHOULD, not MUST. pablof7z rejected making the window configurable.
5. **Phase 1 research editorialization**: Our Phase 1 stated "user cannot post during dispute window" — this was editorialized from staab's criticism, not from the spec.

### Actual differences from #829

| | #829 | Our design | Real difference? |
|---|---|---|---|
| Recovery keys | Single backup pubkey | Single recovery pubkey | No |
| Trusted relays | No | No | No |
| Enforcement | SHOULD | SHOULD | No |
| User during window | Not restricted | Not restricted | No |
| Window duration | 60 days (hardcoded) | 2-4 weeks | **Yes** — shorter |
| Social migration | Requires prior `kind:1776` | Separate mechanism (#1056) for no-setup keys | **Yes** — addition |

**Conclusion**: Our design is #829 with a shorter window + a separate social migration mechanism from #1056.

---

## 3. Dispute Window

**Question**: Do we need a waiting period? #829 had 60 days, #1032 had 30 days.

**Evolution**:
1. Initially: no window needed, OTS resolves disputes directly.
2. Revised: OTS proves temporal priority, but clients need propagation time to discover competing claims. Without a wait, the first claim to reach a client wins even if a competing claim with earlier OTS exists.
3. Final: SHOULD-level 2-4 weeks (not 24-72 hours as initially proposed). People go on vacation, get sick. A window shorter than typical unavailability means users could return to find fraudulent migration accepted.

**Key distinction from #829**: Duration only (2-4 weeks vs 60 days). Both use SHOULD. Neither bans the user.

**Open sub-questions for Phase 3**:
- Is 2-4 weeks the right range?
- Should HIGH confidence (precommit + strong follow-graph signals) allow a shorter window?

---

## 4. Attestation Event Kind — Why We Dropped It

**Date**: 2026-03-05

**Question**: Is a formalized attestation event kind needed?

**Four problems**:
1. **Nobody will use it**: Publishing a separate attestation requires extra UI, extra understanding, extra clicks. Most people will just follow the new key.
2. **A follow IS an attestation**: 50 mutual friends following the new key is stronger than 3 attestation events. Redundant signal channel.
3. **Client burden for marginal value**: New event kind = parsing, validation, UI, storage. Clients already check follow lists.
4. **Gaming risk**: Formalizing attestation creates a structured social engineering target.

**Counter-argument**: Semantic distinction — "I follow" vs "I vouch for this migration." Real but practically negligible in migration context.

**Result**: Dropped. 3 event kinds → 2 (matching #829's `kind:1776` + `kind:1777`).

---

## 5. Social Migration as Separate Mechanism

**Date**: 2026-03-05

**Question**: Should social migration be part of #829's `kind:1777` or a separate mechanism?

**Analysis**: An event should have one clear meaning. `kind:1777` signed by recovery key = "cryptographically authorized migration." `kind:1777` signed by new key claiming identity = "trust me, I'm the same person." These are different semantics in the same event kind — ambiguous.

**Decision**: Keep them separate. #829 handles cryptographic rotation (recovery key or old key signs `kind:1777`). #1056 handles social migration (no prior setup, no cryptographic proof). Two NIPs, two mechanisms, each event kind has one meaning.

---

## 6. Delegation and Revocation — Why Out of Scope

**Question**: Should we handle org delegation and key revocation?

### Delegation removed
On-protocol delegation has fatal problems in Nostr:
1. Relay persistence: delegation events must be available for EVERY event from a delegated key (O(events) vs O(follows))
2. DDoS surface: spammable delegation events, relays can't distinguish legitimate from spam
3. Client burden: every pubkey needs delegation check
4. NIP-26 precedent: deprecated for exactly these reasons

NIP-46 bunkers and FROST already solve access control without protocol changes.

### Revocation removed
Pre-rotation is replaceable — new supersedes old. A dedicated revocation event doesn't solve the race condition it attempts to prevent (attacker triggers migration before revocation propagates).

**Result**: Eliminated delegation event, revocation event, org sections, agent sections, and NIP-ZZ.

---

## 7. Protection Lifecycle — "Protect, Don't Migrate"

**Date**: 2026-03-05

**Correction**: The lifecycle initially implied users MUST migrate to get protection. Wrong. A user with an uncompromised key can set up pre-rotation directly (Path A):

1. Generate a recovery keypair
2. Publish `kind:1776` signed by existing key
3. OTS-timestamp it
4. Store recovery key securely

No migration. No new npub. Like enabling 2FA.

**Reframing**: "Set up key recovery" is more approachable than "migrate to a new key." Migration is the failure/recovery mechanism, not the onboarding step. Most users should never need to migrate — they set up pre-rotation and hope they never use it.

---

## 8. Key Generation Tradeoffs

**Question**: Does the protocol care how keys are generated?

**Answer**: No — protocol sees pubkeys and signatures, not derivation methods. But key generation choices have security tradeoffs:

- **Individual random**: Best compartmentalization, worst backup UX
- **BIP-32**: One seed backs up everything, but seed compromise = all keys compromised
- **BIP-85**: One seed, better child independence than BIP-32, but master is still a SPOF
- **Hash-chain (#158)**: Current key compromise reveals all future keys — actively harmful

**Core tension**: Derived keys are great for backup but bad for compartmentalization. Recovery key SHOULD be independent from identity key.

**Practical concern**: Multiple backups is a headache. Perfect compartmentalization that nobody uses is worse than good-enough security people actually adopt. Open tension between individual random (best security) and BIP-85 (best UX).

Full analysis: `docs/design/key-generation-tradeoffs.md`

---

## 9. Relay Persistence

**Question**: How do we guarantee relays honor migration events?

**Answer**: We don't. Requiring trusted/smart relays creates centralization (#2137's approach). Mitigations are soft: wide broadcast, client-side caching, SHOULD NOT delete via NIP-09. Relay persistence is a fundamental Nostr limitation, not specific to key rotation.

---

## 10. Post-Migration Behavior

Three honest limitations:
1. **History injection**: Attacker with old key can publish backdated events. Unfixable — self-reported timestamps.
2. **Old DMs permanently compromised**: Cannot re-encrypt. Inherent to asymmetric encryption.
3. **Thread splitting**: DM conversations split across old/new keys.

Clients bear responsibility for flagging, not the protocol.

---

## 11. Phase 3 Open Questions

| Question | Context |
|---|---|
| Kind number assignment | 1776-1777 from #829 are available. Political benefit of reusing them. |
| Observation window duration | 2-4 weeks — is this the right range? |
| OTS proof location | Where does the OTS proof live in the event? |
| Stale pre-rotation cleanup | What happens to old pre-rotation events on abandoned keys? |
| #1056 evaluation | Does #1056 work as-is for social migration, or does it need modification? |
| Key generation practical recommendation | Individual random (best security) vs BIP-85 (best UX) for recovery keys |

---

## 12. Design Evolution Summary

| Aspect | v1 | v2 (current) | Reason |
|---|---|---|---|
| Event kinds | 5 | 2 (pre-rotation + migration) | Delegation/revocation removed, attestation dropped |
| Proof types | 3 | 1 (precommit = #829) | All three do the same thing at protocol level |
| Dispute window | None | 2-4 weeks SHOULD | OTS needs propagation time |
| Delegation | In scope | Out of scope | NIP-46/FROST handle access control |
| NIPs | 3 | 2 (#829-based + #1056-based) | Separate mechanisms for separate use cases |
| Lifecycle | Migration-first | Protection-first (Path A) | Existing keys protect in place, no migration needed |
| Core protocol | Custom design | #829 adopted | "The object is not to reinvent the wheel" |
