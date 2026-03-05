# PR #1056 Evaluation: Social Key Migration

**Project**: Krousl — Key Rotation for Nostr
**Phase**: 2 (Architectural Design)
**Date**: 2026-03-05
**Source**: https://github.com/nostr-protocol/nips/pull/1056 (vitorpamplona, 2024-02-16)
**Related**: `docs/design/key-rotation-architecture.md` Section 12 (Phase 3 scope)

---

## 1. What #1056 Proposes

A `kind:18` event ("Key Revocation") that declares: "The owner of this key is migrating to a new key."

```json
{
  "kind": 18,
  "pubkey": "<old_key>",
  "tags": [
    ["p", "<new_pubkey>", "<relay_url>"]
  ],
  "content": ""
}
```

**Core mechanism**: The event itself cannot be trusted (attacker with the key can publish one too). Verification is purely social — trusted acquaintances verify out-of-band and update their contact lists. The network slowly converges via WoT propagation.

**Key design choices**:
- No proofs, no forced key derivation, no automated migration
- `kind:18` implies the old key is "unreliable, unsafe, and potentially compromised"
- Multiple `kind:18`s may exist (legitimate + attacker). Correct one determined by manual verification.
- Friends use generic reposts (`kind:16`) to propagate the revocation
- Relays MUST reject deletion of `kind:18` events

---

## 2. What's Good

### 2.1 Correct trust model

vitorpamplona's central argument (2024-02-17): "If you trust `kind:18`s, you don't need WebOfTrust confirmations. If you don't trust `kind:18`s, you are also not trusting the key and all past and future events." This is exactly right — for compromised keys, proofs are meaningless because the attacker can forge them too. Only out-of-band verification works.

### 2.2 "Track contact lists, not attestation events"

When basantagoswami suggested adding ACK/NACK events, vitorpamplona rejected it: "Acks and Nacks are not needed. Just track the contact list instead." This matches our independent analysis of why attestation events are unnecessary (discussion log Topic 4). The follow graph IS the verification signal.

### 2.3 Honest about limitations

vitorpamplona explicitly states this is NOT a key recovery protocol. Lost keys stay lost. He doesn't oversell the mechanism's capabilities. He describes sophisticated attack scenarios (backdated DMs, selective broadcast, social engineering) and explains why proofs don't help.

### 2.4 Simple

One event kind. Clear semantics. Clients display information and let users decide. No time windows, no automated migration, no relay-side validation. Easy to implement — gzuuus and arthurfranca both noted the simplicity favorably.

### 2.5 Formalizes existing practice

People already migrate keys via kind:1 posts and friend retweets. #1056 gives this process a dedicated event kind so clients can handle it systematically rather than ad-hoc.

---

## 3. Issues

### 3.1 Kind number conflict

`kind:18` is taken by NIP-18 (Reposts). Noted by our research and by arthurfranca in the discussion. Needs a new number.

### 3.2 Lost keys not covered

vitorpamplona (2024-02-16, replying to staab): "Lost keys get lost forever. This is not a key recovery protocol. It's just for migrations."

The event MUST be signed by the old key. If the user can't sign (device lost/stolen, no backup, attacker changed credentials), there's no mechanism. The user can't publish the event.

