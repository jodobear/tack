# Nostr Key Rotation Architecture

**Project**: Krousl — Key Rotation for Nostr
**Phase**: 2 (Architectural Design)
**Date**: 2026-03-05
**Builds on**: Phase 1 outputs (`docs/research/nip41-comparative-analysis.md`, `docs/research/frostr-evaluation.md`)
**Research**: `docs/research/design-discussion-log.md`, `docs/research/1056-evaluation.md`, `docs/research/key-generation-tradeoffs.md`

---

## 1. Conclusion

After evaluating all five NIP-41 proposals (Phase 1), we conclude:

- **Cryptographic key rotation**: Implement **#829** (pablof7z) — pre-rotation commitment with OTS timestamping. Two event kinds: `kind:1776` (pre-rotation) + `kind:1777` (migration). One modification: 21-day observation window (SHOULD) vs 60-day (SHOULD).
- **Social key migration**: Implement **#1056** (vitorpamplona) as a separate, complementary mechanism for keys without prior cryptographic setup. Honors the original PR with minimal changes (kind number, relay SHOULD NOT).
- **Attestation event kind**: Dropped. Follow graph provides equivalent social signal with less complexity.

### Why #829

| Evaluated | Outcome | Reasoning |
|---|---|---|
| #158 (fiatjaf) | Hash-chain rejected, precommit insight adopted | Hash-chain has backward insecurity: current key compromise reveals all future keys. The precommit mechanism is the same as #829 at protocol level. |
| #829 (pablof7z) | **Adopted** | Single recovery pubkey, OTS-stamped, SHOULD-level enforcement. Clean, minimal, correct. |
| #1032 (gzuuus) | Rejected | Master/sub-key hierarchy is delegation, not rotation. NIP-46 solves this. |
| #1056 (vitorpamplona) | Adopted as separate mechanism | Social/WoT migration covers the "no prior setup" case. Different use case → different NIP. |
| #2137 (staab) | Successor-on-demand insight adopted, trusted relays rejected | Same mechanism as #829 at protocol level. Trusted relay set is a centralizing dependency. |

### What we changed from #829

**Shorter observation window**: 21 days (SHOULD) vs 60 days (SHOULD). Covers typical unavailability (vacation, illness) without 60-day identity uncertainty.

---

## 2. Scope

