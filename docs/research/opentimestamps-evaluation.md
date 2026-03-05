# OpenTimestamps Evaluation: Relevance to Nostr Key Rotation

## Methodology

This evaluation is based on direct analysis of the following primary sources:

- **Peter Todd (2016)**: "OpenTimestamps: Scalable, Trust-Minimized, Distributed Timestamping with Bitcoin," https://petertodd.org/2016/opentimestamps-announcement
- **Peter Todd (2025)**: "OpenTimestamps and Knots/OCEAN," https://petertodd.org/2025/opentimestamps-and-knots-ocean
- **Peter Todd (2024-09-09)**: Tweet on DoS vulnerability, https://x.com/peterktodd/status/1833271833627439397
- **OpenTimestamps calendar server source**: https://github.com/opentimestamps/opentimestamps-server (README, inspected 2026-03-04)
- **OpenTimestamps official site**: https://opentimestamps.org/ (inspected 2026-03-04)
- **DGI.io OTS guide**: https://dgi.io/ots/ (inspected 2026-03-04)
- **NIP-03**: OpenTimestamps Attestations for Events, https://github.com/nostr-protocol/nips/blob/master/03.md
- **NIP-41 PRs #829, #1032, #2137**: Comment threads referencing OTS (inspected 2026-03-04)

---

## 1. What OpenTimestamps Is

OpenTimestamps (OTS) is a protocol and infrastructure for proving that data existed before a specific point in time. It anchors cryptographic commitments to the Bitcoin blockchain, leveraging Bitcoin's proof-of-work as an unforgeable clock.

