# NIP-41 Key Rotation Scenarios

**Project**: Tack — Key Rotation for Nostr
**Spec**: `specs/nip-41-key-migration.md` (PR #829)
**Implementation**: `prototype/`

---

## Actors

| Actor | Description |
|---|---|
| **Chuck** | Identity owner. Pubkey A. Has followers. |
| **Not-Chuck** | The recovery/successor key. Pubkey B. Unknown identity until migration. |
| **Attacker** | Has compromised Chuck's secret key. Wants to steal identity. |
| **Client** | Software that interprets NIP-41 events. Enforces the dispute period. |
| **Relay** | Stores and serves events. Does NOT interpret NIP-41 semantics. |

---

## Phase 1: Setup (Pre-Rotation)

### Scenario 1: Happy path whitelist

1. Chuck generates a recovery keypair (pubkey B) and stores the secret key securely
2. Chuck publishes `kind:1776` whitelisting pubkey B, signed by pubkey A
3. Chuck timestamps the `kind:1776` via OTS → publishes `kind:1040` attestation
4. Recovery key sits dormant — it's insurance, not active

**Result**: Pubkey B is pre-authorized to claim Chuck's identity. The OTS proof anchors this authorization to a point in time that cannot be backdated.

### Scenario 2: Multiple whitelists

1. Chuck publishes `kind:1776` whitelisting pubkey B at time T₁
2. Later, Chuck publishes another `kind:1776` whitelisting pubkey C at time T₂
3. Both are OTS-timestamped

**Result**: Both B and C can initiate migration. In a dispute, the earlier OTS timestamp wins. This allows key rotation chains: B is the backup for A, C is the backup if B is also lost.

### Scenario 3: No whitelist exists

1. Chuck never published a `kind:1776`
2. Chuck's key is compromised

**Result**: NIP-41 cannot help. No pre-rotation commitment exists. Chuck needs social key migration (#1056) or is locked out.

---

## Phase 2: Normal Operation

### Scenario 4: Successor key is a stranger

1. Not-Chuck (pubkey B) publishes `kind:0` profile with name "Not-Chuck"
2. Not-Chuck publishes `kind:1` notes
3. Followers of Chuck see nothing — Not-Chuck is a completely separate identity

**Result**: Before migration, the recovery key has no connection to Chuck's identity. There is no way for pubkey B to publish events that appear as Chuck. This is fundamental to how Nostr works — the pubkey IS the identity.

---

## Phase 3: Migration

### Scenario 5: Happy path migration (no attacker)

1. Chuck loses access to his key (device loss, proactive rotation, etc.)
2. Not-Chuck signs `kind:1777` referencing the `kind:1776` and `kind:1040`
3. `kind:1777` is published to relays
4. NIP-41 clients see the migration event and start the dispute period (21 days)
5. During dispute: clients show a warning — "This identity is migrating to [new npub]"
6. After dispute: clients auto-update follow lists from pubkey A → pubkey B
7. Not-Chuck can now publish as Chuck's identity (clients interpret B as A's successor)

**Result**: Identity continuity preserved. Chuck's followers automatically follow the new key.

### Scenario 6: Successor publishes as the old identity

1. After migration is accepted by clients:
   - Not-Chuck publishes `kind:0` profile as "Chuck" (same name, same identity)
   - Not-Chuck publishes `kind:1` "GM! It's me Chuck"
2. NIP-41 clients that have accepted the migration show these events under Chuck's identity
3. Non-NIP-41 clients show them under Not-Chuck (pubkey B) — they don't understand migration

**Result**: Identity continuity only works in clients that implement NIP-41. This is the core adoption challenge.

---

## Phase 4: Dispute Period

### Scenario 7: Legitimate migration, no contest

1. `kind:1777` is published
2. Client verifies the `kind:1040` OTS proof on the referenced `kind:1776` (Bitcoin confirmation)
3. 21-day dispute period passes with no competing claims
4. Both OTS verified AND dispute period expired → clients auto-update follow lists

**Result**: Clean migration. This is the expected common case. Note: acceptance requires **both** OTS verification and dispute period expiry — neither alone is sufficient.

### Scenario 8: Attacker tries to migrate (attacker has current key)

1. Attacker compromises Chuck's secret key (pubkey A)
2. Attacker publishes `kind:1776` whitelisting attacker's pubkey X at time T₂
3. Attacker publishes `kind:1777` from pubkey X

BUT:

4. Chuck's legitimate `kind:1776` (whitelisting pubkey B) was published at time T₁ < T₂
5. Chuck (using recovery key B) publishes a competing `kind:1777`
6. Clients see two competing migrations
7. Resolution: compare OTS timestamps on the `kind:1776` events — T₁ < T₂, so pubkey B wins

**Result**: The attacker loses because they cannot produce an OTS proof earlier than the legitimate one. This is the core security property of pre-rotation + OTS.

### Scenario 9: Attacker races during dispute period

1. Attacker publishes `kind:1777` (from their whitelisted key, if they made one)
2. Real Chuck notices within 21 days
3. Chuck publishes competing `kind:1777` with earlier OTS proof
4. Clients resolve in Chuck's favor

**Result**: The 21-day window exists specifically for this — to give the real owner time to notice and respond.

### Scenario 10: Attacker creates and withholds events

1. Attacker compromises key, creates `kind:1776` + `kind:1040` + `kind:1777`
2. Attacker waits until the OTS is > 21 days old, then publishes everything at once
3. Attack: clients see a "valid" migration with old OTS that appears to have passed the dispute period

**Defense**: Clients MUST count the 21-day dispute period from when THEY FIRST SAW the `kind:1777` event, NOT from the event's `created_at` timestamp. A migration event that appears fully aged on first sight is suspicious.

### Scenario 11: Attacker publishes to limited relays

1. Attacker publishes `kind:1777` only to obscure relays
2. Some users see the migration, others don't
3. Chuck doesn't notice because it's not on his relays

**Defense**: Clients SHOULD rebroadcast any `kind:1777` they see to their own relay set. This ensures the real owner's clients will eventually see it.

---

## Phase 5: Edge Cases

### Scenario 12: Recovery key is also compromised

1. Both Chuck's identity key and recovery key are compromised
2. Attacker has the actual whitelisted recovery key

**Result**: Attacker wins. The OTS proof is for the legitimate whitelist, and the attacker holds the legitimate recovery key. Pre-rotation cannot help here. This is the SPOF of the design. Mitigation: Shamir secret sharing of the recovery key, or cold storage.

### Scenario 13: OTS proof never confirms

1. Calendar server goes down before anchoring to Bitcoin
2. OTS proof stays pending forever

**Result**: Migration can still proceed — clients can choose to accept based on signatures alone with lower confidence. The OTS proof adds assurance but the spec says "best-effort, not guaranteed." However, without OTS, dispute resolution (scenario 8) has no tiebreaker.

### Scenario 14: Chain migration (A → B → C)

1. Chuck migrates from A to B (via kind:1777)
2. Later, B publishes `kind:1776` whitelisting C
3. B migrates to C (via another kind:1777)

**Result**: Identity follows the chain A → B → C. Clients need to resolve the full chain. Each link has its own OTS proof and dispute period.

---

## Enforcement Summary

| Mechanism | Enforced by | NOT enforced by |
|---|---|---|
| Event signatures | Nostr protocol (all clients) | — |
| OTS timestamp validity | OTS library + Bitcoin blockchain | Relays |
| OTS verification before acceptance | NIP-41 clients (`tick()` requires `otsVerified`) | Relays |
| Whitelist → migration chain | NIP-41 clients | Non-NIP-41 clients, relays |
| 21-day dispute period | NIP-41 clients | Relays, non-NIP-41 clients |
| Competing migration resolution | NIP-41 clients | Relays |
| Follow list auto-update | NIP-41 clients | Relays |
| Rebroadcasting kind:1777 | NIP-41 clients (SHOULD) | Relays |

**Bottom line**: Relays are transparent. Everything depends on client adoption.

---

## What Our Prototype Demonstrates

| Scenario | Prototype coverage |
|---|---|
| 1. Happy path whitelist | `createWhitelistEvent` + `createOTSAttestation` + demo |
| 2. Multiple whitelists | `resolveCompetingMigrations` test |
| 4. Successor is a stranger | Demo: Not-Chuck publishes kind:0 and kind:1 |
| 5. Happy path migration | `verifyMigration` + demo |
| 6. Successor publishes as old identity | Demo: Not-Chuck posts as Chuck after migration |
| 8. Attacker with current key | `resolveCompetingMigrations` (earlier OTS wins) |
| 10. Withholding attack | Planned: CLI client uses first-seen timestamp |
| 12. Recovery key compromised | Test: non-whitelisted key rejected |

| Scenario | Needs CLI client |
|---|---|
| 7. Dispute period enforcement | Client tracks first-seen time, enforces 21-day (21s demo) window |
| 9. Race during dispute | Client resolves competing claims in real-time |
| 10. Withholding defense | Client uses first-seen, not created_at |
| 11. Rebroadcast defense | Client rebroadcasts kind:1777 to own relays |
| 5/6. Identity continuity | Client links pubkey B events to pubkey A identity |
