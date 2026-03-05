# Key Generation and Derivation Tradeoffs

**Project**: Krousl — Key Rotation for Nostr
**Phase**: 2 (Architectural Design)
**Date**: 2026-03-04
**Related**: `docs/design/key-rotation-architecture.md` Section 5, discussion log Topic 8

---

## 1. Context

The key rotation protocol is **agnostic to key generation method**. The protocol sees pubkeys, signatures, and pre-rotation commitments. It never sees private keys, seeds, or derivation paths. All generation methods produce the same thing: a valid secp256k1 keypair with a BIP-340 Schnorr signature.

This document analyzes the tradeoffs between generation methods to inform implementation guidance in the NIP specification (Phase 3). Nothing here changes the protocol — it's all about key management UX and security properties.

---

## 2. What the Protocol Needs

For a user with pre-rotation enabled, two keypairs are in play:

1. **Identity key**: The user's current Nostr keypair. Published, used daily.
2. **Recovery key**: Committed to in the pre-rotation event. Stored securely, used only during rotation.

After rotation, the new identity key also needs a new recovery key (the next pre-rotation commitment). So the lifecycle produces a chain:

```
identity_0 + recovery_0 → (rotation) → identity_1 + recovery_1 → (rotation) → identity_2 + recovery_2 → ...
```

The question is: how should these keys be generated?

---

## 3. Generation Methods

### 3.1 Individual Random Keys

**How**: Each key is generated independently using a cryptographically secure random number generator. This is what most Nostr clients do today (`generatePrivateKey()` or equivalent).

**What it looks like**:
```
identity_0 = random()
recovery_0 = random()    ← stored separately
identity_1 = random()    ← generated at rotation time
recovery_1 = random()    ← stored separately
```

**Strengths**:
- **Compartmentalized**: Compromising one key reveals nothing about any other key. Identity key compromise does not compromise the recovery key. Recovery key compromise does not compromise future identity keys.
- **Simple**: No derivation logic. No seed management. Each key is independent.
- **No correlated failure**: No single secret whose compromise cascades to all keys.

**Weaknesses**:
- **Backup burden**: Each key must be backed up individually. Users accumulate secrets over time.
- **No deterministic recovery**: If backups are lost, keys cannot be regenerated. There is no "12 words" recovery path.
- **Client responsibility**: The client must manage storage for multiple independent keys.

**Best for**: Users who prioritize security compartmentalization over backup convenience. Users who can manage multiple backups (e.g., password managers, hardware security modules).

### 3.2 BIP-32 Hierarchical Deterministic (HD) Keys

**How**: Derive child keys from a master seed using the BIP-32 standard. Each key gets a unique derivation path (e.g., `m/44'/1237'/0'/0/0` for identity, `m/44'/1237'/0'/1/0` for recovery).