**What OTS proves**: Data D existed before time T (the block's `nTime`).

**What OTS does NOT prove**: Authorship, authenticity, accuracy, or intent. An attacker with access to the same data can create their own timestamp.

---

## 2. How It Works

### 2.1 Protocol Flow

```
User's document
    │
    ▼
[1] SHA256 hash locally (document never leaves client)
    │
    ▼
[2] Concatenate random 128-bit nonce, re-hash (privacy: calendar never sees original hash)
    │
    ▼
[3] Submit nonced hash to calendar server(s)
    │                                          ┌──────────────────────┐
    ▼                                          │  Calendar Server     │
[4] Server returns incomplete proof            │                      │
    (.ots file with pending attestation)       │  Collects hashes     │
    │                                          │  over ~hours         │
    │                                          │  Builds Merkle tree  │
    │                                          │  Commits root to     │
    │                                          │  Bitcoin tx          │
    ▼                                          └──────────────────────┘
[5] After Bitcoin confirmation (~1-6 hours):
    Upgrade .ots file → complete proof
    │
    ▼
[6] Complete proof = chain of commitment operations:
    hash → append → hash → append → ... → Bitcoin block header merkleroot
```

### 2.2 Merkle Tree Aggregation

The central scalability mechanism. Rather than one Bitcoin transaction per timestamp:

1. Calendar server accumulates thousands of submitted hashes over a period (typically hours).
2. Hashes are arranged as leaves of a binary Merkle tree.
3. Each parent node = `hash(left_child || right_child)`.
4. Only the **root** is embedded in a single Bitcoin transaction.
5. Every leaf inherits the timestamp of the block containing that transaction.

This process can be nested: Merkle trees of Merkle trees. Todd (2016) claims "an unlimited number of messages can be timestamped every second."

**Throughput**: Calendar servers produce at most one transaction per Bitcoin block (~144/day). A single block could theoretically contain 6,500+ OTS transactions (Todd, 2025). Current OTS usage is an "extremely small percentage of total Bitcoin blockchain capacity."

### 2.3 Proof Format

A complete OTS proof is a deterministic list of commitment operations:

```
operation_1(message) → intermediate_1
operation_2(intermediate_1) → intermediate_2
...
operation_n(intermediate_{n-1}) → bitcoin_block_merkleroot
```

Operations include: `sha256`, `ripemd160`, `append(bytes)`, `prepend(bytes)`.

The proof forms a **tree** (not a list), because proofs can branch to multiple attestations (e.g., two calendar servers). This provides redundancy.

### 2.4 Verification

Verification requires only:
1. The original document
2. The .ots proof file
3. A Bitcoin block header (from any Bitcoin node or block explorer)

No calendar server interaction needed. Proofs are **self-validating**.

---

## 3. Architecture & Trust Model

### 3.1 Components

| Component | Role | Trust Required |
|-----------|------|----------------|
| **Client** | Hashes document, submits to calendar, stores/upgrades proof | Fully local, trusted |
| **Calendar server** | Aggregates hashes, creates Bitcoin transactions, serves proofs | Minimal — can only go offline, cannot fake timestamps |
| **Bitcoin network** | Provides immutable, timestamped proof-of-work chain | Bitcoin consensus security |
| **Block explorer** (optional) | Alternative to running own node for verification | Trusted third party if used |

### 3.2 Calendar Servers

There are ~4 public calendar servers, all operated by Peter Todd or close associates:
- `alice.btc.calendar.opentimestamps.org`
- `bob.btc.calendar.opentimestamps.org`
- `finney.calendar.eternitywall.com`
- `catallaxy.calendar.eternitywall.com`

Key properties:
- **Permissionless**: No registration, no API keys, free to use.
- **Not designed for direct public exposure**: Must be behind a reverse proxy (nginx). The `otsd` daemon binds to localhost by default.
- **HMAC key**: Each server has a secret HMAC key for "last-ditch calendar recovery from untrusted sources" (README).
- **Exclusive wallet**: The Bitcoin wallet must not be shared with other uses.

### 3.3 Trust Properties

**What the calendar server CANNOT do**:
- Forge a timestamp (only Bitcoin does the timestamping)
- Learn your document content (only a nonced hash is submitted)
- Selectively invalidate proofs (complete proofs don't need the calendar)

**What the calendar server CAN do**:
- Go offline → no new timestamps, no proof upgrades
- Refuse to include your hash → you don't get a timestamp from that server
- Lose its data → incomplete proofs cannot be upgraded

### 3.4 Self-Hosting

Anyone can run their own calendar server. Requirements:
- Bitcoin node (pruned is fine, v24.0+ known to work)
- Funded Bitcoin wallet (for transaction fees)
- Python dependencies
- Reverse proxy for public exposure

This is a meaningful operational burden: running a Bitcoin node, keeping a wallet funded, maintaining infrastructure.

---

## 4. Attack Surface

### 4.1 Calendar Server DoS (Critical, Acknowledged by Creator)

**Source**: Peter Todd, 2024-09-09 (tweet):
> "It would be quite easy for a bad actor to DoS attack OpenTimestamps out of existence because I simply can't throw servers at the problem: the backend code just doesn't scale."

**Attack vector**: Flood calendar servers with garbage hash submissions. The servers are:
- Free, unauthenticated, permissionless
- Small in number (~4 public servers)
- Operated by essentially one person with limited funding
- Required to store every commitment and eventually aggregate into Merkle trees

**Impact**: No new timestamps can be created. Existing complete proofs remain valid. Incomplete proofs (pending attestations) cannot be upgraded until servers recover.

**Severity for Nostr key rotation**: HIGH. If an attacker compromises a Nostr key and simultaneously DoS-es OTS calendar servers, the legitimate owner cannot create a timestamped pre-rotation commitment to contest the attacker's migration claim. The attack window is bounded by how long the DoS can be sustained.

### 4.2 Garbageman Attack (Transaction-Level)

**Source**: Todd (2025).

**Attack vector**: Adversary monitors Bitcoin mempool for OTS calendar transactions, identifies them, and floods the nodes relaying them to force them offline.

**Mitigations** (Todd, 2025):
- Direct submission to miners (bypassing mempool visibility)
- Non-public Bitcoin node deployment
- Transaction format changes (making OTS transactions indistinguishable)
- Multiple fallback commitment methods (multisig, P2WSH, cryptographic hiding)

**Todd's assessment**: "This attack would fail against an actively maintained system."

### 4.3 Race Condition Attack (Nostr-Specific)

**Scenario**: Attacker compromises a Nostr private key. Before the legitimate owner reacts:

1. Attacker publishes a pre-rotation event (`kind:1776`) pointing to attacker's recovery key
2. Attacker OTS-timestamps it immediately
3. Attacker now has a valid, timestamped claim to be the legitimate successor

**Why this works**: OTS proves temporal ordering, but an attacker who moves first gets the earlier timestamp. The legitimate owner's pre-rotation event (if any) must have been created and timestamped *before* the compromise.

**Mitigations in NIP-41 proposals**:
- **PR #829**: 60-day waiting period. Earliest valid `kind:1776` wins among competing claims.
- **PR #1056**: Social verification — trusted contacts vouch for real owner.
- **Krousl architecture**: Pre-rotation commitment *before* compromise + OTS timestamp. The attacker cannot backdate a commitment to before the legitimate one.

**Key insight**: OTS only helps if you timestamp your pre-rotation event **before compromise occurs**. Post-compromise, OTS is a race that favors the attacker (who has the key and may be faster to act). This is the fundamental argument for pre-rotation: set up your recovery key while your key is still secure.

### 4.4 Selective Proof Suppression

**Attack vector**: An entity controlling relays or calendar mirrors withholds proof files, making timestamps inaccessible.

**Mitigation**: In Nostr's context, OTS proofs are published as `kind:1040` events (NIP-03). Multiple relays store them. Proof suppression requires controlling all relays a client queries.

### 4.5 Eclipse Attack on Verification

**Attack vector**: If verifying via a public block explorer (not your own node), the explorer could lie about block contents.

**Mitigation**: Run your own Bitcoin node. For Nostr clients, this is an unrealistic requirement for most users. Querying multiple independent block explorers reduces risk.

### 4.6 Calendar Data Loss

**Attack vector**: Calendar server loses its database. Incomplete proofs (pending attestations pointing to that calendar) become permanently unupgradeable.

**Mitigation**:
- Default client submits to 2 calendars simultaneously (redundant proof paths)
- Calendar data is small (~3 GB/year) and could be mirrored via IPFS/Freenet (proposed but not widely deployed)
- Complete proofs are unaffected (self-validating, no calendar needed)

---

## 5. What OTS Does NOT Protect Against

| Threat | OTS Protection |
|--------|---------------|
| Key compromise (post-facto) | None — attacker with key can create new OTS-timestamped events |
| Authorship disputes | None — OTS proves existence, not authorship |
| Backdated claims | YES — the core value. Cannot create a proof older than the Bitcoin block it's anchored to |
| Calendar server compromise | Partial — cannot forge timestamps, but can deny service |
| Bitcoin 51% attack | Vulnerable — but this threatens all Bitcoin-dependent systems equally |

---

## 6. OTS in NIP-41 Proposals: Usage Patterns

### 6.1 Proposals That Depend on OTS

| Proposal | OTS Role | Mandatory? |
|----------|----------|------------|
| **PR #829** (pablof7z) | Anchors `kind:1776` whitelist and `kind:1777` migration events. Earliest OTS proof wins competing claims. | YES — "MUST be opentimestamped" |
| **PR #1032** (gzuuus) | Timestamps `kind:1775` and `kind:1777`. Not needed when master key is used (master key is its own authority). | Conditional — required for "simple identities" without master key |
| **PR #2137** (staab) | Combines OTS with social recovery and migration keys. | YES — part of the multi-factor verification |

### 6.2 Proposals That Do NOT Depend on OTS

| Proposal | Alternative Mechanism |
|----------|----------------------|
| **PR #158** (fiatjaf) | Pre-committed key chain (hash chain). Temporal ordering is implicit in the chain structure. |
| **PR #1056** (vitorpamplona) | Social recovery via Web of Trust. Trusted contacts arbitrate disputes. |

### 6.3 Design Concern from NIP-41 Discussions

jb55 (PR #829, 2023-10-19) expressed concern about "tying core protocol features to Bitcoin." This is a legitimate dependency concern: Nostr is protocol-agnostic, and requiring Bitcoin infrastructure for a core identity feature creates a cross-protocol dependency.

---

## 7. Implications for Krousl Architecture

### 7.1 OTS Should Be Optional, Not Mandatory

**Rationale**:
1. Calendar server infrastructure is fragile (acknowledged by creator).
2. Requiring Bitcoin infrastructure for Nostr identity creates unwanted coupling.
3. Many users will not set up pre-rotation in advance anyway.
4. Social verification provides a fallback that doesn't depend on external infrastructure.

**Current krousl position** (from key-rotation-architecture.md): OTS is optional but recommended ("SHOULD be OTS-timestamped"). This is the correct design choice.

### 7.2 OTS Provides a Confidence Gradient, Not a Binary

A migration with a pre-rotation commitment + OTS timestamp should be treated with higher confidence than one without, but both should be possible:

| Evidence | Confidence Level |
|----------|-----------------|
| Migration event only (no pre-rotation, no OTS) | LOW — could be attacker |
| Pre-rotation commitment, no OTS | MEDIUM — commitment existed, but timestamp is relay-attested only |
| Pre-rotation commitment + OTS | HIGH — cryptographic proof of temporal priority |
| Pre-rotation + OTS + social vouching | HIGHEST — layered evidence |

### 7.3 Alternative Timestamp Mechanisms

If OTS is unavailable, weaker alternatives exist:

| Mechanism | Strength | Trust Assumption |
|-----------|----------|------------------|
| OTS (Bitcoin-anchored) | Strong — proof-of-work backed, unforgeable | Bitcoin consensus |
| Relay-attested `created_at` | Weak — relays can collude or be compromised | Trust in relay operators |
| Multiple relay consensus | Moderate — harder to compromise many relays | Majority-honest relays |
| Self-hosted OTS calendar | Strong — same as OTS, but operational burden on user | Own Bitcoin node |
| Hash chain (PR #158 style) | Strong for ordering within the chain, but no absolute time anchor | Initial chain publication |

No alternative matches OTS's combination of strength and permissionlessness. The gap between OTS and relay timestamps is significant. This is an unresolved design tension.

### 7.4 Operational Recommendations for Nostr Clients

1. **Timestamp pre-rotation events at setup time** — not at migration time. The value of OTS is proving the commitment existed *before* compromise.
2. **Submit to multiple calendar servers** — the default client behavior (2 servers) provides redundancy.
3. **Store complete proofs on multiple relays** — publish as NIP-03 `kind:1040` events.
4. **Upgrade pending proofs promptly** — don't leave proofs in pending state. Upgrade after Bitcoin confirmation and republish.
5. **Degrade gracefully** — if OTS is unavailable, proceed with migration at lower confidence. Don't block the user.

---

## 8. Open Questions

1. **Calendar server sustainability**: With Peter Todd's OpenSats grant rejected (2024), who funds calendar server operation long-term? Is this a single point of organizational failure?

2. **Nostr-native calendar servers**: Could Nostr relay operators also run OTS calendar servers, creating a more distributed infrastructure? The operational cost (~3 GB/year storage + Bitcoin node + funded wallet) is non-trivial but feasible for established relay operators.

3. **NIP-03 adoption**: How widely do Nostr clients actually implement NIP-03? If verification is rare, the security benefit of OTS is theoretical rather than practical.

4. **Proof upgrade UX**: Users must upgrade pending proofs after Bitcoin confirmation. If the client doesn't automate this, proofs may remain incomplete and useless. Key rotation clients must handle this lifecycle automatically.

5. **OTS-independent temporal ordering**: Is there a mechanism that provides stronger-than-relay timestamps without Bitcoin dependency? This remains the key unsolved design question from phase 2.
