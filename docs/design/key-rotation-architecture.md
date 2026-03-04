# Nostr Key Rotation Architecture

**Project**: Krousl — Key Rotation for Nostr
**Phase**: 2 (Architectural Design)
**Date**: 2026-03-04
**Builds on**: Phase 1 outputs (`docs/research/nip41-comparative-analysis.md`, `docs/research/frostr-evaluation.md`)

---

## 1. Scope

### What this design covers

A protocol for Nostr key migration/rotation:
- A shared event vocabulary for declaring key succession
- Social verification of migration claims (works for all keys, no setup)
- Optional cryptographic proof via pre-rotation commitments (stronger guarantees with setup)
- Composition with existing signing infrastructure (NIP-07, NIP-46, FROSTR)

### What this design does NOT cover

- **Key delegation and access control.** Org member posting, agent authorization, sub-key management. These are access control problems, not key rotation problems. NIP-46 (bunker/remote signing) handles org and agent access control today. FROST handles shared custody. These are separate protocol concerns.
- **Encrypted DM key continuity** after migration (NIP-04/NIP-44 re-encryption)
- **Relay-side event validation** (relays stay dumb)
- **Dynamic-FROST** implementation (does not exist)
- **Proactive rotation scheduling** (when to rotate is a policy decision, not a protocol one)

### Why delegation is out of scope

During design review, we identified that on-protocol delegation has fundamental problems in Nostr:
1. **Relay persistence**: Delegation events must be available for EVERY event from a delegated key, forever. Relays don't guarantee this.
2. **Client burden**: Clients would need to check delegation status for every pubkey they encounter (O(events)), not just followed keys (O(follows)).
3. **DDoS surface**: If relays must persist delegation events, attackers can spam millions of them.
4. **NIP-26 lesson**: Delegated event signing was deprecated precisely because universal client adoption was unrealistic.

NIP-46 bunkers solve the "post as the org" problem without any protocol changes. FROST solves shared custody. Our protocol handles what happens when a key needs to CHANGE — not who gets to USE it.

---

## 2. Problem Decomposition

Key rotation has four sub-problems within our scope.

### 2.1 Existing Key Compromise

**Scenario**: Attacker has the user's nsec. User may or may not still have it.

**Threat model**: The attacker can sign anything the user can sign, including migration events and proofs. For existing keys, no cryptographic proof is unforgeable — the attacker can forge the same proofs (Phase 1, Section 7.1).

**Solution**: Social migration. The user publishes a migration event, contacts friends out-of-band, friends attest. Optionally enhanced with OTS temporal ordering (if the user pre-registered a recovery key before compromise).

**Tradeoff**: No cryptographic guarantee. Depends on social reach.

### 2.2 Future Key Protection

**Scenario**: User creates a new key (or has just rotated) and wants to set up protection for the future.

**Threat model**: Attacker may obtain the current key in the future but does NOT have the pre-committed recovery key.

**Solution**: Pre-rotation commitment. The user publishes a commitment to a recovery pubkey, OTS-timestamped. If the current key is later compromised, the recovery key provides an unforgeable authorization of the legitimate successor.

**Tradeoff**: Requires setup. The recovery key is a new single point of failure (mitigatable via Shamir sharding or FROST for the recovery key itself).

### 2.3 Device Loss (Key Gone, Not Stolen)

**Scenario**: User lost their device. The key is not compromised — it is inaccessible.

**Threat model**: No attacker. The user simply needs to recover their identity.

**Solution**: If pre-rotation was set up: use the recovery key to authorize migration to a new key. If not: social migration from a new key, relying on friends to verify identity.

**Tradeoff**: Without prior setup, recovery depends entirely on social graph.

### 2.4 Partial Compromise (FROST Threshold Not Breached)

**Scenario**: An attacker obtains fewer than t shares from a FROST group.

**Threat model**: Attacker has some shares but cannot reconstruct the secret.

**Solution**: FROST share refresh. New shares are generated for the same secret. Old shares become cryptographically useless. The npub is preserved. **This is the ONLY scenario where same-npub recovery works after any compromise** — on secp256k1, the discrete log is unique, so full compromise means the npub is permanently shared with the attacker.