**Covers**: Cryptographic key rotation via pre-rotation commitments (#829). Social key migration for keys without prior setup (#1056). Composition with existing signing infrastructure (NIP-07, NIP-46, FROSTR).

**Does NOT cover**: Key delegation/access control (NIP-46/FROST handle this). DM re-encryption after migration. Relay-side event validation (relays stay dumb). Proactive rotation scheduling (policy, not protocol).

**Why delegation is out of scope**: On-protocol delegation has fatal problems — relay persistence for every event (O(events) vs O(follows)), DDoS surface, NIP-26 precedent. NIP-46 bunkers solve "post as the org" today.

---

## 3. Problem Decomposition

### 3.1 Existing Key Compromise

**With pre-rotation (#829)**: Recovery key signs `kind:1777`, referencing OTS-timestamped `kind:1776`. HIGH confidence — attacker cannot produce an earlier OTS.

**Without setup (#1056)**: Social migration. Friends verify out-of-band. No cryptographic proof — attacker can forge any proof the owner can. This is the hardest case.

### 3.2 Future Key Protection

Pre-rotation commitment (#829). Publish `kind:1776` committing to recovery pubkey, OTS-stamp it. If compromised later, recovery key provides unforgeable migration authorization. Recovery key is a SPOF (mitigatable via Shamir/cold storage).

### 3.3 Device Loss

**With pre-rotation**: Recovery key authorizes migration. No attacker racing.
**Without**: Social migration (#1056). No attacker, just social verification.

### 3.4 Partial FROST Compromise (< t shares)

Share refresh — internal to FROST group. Npub preserved. No migration events. Off-protocol. (See `docs/research/frostr-evaluation.md`.)

---

## 4. Protocol: #829 with Modifications

### 4.1 Event Kinds

Two event kinds (matching #829's `kind:1776` + `kind:1777`):

| Kind | Name | Purpose | Publisher |
|---|---|---|---|
| 1776 | Pre-rotation | Commit to a recovery pubkey, OTS-stamped | Current key |
| 1777 | Migration | Declare "old key → new key" | Old key or recovery key |

**Why no attestation event kind**: A follow IS an attestation. 50 mutual friends following the new key is a stronger social signal than 3 attestation events. Formalizing attestation adds client burden, creates a structured social engineering target, and duplicates what the follow graph already provides.

### 4.2 Pre-rotation Event (kind:1776)

From #829. Commits to a recovery pubkey before compromise happens.

```json
{
  "kind": 1776,
  "pubkey": "<current_pubkey>",
  "created_at": 1709568000,
  "tags": [
    ["p", "<recovery_pubkey>"],
    ["alt", "Pre-rotation commitment"]
  ],
  "content": "",
  "sig": "<signature>"
}
```

**Semantics**: "If I ever need to rotate, `recovery_pubkey` is authorized to sign my migration event."

**OTS**: SHOULD be OTS-timestamped. Proves commitment existed before any compromise. Without OTS, an attacker with the key can publish a competing precommit.

**Replaceable**: Latest pre-rotation supersedes earlier ones — no separate revocation event needed. (Race condition between new precommit and attacker-triggered migration is inherent to any distributed system.)

### 4.3 Migration Event (kind:1777)

From #829. Declares key succession.

```json
{
  "kind": 1777,
  "pubkey": "<signer>",
  "created_at": 1709568000,
  "tags": [
    ["p", "<new_pubkey>"],
    ["e", "<precommit_event_id>", "<relay_url>"],
    ["alt", "Key migration event"]
  ],
  "content": "",
  "sig": "<signature>"
}
```

**Signer determines confidence:**

| Signer | `"e"` tag | Confidence |
|---|---|---|
| Recovery key | Required (references precommit) | HIGH (cryptographic) |
| Old key | Optional | MEDIUM (self-declared) |

**Note**: "Claim-only" migration (new key claiming to be successor) belongs to the #1056 social migration mechanism, not `kind:1777`. Each event kind should have one clear meaning.

---

## 5. Protection Lifecycle

### Path A: Protect your existing key (primary path — no migration)

If a user still controls their key:
1. Generate a recovery keypair
2. Publish `kind:1776` pre-rotation commitment
3. OTS-timestamp it
4. Store recovery key securely (different device/mechanism)

No new npub. No follower disruption. Like enabling 2FA. Most users should take this path and hope they never need to use it.

### Path B: Social migration (when key is compromised or lost)

Handled by #1056. The user (or attacker) publishes a revocation event. Friends verify out-of-band and update their contact lists. WoT propagation converges the network. See `docs/research/1056-evaluation.md`.

### After protection is established

Every subsequent rotation is pre-committed and OTS-backed. Recovery key signs `kind:1777`, referencing `kind:1776`. New key sets up its own pre-rotation. Chain continues.

### Key generation

Protocol-agnostic — sees pubkeys and signatures, not derivation methods. Recovery keys SHOULD be generated independently (not derived from same seed as identity key) for compartmentalization. Full analysis: `docs/research/key-generation-tradeoffs.md`.

---

## 6. Verification Algorithm

```
VERIFY_MIGRATION(migration_event):

  1. VERIFY SIGNATURE (standard NIP-01)

  2. FETCH PRECOMMIT
     Follow "e" tag → pre-rotation event
     old_key = precommit.pubkey
     recovery_key = precommit.tags["p"]
     If signer != recovery_key: REJECT

  3. VERIFY OTS
     Check OTS on precommit event
     Check for competing precommits from old_key with earlier OTS
     If contested: flag for user review

  4. OBSERVATION WINDOW (21 days, SHOULD)
     Query relays for competing claims
     Display "Verifying..." — user is NOT restricted
     After window: auto-update follow list if uncontested

  5. PRESENT TO USER
     Uncontested + verified: auto-update with undo
     Contested: show both claims, let user decide
```

For `kind:1777` signed by the old key (no precommit reference): confidence is MEDIUM. Social signals (follow-graph changes) supplement.

---

## 7. Dispute Window

Same as #829, but shorter.

| | #829 | This design |
|---|---|---|
| Level | SHOULD | SHOULD |
| Duration | 60 days | 21 days |
| User restricted? | No | No |
| Purpose | Competing claims propagation | Same |

**Why shorter**: 21 days covers typical unavailability (vacation, illness) while reducing identity uncertainty. pablof7z rejected configurable windows; we agree — fixed but shorter.

**Why a window at all**: OTS proves temporal priority, but clients need time to discover competing claims. Without a wait, the first claim to reach a client wins even if a competing claim with an earlier OTS hasn't propagated yet.

**Note**: Our Phase 1 research incorrectly characterized #829's window as a "ban." The spec says nothing about restricting the user. "Banned from Nostr" was staab's criticism of the UX, not the spec.

---

## 8. Client Architecture

### Social clients (read-side)
- Subscribe to `kind:1777` for followed pubkeys
- Display migration warnings with confidence level
- Offer follow-list update (auto for HIGH after observation window)
- Stitch migration chain for profile history

### Vault clients (write-side)
- Generate recovery keys, publish `kind:1776` with OTS
- Execute migrations when triggered
- Manage recovery key storage (cold, Shamir, etc.)
- Nudge new accounts to set up pre-rotation by default

### Relays
- SHOULD NOT delete `kind:1776`/`kind:1777` on NIP-09 deletion requests
- No validation logic — relays stay dumb
- Wide broadcast + client-side caching are the practical persistence mitigations

### Signing infrastructure
All signing methods (NIP-07, NIP-46, FROSTR) produce standard BIP-340 Schnorr signatures. Migration events are standard Nostr events. No special integration needed. FROSTR and this protocol are complementary: FROSTR is prevention (threshold custody), this is recovery (identity continuity after compromise).

---

## 9. Threat Model

| Attacker has | Mechanism | Result |
|---|---|---|
| Old nsec only | Precommit-backed migration | User wins (OTS proves precommit priority) |
| Old nsec only | Social migration (#1056) | Social contest — whoever convinces more friends |
| Recovery key only | Publish new precommit (replaceable) | Race condition: attacker may trigger migration first |
| Both nsec + recovery key | Game over for crypto | Social verification is the only backstop |
| < t FROST shares | Share refresh | Npub preserved, old shares invalidated |

---

## 10. Post-Migration Behavior

### History injection
Attacker with old key can publish backdated events. Unfixable — Nostr timestamps are self-reported. Clients SHOULD flag new events from old keys post-migration.

### DM breakage
Old DMs encrypted to old key are permanently readable by attacker. Cannot be re-encrypted. DM threads split across old/new keys. Old key should be retained read-only for decrypting past DMs.

| Aspect | Protected? |
|---|---|
| Future events | Yes |
| Follow graph | Yes (migration-aware clients) |
| Profile continuity | Yes (migration chain) |
| Pre-migration history | No (backdating unfixable) |
| Old DMs | No (permanently compromised) |

---

## 11. Honest Limitations

1. **Existing compromise without setup is social-only.** Attacker with the key can forge any proof the owner can.
2. **Relay persistence assumed, not guaranteed.** Events may disappear. Wide broadcast is the mitigation.
3. **Same-npub recovery requires FROST.** Single-key compromise = npub permanently shared with attacker.
4. **Social verification doesn't scale.** 100K followers can't all verify out-of-band.
5. **OTS adds Bitcoin dependency.** Optional but provides the strongest proofs.
6. **Recovery key is a SPOF.** Lost = fall back to social. Compromised = race condition.
7. **Old DMs permanently exposed** after key compromise.

---

## 12. Phase 3 Scope

Two separate NIPs:

### NIP based on #829: Pre-rotation and Cryptographic Migration
- `kind:1776` (pre-rotation commitment) + `kind:1777` (migration event)
- OTS integration
- Verification algorithm
- 21-day observation window (SHOULD)
- Key generation recommendations
- Build directly on #829, credit pablof7z

### NIP based on #1056: Social Migration
- Honor #1056 as-is with minimal changes (new kind number since 18 is taken, relay MUST → SHOULD NOT)
- Social/WoT migration for keys without pre-rotation
- Follow-graph based verification (no attestation event kind)
- Works for all existing keys with no prior setup
- Credit vitorpamplona