**Relevant standard**: [BIP-32](https://github.com/bitcoin/bips/blob/master/bip-0032.mediawiki). Widely implemented in Bitcoin wallets. Uses HMAC-SHA512 to derive child keys from parent keys.

**What it looks like**:
```
seed = BIP-39 mnemonic (12 or 24 words)
identity_0 = derive(seed, "m/44'/1237'/0'/0/0")
recovery_0 = derive(seed, "m/44'/1237'/0'/1/0")
identity_1 = derive(seed, "m/44'/1237'/0'/0/1")
recovery_1 = derive(seed, "m/44'/1237'/0'/1/1")
```

**Strengths**:
- **One backup**: The seed (12/24 words) recovers all keys. Simple backup story.
- **Deterministic**: Given the seed and derivation path, any key can be regenerated.
- **Ecosystem support**: BIP-32 is widely implemented. Libraries exist in every language. Hardware wallets support it.
- **Pre-generation**: Can derive future identity and recovery keys before they're needed. Useful for planned rotation schedules.

**Weaknesses**:
- **Correlated compromise**: If the seed is compromised, ALL keys are compromised — every identity key, every recovery key, every successor. The pre-rotation security model collapses entirely.
- **Same-device risk**: If identity and recovery keys are derived from the same seed on the same device, the compartmentalization that pre-rotation provides is illusory. The recovery key is only as secure as the seed, which is only as secure as the device holding the identity key.
- **Path conventions**: No established Nostr derivation path standard exists. NIP-06 defines `m/44'/1237'/account'/0/0` for Nostr keys, but this doesn't cover recovery keys or rotation sequences.

**Critical tradeoff**: BIP-32 is **great for backup, bad for compartmentalization**. The whole point of a separate recovery key is that it's stored differently from the identity key. If both come from the same seed on the same device, one breach gets everything.

**Mitigation**: Use the seed ONLY for derivation during setup, then delete it from the device. Store the seed phrase physically (paper, metal). This gives you backup recovery without runtime exposure — but requires discipline.

**Best for**: Users who prioritize backup convenience and can securely store a seed phrase offline. Vault clients managing planned rotation schedules.

### 3.3 BIP-85 Deterministic Entropy

**How**: Use a master seed to derive independent entropy for each child application. Each derived entropy is then used as input to generate an independent key. Unlike BIP-32, child keys are cryptographically independent — knowing one child key does not reveal the master or siblings.

**Relevant standard**: [BIP-85](https://github.com/bitcoin/bips/blob/master/bip-0085.mediawiki). Less widely implemented than BIP-32 but gaining adoption.

**What it looks like**:
```
master_seed = BIP-39 mnemonic
entropy_identity_0 = BIP-85(master_seed, app=1237, index=0)
entropy_recovery_0 = BIP-85(master_seed, app=1237, index=1)
identity_0 = keygen(entropy_identity_0)
recovery_0 = keygen(entropy_recovery_0)
```

**Strengths**:
- **One backup**: Same as BIP-32 — the master seed recovers everything.
- **Child independence**: Compromising a derived key does not reveal the master seed or other derived keys. This is a significant advantage over BIP-32 for compartmentalization.
- **Application isolation**: Different applications can use different derived entropy without cross-contamination.

**Weaknesses**:
- **Master seed is still a SPOF**: If the master seed is compromised, all derived entropy (and therefore all keys) are compromised. Same correlated failure as BIP-32 at the seed level.
- **Less ecosystem support**: Fewer libraries and hardware wallets support BIP-85 compared to BIP-32.
- **Extra derivation step**: Slightly more complex than BIP-32 (derive entropy, then generate key from entropy).

**Key difference from BIP-32**: If an attacker compromises a BIP-32 child private key AND knows the derivation path, they may be able to derive sibling keys (depending on hardened vs. non-hardened derivation). With BIP-85, compromising a child key reveals nothing about the master or siblings, period. But master seed compromise is equally catastrophic for both.

**Best for**: Users who want one-seed backup with better child-key independence than BIP-32. Technically superior to BIP-32 for this use case, but ecosystem support is thinner.

### 3.4 Hash-Chain Derivation (fiatjaf's #158 Model)

**How**: Generate a seed. Derive a chain of keys by repeated hashing: `key_n = hash(key_{n-1})` or similar. The chain is generated in one direction but used in reverse — the last derived key is the first identity key, the second-to-last is its recovery key (or next identity key), etc.

**What it looks like**:
```
seed → hash → hash → hash → ... → key_N
Use: key_N first, key_{N-1} second, key_{N-2} third, ...
```

**Strengths**:
- **Elegant for rotation**: Each key in the chain is mathematically linked to its successor. The pre-rotation commitment is implicit in the hash relationship.
- **Compact**: One seed generates an entire rotation sequence. No derivation paths needed.
- **Forward security**: Knowing `key_n` does not reveal `key_{n+1}` (hash is one-way). So compromise of a later key does not expose earlier keys.

**Weaknesses**:
- **Backward insecurity**: Knowing `key_n` DOES reveal `key_{n-1}` (just hash it). Compromise of any key in the chain exposes ALL FUTURE keys. This is catastrophic — the attacker can precompute every key the user will ever rotate to.
- **Fixed chain length**: Must decide upfront how many rotations to support. Running out of chain = generating a new chain and bridging with social migration.
- **Unusual UX**: "Use keys in reverse order" is confusing and error-prone.
- **No ecosystem precedent**: No existing Nostr client uses hash-chain key generation.

**Critical problem**: The backward insecurity means this method is WORSE for rotation security than independent keys. If the attacker gets your current key, they get all your future keys. This defeats the purpose of rotation.

**Protocol note**: From the protocol's perspective, hash-chain keys look identical to any other keys. The hash relationship is not visible in events. The protocol doesn't benefit from or require this method.

**Best for**: Niche use cases where forward security (protecting past keys from future compromise) is more important than backward security. Not recommended as a general approach for Nostr key rotation.

---

## 4. Comparison Matrix

| Property | Individual | BIP-32 | BIP-85 | Hash-chain |
|---|---|---|---|---|
| **Backup** | Each key separately | One seed | One seed | One seed |
| **Compartmentalization** | Full | None (shared seed) | Partial (child independence, shared master) | None (chain reveals future keys) |
| **Seed compromise blast radius** | N/A (no seed) | All keys | All keys | All keys |
| **Child compromise blast radius** | Only that key | Potentially siblings (non-hardened) | Only that key | All future keys |
| **Ecosystem support** | Universal | Excellent (BIP-32/39/44) | Growing | None |
| **Complexity** | Minimal | Low | Medium | Medium |
| **Protocol visibility** | None | None | None | None |

---

## 5. Recommendation

### For the recovery key: individual generation preferred

The recovery key's security value comes from being **stored separately and generated independently** from the identity key. Deriving both from the same seed undermines this. If a user derives both keys, they MUST store the seed offline and delete it from the identity key's device — otherwise compartmentalization is illusory.

**Recommended default**: Generate the recovery key as an independent random keypair. Store it via a different mechanism than the identity key (paper backup, hardware device, Shamir-sharded).

### For successive identity keys: generation method doesn't matter

Each new identity key (created at rotation time) can be random, derived, or any other method. The protocol doesn't care. Client convenience should drive this choice.

### For planned rotation chains: BIP-32 or BIP-85 are useful

If a vault client wants to pre-generate a sequence of identity keys for scheduled rotations, hierarchical derivation is convenient. BIP-85 is preferred over BIP-32 for better child-key independence, but BIP-32 works if hardened derivation is used.

### Hash-chain: not recommended

The backward insecurity (current key compromise reveals all future keys) makes hash-chain derivation actively harmful for key rotation. It defeats the purpose of rotating keys.

### Summary

| Use case | Recommended method | Rationale |
|---|---|---|
| Recovery key | Individual random | Compartmentalization is the security property |
| New identity key at rotation time | Any (random is simplest) | Protocol is agnostic |
| Planned rotation sequence | BIP-32 (hardened) or BIP-85 | Convenience for vault clients |
| Backup-first users | BIP-85 from offline seed | One backup, child independence |
| Hash-chain | Not recommended | Backward insecurity defeats rotation purpose |

---

## 6. NIP Guidance (Phase 3)

The NIP specification SHOULD include a key generation section that:

1. States the protocol is generation-agnostic
2. RECOMMENDS individual random generation for recovery keys
3. Explains the backup vs. compartmentalization tradeoff for derived keys
4. WARNS against storing identity and recovery seeds on the same device
5. Does NOT mandate any specific generation method
6. Notes that hash-chain derivation has backward insecurity properties that undermine rotation

This guidance belongs in NIP-YY (Pre-rotation Commitments), not NIP-XX (Core Migration), since key generation only matters for users who set up pre-rotation.