**Tradeoff**: Requires FROST custody setup. Requires all n participants for refresh. Not yet implemented in FROSTR. This is off-protocol — no migration events needed.

---

## 3. Architecture Overview

### Layer Model

```
Layer 0: Migration Signaling
  A common event format for declaring key succession.
  ALL rotation strategies use this layer.
  Clients implement ONE verification flow.

Layer 1: Pre-rotation Commitment (optional)
  Pre-register a recovery key, OTS-timestamped.
  Provides cryptographic authorization for future migration.
  Users who set this up get stronger guarantees.

Layer 2: Social Verification
  Friends verify out-of-band and attest on-protocol.
  Always available as a backstop, regardless of proof type.
  Required when no precommit exists. Complementary when it does.
```

### Design Principles Applied

- **KISS**: Three event kinds. One verification flow. One proof mechanism.
- **Shared language**: All rotation strategies speak the same event vocabulary. Clients do not need multiple code paths.
- **Relays stay dumb**: No relay-side validation. Relays store and serve events. All logic is in clients.
- **Social clients vs. vault clients**: Social clients display warnings and attestations. Vault clients handle setup and proof generation.
- **No solutions, only tradeoffs**: Every mechanism has explicit failure modes. The protocol does not hide them.
- **Focused scope**: Key rotation only. Not access control, not delegation, not custody management.

---

## 4. Protocol Primitives

### 4.1 Event Kinds

The protocol defines three event kinds:

| Kind | Name | Purpose | Publisher |
|---|---|---|---|
| **Migration** | Key succession | Declare "old key → new key" | Old key, recovery key, or new key |
| **Attestation** | Social vouching | Vouch for a migration | Friend/contact |
| **Pre-rotation** | Recovery commitment | Commit to a recovery pubkey | Current key |