**Our use case requires more**: Path B covers both "key compromised, user still has it" (works with #1056) AND "key lost, user doesn't have it" (doesn't work with #1056). For the second case, the new key needs some way to claim the old identity. This is inherently LOW confidence — anyone can claim to be anyone — but a dedicated event kind helps clients discover and display the claim systematically.

### 3.3 Relay MUST reject deletion

The spec says: "Relays and Clients MUST reject Event Deletion requests for `kind:18` events." This is a MUST requirement on relays — contradicts "relays stay dumb." Should be SHOULD NOT, consistent with our #829-based architecture.

### 3.4 Interpretation may be too strong

"No event, past and future, from this key can be trusted anymore." mikedilger (2024-02-24) raised this concern: "I would like to put out a new key with a kind-18, but I don't want people thinking my old key is not me anymore. I will have to post under both keys for some time."

vitorpamplona's response: coupling migration with deprecation is necessary because you can't distinguish legitimate from attacker-published `kind:18`. This is logically sound but creates UX friction for voluntary migration (not compromise).

**Tension**: For compromise recovery, the strong interpretation is correct — the old key IS unreliable. For voluntary migration (user just wants a new key), it's too harsh. These are different scenarios sharing one event kind. The question is whether this matters in practice — in both cases, the user is leaving the old key behind.

### 3.5 No interaction defined with pre-rotation (#829)

#1056 was written independently of #829. There's no discussion of what happens when a user has both a pre-rotation commitment (`kind:1776`) and publishes a social migration event. The two proposals don't conflict but also don't reference each other.

**This is fine for us**: We're using them as separate mechanisms. A client that supports both checks for `kind:1777` (cryptographic migration) first. If none exists, checks for social migration. Clean separation.

---

## 4. What We'd Need to Modify

If we adopt #1056 as the social migration mechanism alongside #829:

| Change | Reason |
|---|---|
| New kind number | `kind:18` is taken (NIP-18 Reposts) |
| Relay MUST → SHOULD NOT | Consistent with "relays stay dumb" |
| Add claim-only mode | Cover lost key scenario (new key claims old identity, LOW confidence) |
| Clarify interaction with #829 | When pre-rotation exists, #829 path takes priority |

### 4.1 Claim-only mode

For lost keys, we need the new key to be able to publish a claim event:

```json
{
  "kind": "<social_migration_kind>",
  "pubkey": "<new_key>",
  "tags": [
    ["p", "<old_pubkey>"],
    ["alt", "Social key migration claim"]
  ],
  "content": ""
}
```

**Signer = new key** (the old key is lost). **Semantics**: "I claim to be the person behind `old_pubkey`. Verify with me out-of-band."

This is the weakest form of migration — anyone can publish this for any pubkey. Confidence is LOW until WoT verifies. But it gives clients a discoverable event to present to the user's contacts.

**Open question**: Should this be the same event kind as the old-key-signed migration (with signer determining semantics), or a separate kind? Our earlier discussion concluded each event kind should have one meaning. But both cases mean "social migration" — the difference is confidence level based on signer, not semantics. This is analogous to how `kind:1777` can be signed by the old key (MEDIUM) or recovery key (HIGH). The same event kind, different confidence based on signer.

**Counter-argument**: With `kind:1777`, both signers have authority over the old identity (old key itself, or pre-committed recovery key). In the claim-only case, the new key has ZERO authority — it's a stranger claiming an identity. This is a genuinely different semantic from "old key declares migration." Separate kind may be cleaner.

This remains an open question for Phase 3.

---

## 5. Comparison with Our Requirements

| Requirement | #1056 as-is | With modifications |
|---|---|---|
| Social migration for compromised keys (user has key) | Yes | Yes |
| Social migration for lost keys (user doesn't have key) | **No** | Yes (claim-only mode) |
| No attestation event kind | Yes ("track contact lists") | Yes |
| Simple client implementation | Yes (one kind, display info) | Yes |
| Relay-transparent | Mostly (MUST delete-reject is problematic) | Yes (SHOULD NOT) |
| Compatible with #829 | Yes (no conflicts) | Yes (explicit priority) |
| WoT verification | Yes (follow-graph based) | Yes |
| Propagation mechanism | Yes (kind:16 reposts) | Yes |

---

## 6. Conclusion

#1056 is a solid foundation for social key migration. vitorpamplona's trust model is correct: for compromised keys, proofs are meaningless because the attacker can forge them. WoT is the only honest mechanism.

The spec needs three modifications for our use case:
1. New kind number
2. Relay MUST → SHOULD NOT
3. Lost key support (claim-only mode — open design question)

The interaction with #829 is clean: #829 handles cryptographic migration (pre-rotation exists), #1056 handles social migration (no prior setup). Different mechanisms, different event kinds, different confidence levels. Clients check for #829 first, fall back to #1056.

**Phase 3 recommendation**: Build a NIP based on #1056 with the three modifications above. Credit vitorpamplona. Ship alongside the #829-based NIP as a complementary mechanism.