**Kind number assignment**: Numbers will be assigned in Phase 3 after verifying availability against the NIP registry. Note: kind:18 (#1056) conflicts with NIP-18 (Reposts). kind:21-24 are taken by NIP-71 and NIP-A4. The ranges 1776-1777 (#829) and 360-362 (#2137) are available.

### 4.2 Migration Event

The core event. Declares: "The identity behind `old_key` is moving to `new_key`."

```json
{
  "kind": "<TBD>",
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

**Signer determines the migration mode:**

| Signer (`pubkey`) | Mode | `"e"` tag | Confidence |
|---|---|---|---|
| Old key | Self-declared migration | Optional (if precommit exists) | Medium (social + optional OTS) |
| Recovery key | Precommit-backed migration | Required (references precommit) | High (cryptographic) |
| New key | Claim-only migration | Not present | Low (social only) |

**How clients identify the old key:**
- If `pubkey == old_key`: the signer IS the old key.
- If `pubkey == recovery_key`: follow the `"e"` tag to the pre-rotation event, which was published BY the old key. The old key is `precommit_event.pubkey`.
- If `pubkey == new_key`: the `"p"` tag points to itself. Clients must look for a corresponding migration event signed by the old key, OR rely on social attestations referencing both keys.

### 4.3 Attestation Event

A friend vouches for a migration they verified out-of-band.

```json
{
  "kind": "<TBD>",
  "pubkey": "<friend_pubkey>",
  "created_at": 1709568000,
  "tags": [
    ["e", "<migration_event_id>", "<relay_url>"],
    ["p", "<old_pubkey>"],
    ["p", "<new_pubkey>"],
    ["alt", "Migration attestation"]
  ],
  "content": "",
  "sig": "<signature>"
}
```

**Semantics**: "I, `friend_pubkey`, have verified out-of-band that the migration declared in event `migration_event_id` is legitimate."

Clients count attestations from the user's follow list (and optionally extended WoT) to compute a social confidence score.

### 4.4 Pre-rotation Event

Commits to a recovery pubkey before compromise happens. This is the "setup" step that enables stronger proofs later.

```json
{
  "kind": "<TBD>",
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

**Semantics**: "If I ever need to rotate, the key `recovery_pubkey` is authorized to sign my migration event."

**OTS**: Pre-rotation events SHOULD be OTS-timestamped. The OTS attestation proves the commitment existed before any compromise. Without OTS, an attacker with the key can publish a competing pre-rotation event.

**Replaceable**: This event SHOULD use a replaceable event kind (NIP-16 parameterized replaceable or equivalent). The latest pre-rotation from a given pubkey supersedes earlier ones. A user can update their recovery key at any time by publishing a new pre-rotation event. The new one replaces the old — no separate revocation event needed.

**Why no separate revocation event**: If the recovery key is compromised before it's needed, the user publishes a new pre-rotation event with a fresh recovery key. The new event supersedes the old one. A dedicated revocation kind adds complexity without adding capability — it creates the same race condition it tries to prevent (attacker triggers migration before revocation propagates, just as attacker triggers migration before new pre-rotation propagates).

---

## 5. Key Generation and Migration Lifecycle

### 5.1 How new keys should be generated

No new key generation scheme is required. The protocol works with standard Nostr keypairs:

1. Generate a random secp256k1 keypair — the **identity key** (same as today)
2. Generate a second random keypair — the **recovery key**
3. Publish a pre-rotation event committing to the recovery key
4. OTS-timestamp the pre-rotation event
5. Store the recovery key securely (cold storage, paper backup, Shamir-sharded — user's choice)

This requires zero changes to how Nostr clients generate keys. The only new step is publishing the pre-rotation event.

**Implementation optimization**: A user MAY derive both keys from a BIP-39 seed or use hash-chain derivation (#158 model). This is an internal choice — the protocol only sees the pre-rotation commitment, not how the keys were derived.

### 5.2 The migration lifecycle

The first migration (existing key → new key) is the social bridge. Every subsequent migration has cryptographic protection:

```
EXISTING KEY (no protection)
  │
  │  Social migration (Layer 0 only)
  │  Friends verify out-of-band. Slow but works for everyone.
  ▼
NEW KEY 1 (with pre-rotation commitment)
  │
  │  Setup: publish pre-rotation + OTS timestamp
  │  If compromised: recovery key signs migration → HIGH confidence
  ▼
NEW KEY 2 (with pre-rotation commitment)
  │
  │  Setup: publish new pre-rotation + OTS timestamp
  │  Repeat...
  ▼
  ...
```

**The social layer is the bridge.** It enables existing users to move to keys with cryptographic assurances. Once on a protected key, every subsequent rotation is pre-committed and OTS-backed. The goal of the protocol is to make this bridge as painless as possible so clients can nudge users toward setting up pre-rotation.

### 5.3 Client nudging (not protocol-mandated)

The protocol does not "urge" migration. Clients do:
- New account creation: generate identity + recovery keypair, publish pre-rotation by default
- Existing accounts without pre-rotation: show "You have no recovery key set up. Would you like to protect your identity?" (similar to "enable 2FA" prompts)
- After successful migration: prompt to set up pre-rotation for the new key

This is a client UX pattern, not a protocol requirement.

---

## 6. Verification Algorithm

Every client implements this ONE flow, regardless of which rotation strategy any user chose.

```
VERIFY_MIGRATION(migration_event, viewer_context):

  1. PARSE
     signer = event.pubkey
     new_key = tag "p" (first p tag)
     precommit_ref = tag "e" (optional)

  2. VERIFY SIGNATURE
     Standard NIP-01 signature verification.
     If invalid: REJECT.

  3. DETERMINE MODE AND IDENTIFY OLD KEY
     If precommit_ref exists:
       Fetch the referenced pre-rotation event.
       old_key = precommit_event.pubkey
       recovery_key = precommit_event.tags["p"]
       If signer != recovery_key: REJECT (signer is not the committed recovery key)
       mode = PRECOMMIT
     Else if signer != new_key:
       old_key = signer  (self-declared migration)
       mode = SELF_DECLARED
     Else:
       mode = CLAIM_ONLY  (new key claiming to be successor, weakest)
       old_key = must be inferred from attestation context

  4. EVALUATE PROOF
     If mode == PRECOMMIT:
       Verify OTS on the pre-rotation event.
       Check for competing pre-rotation events from old_key with earlier OTS.
       If OTS valid and no earlier competing precommit:
         confidence = HIGH
       If contested (competing precommit with earlier OTS):
         confidence = CONTESTED → flag for user review
     If mode == SELF_DECLARED:
       confidence = MEDIUM (the old key itself is declaring, but an attacker
       with the key could too)
     If mode == CLAIM_ONLY:
       confidence = LOW

  5. EVALUATE SOCIAL SIGNALS
     Query attestation events for this migration.
     Count attestations from viewer's follow list.
     Optionally count from extended WoT (follows-of-follows).
     social_score = direct_attestations / relevant_follows

  6. ADJUST CONFIDENCE WITH SOCIAL SIGNALS
     HIGH stays HIGH (social is confirmation, not requirement)
     MEDIUM + good social → HIGH
     MEDIUM + no social → stays MEDIUM
     LOW + good social → MEDIUM
     LOW + no social → UNVERIFIED

  7. PRESENT TO USER
     HIGH:       "Verified migration. [N] friends confirmed."
                 → Auto-update follow list (with undo).
     MEDIUM:     "Migration claim with [evidence]. [N] friends confirmed."
                 → Prompt user to confirm.
     LOW:        "Unverified migration claim. [N] friends confirmed."
                 → Show warning, require explicit action.
     UNVERIFIED: "Unverified migration claim. No friends confirmed."
                 → Display but do not prompt.
     CONTESTED:  "Competing migration claims exist."
                 → Show both claims, let user investigate.
```

### Why one flow works

The proof mode is determined by the event structure (is there a precommit reference?), not by a proof-type tag that clients must enumerate. A client that doesn't understand OTS verification falls through to social verification — it still works, just with lower confidence. The algorithm is one path, not N branches.

---

## 7. Dispute Window

There is no protocol-mandated waiting period. Here's why and how disputes are handled:

**For precommit-backed migration**: The OTS timestamp on the pre-rotation event proves temporal priority. If the user's precommit has an earlier OTS than any competing claim, the user wins. The "dispute window" is the natural propagation time of OTS proofs (hours for Bitcoin block confirmations, not 60 days). A client that sees only one precommit can act immediately. A client that sees competing precommits shows the contest.

**For social-only migration**: There is no formal period — migration is as fast as social propagation. The "waiting period" is organic: it takes time for friends to verify and attest. Clients display the growing attestation count. There is no artificial gate.

**Why no mandatory waiting period**: Waiting periods (#829's 60 days, #1032's 30 days) were the most contentious element in the NIP-41 discourse. staab (2023-10-23): "the user is effectively temporarily banned from nostr." This design avoids identity limbo entirely. Confidence grows as proofs and attestations accumulate — clients can act as soon as they have enough evidence, on their own terms.

**Clients MAY implement a configurable delay** before auto-updating follow lists. This is a client UX choice, not a protocol rule.

---

## 8. Sub-Problem → Protocol Mapping

| Sub-problem | Events used | Mode | Flow |
|---|---|---|---|
| **Existing key compromise (no setup)** | Migration + Attestation | Social | User publishes migration from old key. Friends attest. Slow but works for everyone. |
| **Existing key compromise (with setup)** | Pre-rotation + Migration + Attestation | Precommit | Recovery key signs migration. OTS proves priority. Fast, high confidence. |
| **Future key protection** | Pre-rotation + (later) Migration | Precommit | Pre-committed recovery key provides unforgeable authorization. Social is optional. |
| **Device loss (with setup)** | Pre-rotation + Migration | Precommit | Same as compromise but no attacker racing. Recovery key signs migration. |
| **Device loss (no setup)** | Migration + Attestation | Social | Same as social migration. No attacker, just social verification. |
| **Partial FROST compromise** | None (off-protocol) | N/A | Share refresh is internal to the FROST group. Npub preserved. No migration events. |

---

## 9. Client Architecture

### 9.1 Social Clients (read-side)

Every Nostr social client SHOULD implement:

1. **Migration detection**: Subscribe to migration events referencing pubkeys the user follows.
2. **Warning display**: When a followed key has a migration event, show a banner with confidence level and attestation count.
3. **Follow-list update**: Offer a button to update the follow list from old key to new key. For HIGH confidence, auto-update with undo.
4. **History stitching**: When displaying a profile that has a migration chain, show events from all keys in the chain under one identity.

**Implementation burden**: Minimal. Query two additional event kinds, display a banner, offer a button. Comparable to implementing NIP-25 reactions.

### 9.2 Vault Clients (write-side)

Specialized migration management apps. The vault client handles:

1. **Pre-rotation setup**: Generate recovery keys. Publish pre-rotation event with OTS timestamp.
2. **Migration execution**: When triggered, construct migration event signed by recovery key. Broadcast widely.
3. **Recovery key management**: Secure storage, optional Shamir sharding via NIP-59 gift-wrapped DMs, backup procedures.
4. **Migration nudging**: For new accounts, set up pre-rotation by default during onboarding.

**Why separate**: Pre-rotation and migration involve sensitive key material. Concentrating this in specialized, auditable apps reduces the attack surface. Regular social clients only need to READ migration events, not create them.

### 9.3 Relay Behavior

**Relays MUST NOT** delete migration-related events in response to NIP-09 deletion requests. These events are security-critical and must persist.

**Relays SHOULD** prioritize persistence for these kinds. Migration events that disappear from relays break the verification chain.

**Relays do NOT** need to validate proofs, check OTS timestamps, or enforce any rotation logic. All verification is client-side.

---

## 10. Interaction with Signing Infrastructure

### NIP-07 (Browser Extension Signing)

- The extension signs the migration event like any other event. No special handling.
- After migration, the user imports the new key into the extension.
- The old key SHOULD be retained in read-only mode for decrypting old DMs.

### NIP-46 (Remote Signing / Bunker)

- The bunker signs the migration event on request. No protocol changes to NIP-46.
- After migration, the bunker is configured with the new key.
- NIP-46 also handles org/agent access control (see Section 1 — out of scope for this protocol).

### FROSTR (Threshold Signing)

- A FROST group signs migration events like any other event — standard Schnorr signature.
- After full key migration: the new key can optionally be split into a new FROST group.
- For partial compromise: FROST share refresh is the preferred path (no migration events needed, npub preserved).

### Key point

All signing methods produce standard BIP-340 Schnorr signatures. Migration events are standard Nostr events. **No special integration is needed.** The rotation protocol is signing-method-agnostic.

---

## 11. Design Decisions

### 11.1 Why three event kinds, not more

The original five NIP-41 proposals defined 11+ event kinds with proposal-specific semantics. This design collapses everything to three kinds:
- **Migration**: one kind for all succession declarations, regardless of proof mode
- **Attestation**: one kind for social vouching
- **Pre-rotation**: one kind for recovery key commitment

The proof mode is determined by event structure (who signed it, is there a precommit reference), not by a type tag that clients must enumerate. This means clients implement one query pattern and one verification path.

### 11.2 Why one proof mechanism (precommit), not three

The original design had three proof types: `ots` (whitelist), `hashchain` (key chain), `migrationkey` (migration key). These all do the same thing at the protocol level: **commit to a recovery/backup pubkey ahead of time, OTS-stamp it, use it later to authorize migration.** The differences are in key generation (how you derive the recovery key), not in protocol verification.

- Whitelist (#829) and migration key (#2137) are identical from the protocol's perspective: "here's my recovery pubkey."
- Hash-chain (#158) adds a mathematical relationship between old and new keys — but the protocol verification is still "recovery key signed the migration, and the precommit is OTS-earlier than any competing claim." Hash-chain derivation is an implementation optimization, not a protocol distinction.

One mechanism is simpler for clients, simpler for spec reviewers, and simpler for relay operators.

### 11.3 Why no revocation event kind

The pre-rotation event is replaceable. Publishing a new pre-rotation supersedes the old one. If the recovery key is compromised before it's needed, the user publishes a new pre-rotation with a fresh recovery key.

A dedicated revocation event does not solve the race condition it attempts to prevent: an attacker can trigger migration before the revocation propagates, just as they can trigger migration before a new pre-rotation propagates. The race condition is inherent to any distributed system with no central coordinator. Adding a revocation kind adds complexity without adding security.

### 11.4 Why no mandatory waiting period

See Section 7. The "dispute window" is emergent from OTS verification and social propagation, not protocol-mandated. This avoids the identity limbo problem that made #829's 60-day window the most criticized aspect of the NIP-41 proposals.

### 11.5 Why delegation/revocation is out of scope

See Section 1. On-protocol delegation has fundamental problems in Nostr's architecture (relay persistence requirements, O(events) client queries, DDoS surface, NIP-26 precedent). NIP-46 and FROST solve the access control problem without protocol changes. Our protocol solves key rotation — a different problem.

### 11.6 Why no special key generation scheme

Standard Nostr keypair generation works. The only new step is publishing a pre-rotation commitment. Users who want additional assurance (BIP-39 seed, hash-chain derivation, FROST threshold key) can do so — it's transparent to the protocol. Requiring a special key generation scheme would exclude existing clients and limit adoption.

### 11.7 What about NIP-26 (Delegated Event Signing)?

NIP-26 was deprecated. It tried to solve delegation by embedding tokens in every event. fiatjaf argued against it because it was too complex for universal adoption. This protocol avoids delegation entirely — it's a key rotation protocol, not an access control protocol.

---

## 12. Threat Model Summary

### Per-mechanism threat table

| Mechanism | Attacker has | Protected | Not protected |
|---|---|---|---|
| Social migration | Old nsec | Identity (via friend verification) | If attacker socially engineers enough friends |
| Precommit-backed migration | Old nsec (not recovery key) | Identity (OTS proves temporal priority of precommit) | If attacker published precommit first; if recovery key also compromised |
| FROST share refresh | < t shares | Same npub (shares invalidated) | >= t shares compromised (full secret known) |

### Attack scenarios

**1. Attacker compromises key, user has no precommit**
- Attacker publishes competing migration event.
- User publishes migration event.
- Competing claims — resolution is purely social (attestations).
- **This is the hardest case.** The protocol cannot solve it cryptographically. It can only make social verification structured and visible.

**2. Attacker compromises key, user has OTS-backed precommit**
- User's pre-rotation event has an earlier OTS timestamp than anything the attacker can produce.
- Recovery key signs the migration event, referencing the precommit.
- Clients verify: precommit is OTS-earlier, recovery key matches. High confidence.
- **The attacker is locked out** if OTS verification is correct and the recovery key is secure.

**3. Attacker compromises recovery key (not the identity key)**
- The precommit now points to a key the attacker controls.
- User publishes a new pre-rotation event (replaceable, supersedes the old one).
- **Race condition**: if the attacker triggers migration before the new pre-rotation propagates, the attacker wins. This race is inherent — no revocation event solves it either.
- **Mitigation**: Shamir-shard the recovery key. Store it cold. Don't let it get compromised.

**4. Attacker compromises both identity key and recovery key**
- Attacker can trigger a fully authorized migration.
- **Game over for cryptographic defense.** Social verification is the only backstop — the user must contact friends and explain the migration is fraudulent.
- This is equivalent to full key compromise in any scheme. Defense in depth means: don't store both keys in the same place.

---

## 13. Migration Chain and Identity Continuity

A migration chain is a sequence of pubkeys linked by migration events:

```
pubkey_0 → (migration) → pubkey_1 → (migration) → pubkey_2 → ... → pubkey_current
```

**Client behavior**:
1. When fetching a profile, check for migration events FROM that pubkey.
2. If found, follow the chain to the current key.
3. Display all events from all keys in the chain under one identity.
4. Profile metadata (name, picture) comes from the most recent key's kind:0.

**Chain validation**: Each link must be verified (proof + social signals). If any link is unverified, the chain is broken at that point — clients should not auto-stitch beyond the break.

**Old events**: Remain on relays signed by the old key. Clients display them under the migrated identity because the migration chain links the keys.

---

## 14. Honest Limitations

1. **Existing key compromise without setup is only social.** An attacker with the same key can forge any proof the owner can produce. This is a mathematical fact, not a protocol limitation.

2. **Relay persistence is assumed, not guaranteed.** If migration or pre-rotation events disappear from relays, the verification chain breaks. The protocol recommends wide broadcast but cannot enforce persistence.

3. **Same-npub recovery requires FROST.** For single-key users, any compromise means the npub is permanently shared with the attacker. Only FROST threshold custody (with share refresh) enables same-npub recovery, and only for partial compromise.

4. **Social verification does not scale.** A user with 100,000 followers cannot personally verify their identity to all of them. WoT propagation (friends verify, friends-of-friends follow) works but is slow.

5. **OTS adds a Bitcoin dependency.** The protocol is OTS-optional (social-only migration works without it), but the strongest proofs for existing keys require OTS timestamps.

6. **The recovery key is a single point of failure.** If lost, the user falls back to social-only migration. If compromised, the attacker can race the user. Shamir sharding mitigates but does not eliminate this.

7. **Delegation and agent access are not addressed.** This protocol does not solve "who can post as me" — only "what happens when I change my key." NIP-46 and FROST address access control.

---

## 15. Phase 3 Scope: NIP Breakdown

Based on this architecture, Phase 3 produces two NIP drafts:

### NIP-XX: Key Migration Protocol (Core)

**Covers**: Migration events, attestation events, the verification algorithm, migration chain traversal, client behavior.

**This is the base protocol.** Social-only migration works with just this NIP. Every client that supports key rotation implements this.

**Scope**:
- Event kind definitions with full tag schemas
- Verification algorithm (pseudocode)
- Client UX requirements (what to display, when to prompt)
- Relay behavior (persistence, no-delete requirements)
- Migration chain traversal
- Example flows: social-only migration, attested migration, contested migration

### NIP-YY: Pre-rotation Commitments

**Covers**: Pre-rotation events, OTS integration, precommit-backed migration, key generation recommendations.

**This is the enhancement layer.** Clients that support pre-rotation show higher confidence for precommit-backed migrations. Clients that don't still work — they just see lower confidence.

**Scope**:
- Pre-rotation event definition (replaceable)
- OTS timestamp integration
- Recovery key management recommendations (Shamir sharding, cold storage)
- Key generation guidance (normal keypair + recovery keypair; optional seed derivation)
- Example flows: precommit setup, precommit-backed migration, recovery key rotation

### Why two NIPs instead of one

1. **Modular adoption**: A client can implement NIP-XX alone and provide useful social migration support. NIP-YY adds stronger guarantees for users who opt in.
2. **Independent review**: Reviewers can evaluate the social migration protocol without getting into OTS verification math.
3. **Incremental deployment**: Ship social migration first (works for everyone today), add precommit support second.

---

## Appendix: Comparison with Original Proposals

| This design | Draws from | Key difference |
|---|---|---|
| Social migration | #1056 (vitorpamplona) | Same concept. Unified event kind with optional proof enhancement instead of social-only. |
| OTS-backed precommit | #829 (pablof7z) | Same core mechanism. No mandatory 60-day waiting period. OTS is a confidence signal, not a gate. |
| Recovery key model | #2137 (staab) | Migration key concept adopted (successor generated on demand). Shamir is optional. No trusted relay set. |
| Key generation | #158 (fiatjaf) / arthurfranca | Hash-chain derivation is an implementation option, not a protocol requirement. Normal keypair generation works. |
| Social attestation | All proposals converge | Formalized as its own event kind. |
| Delegation/revocation | #1032 (gzuuus) | **Removed from scope.** NIP-46 and FROST handle access control. |

## Appendix: Design Evolution

This document reflects several rounds of design review that simplified the architecture:

1. **v1**: 5 event kinds (migration, attestation, pre-rotation, delegation, revocation), 3 proof types, org delegation model
2. **v2 (current)**: 3 event kinds, 1 proof mechanism, delegation out of scope

Key simplifications and their reasoning:
- **Delegation removed**: On-protocol delegation has fatal problems in Nostr (relay persistence for every event, O(events) client queries, DDoS surface). NIP-46 already solves this.
- **Revocation removed**: Pre-rotation is replaceable — new supersedes old. Revocation event doesn't solve the race condition it attempts to prevent.
- **Three proof types → one**: Whitelist, migration key, and hash-chain all do the same thing at the protocol level (commit to a recovery pubkey, use it later). Implementation differences are transparent to the protocol.
- **Kind numbers deferred**: All placeholder numbers from v1 conflicted with existing NIPs. Final assignment in Phase 3.
