# FROSTR: Threshold Signing for Nostr -- Technical Research Report

*Prepared for SEC-06 Captain's Talk: Identity & Signers*

---

## 1. FROST Protocol Fundamentals

### What is FROST?

FROST -- Flexible Round-Optimized Schnorr Threshold Signatures -- is a threshold signature protocol designed by Chelsea Komlo and Ian Goldberg (2020, published at SAC 2021). It allows a group of `n` participants to collectively produce a Schnorr signature such that any `t` (threshold) of them can collaborate to sign, but fewer than `t` cannot.

The critical property: **the resulting signature is a standard BIP-340 Schnorr signature, indistinguishable from one produced by a single signer.** No relay, no client, no verifier can tell that multiple parties were involved. This is not multisig in the Bitcoin `OP_CHECKMULTISIG` sense -- it is a single signature from a single public key, produced collaboratively.

### How t-of-n Threshold Signing Works with Schnorr

Schnorr signatures have a linearity property that makes threshold schemes possible. The core idea:

1. A secret key `s` is split into `n` shares using polynomial interpolation (Shamir's Secret Sharing). Each participant `i` gets a share `s_i` such that any `t` shares can reconstruct `s`, but fewer than `t` reveal nothing.

2. The group public key `P = s * G` is computable from any `t` public share commitments without reconstructing `s`. This is the key the world sees -- your npub.

3. To sign, `t` participants each produce a **partial signature** using their share. These partial signatures are aggregated into a single valid Schnorr signature for `P`.

4. At no point during signing is the full secret key `s` reconstructed. Each participant only ever uses their own share.

```
SECRET SHARING (Shamir):

  Polynomial f(x) of degree t-1, where f(0) = s (the secret)
  Share for participant i: s_i = f(i)

  Any t points on f(x) → reconstruct f(0) = s (Lagrange interpolation)
  Fewer than t points → no information about s

GROUP PUBLIC KEY:

  P = s * G  (standard Schnorr pubkey)
  Computable from t public share commitments without knowing s
```

### Key Generation: DKG vs. Trusted Dealer

FROST supports two models for creating shares:

**Trusted Dealer (Shamir Split of Existing Key)**
- An existing secret key `s` is split into shares by a single party (the "dealer")
- The dealer sees the full key during the split
- Practical for converting an existing nsec into a FROSTR group
- **The trusted dealer problem**: someone saw the full key. If that machine was compromised, or the dealer is malicious, the entire scheme is broken from inception
- Implementation: `generate_dealer_package(threshold, total_shares)` in bifrost

```typescript
import { generate_dealer_package } from '@frostr/bifrost/lib'

// Split an existing nsec into 2-of-3 shares
const { group, shares } = generate_dealer_package(2, 3)
// group: the group credential (public info about the threshold config)
// shares: array of 3 share credentials (one per participant)
```

**Distributed Key Generation (DKG)**
- A multi-round protocol where participants collectively generate the key
- **The full secret key never exists in any single location, ever -- not even during creation**
- Each participant ends up with their share, and the group public key is computed, but no one ever held `s`
- Requires 2 rounds of communication between all participant pairs
- Only works for **new** keys -- you cannot DKG an existing nsec

The DKG is cryptographically stronger but has the obvious limitation: if you already have an npub with followers, reputation, and history, you cannot retroactively DKG it. You must use the trusted dealer model.

### Signing Rounds

FROST signing requires **two rounds** (hence "round-optimized"):

**Round 1 -- Commitment:** Each participating signer selects a random nonce pair `(d_i, e_i)` and broadcasts commitments `(D_i, E_i) = (d_i * G, e_i * G)` to the coordinator.

**Round 2 -- Signature:** The coordinator distributes all commitments. Each participant computes the group nonce `R`, the challenge `c = H(R || P || m)`, and their partial signature `z_i = d_i + (e_i * rho_i) + (lambda_i * s_i * c)` where `lambda_i` is the Lagrange coefficient. The coordinator aggregates: `z = sum(z_i)`, producing the final signature `(R, z)`.

```
SIGNING FLOW:

  Round 1 (can be pre-computed):
    Signer_1 → Coordinator: (D_1, E_1)  ← nonce commitments
    Signer_2 → Coordinator: (D_2, E_2)
    ...
    Signer_t → Coordinator: (D_t, E_t)

  Round 2:
    Coordinator → All: message m, all commitments {(D_i, E_i)}
    Signer_1 → Coordinator: z_1  ← partial signature
    Signer_2 → Coordinator: z_2
    ...
    Signer_t → Coordinator: z_t

  Aggregation:
    Coordinator computes: R = product of nonce points
                          z = z_1 + z_2 + ... + z_t
    Final signature: (R, z)  ← standard BIP-340 Schnorr signature
```

### Nonce Pre-generation

Round 1 (commitment) does not depend on the message being signed. This means nonce commitments can be **pre-generated and cached** before any signing request arrives. When a signature is needed, only Round 2 (the actual partial signatures) requires real-time interaction.

This is critical for UX: pre-generating nonces turns signing into a single round-trip in practice.

**Security warning:** Nonce reuse in FROST is catastrophic. If a signer uses the same nonce for two different messages, their secret share can be extracted. The NIP-95 spec explicitly warns: "It is essential that the remote signers keep track of the nonce commitments that they have generated and used to ensure that a malicious actor could not perform a nonce reuse attack."

---

## 2. FROSTR: FROST for Nostr

### History and Origin

The concept was first prototyped by Nick Farrow (nickfarrow) as a Rust project aiming to create "the world's first multisignature social media account." That prototype was self-described as "extremely unsafe and violently untested." It used the `schnorr_fun` library and proved the concept was viable.

The current FROSTR project was born at the TABCONF 2024 hackathon (October 2024), founded by Topher (cmdruid) -- a Bitcoin engineer known for Tapscript work -- and Austin (bitcoinplebdev), a Lightning developer from Voltage and founder of PlebDevs. It won the hackathon and received an OpenSats grant in the twelfth wave of Nostr grants to develop toward full maturity.

### Architecture and Components

The FROSTR ecosystem consists of a layered architecture across 21+ repositories:

```
FROSTR STACK:

  ┌─────────────────────────────────────────────────────┐
  │  CLIENT LAYER (user-facing applications)            │
  │                                                     │
  │  igloo-desktop    - Electron desktop signer/manager │
  │  frost2x          - Browser extension (NIP-07)      │
  │  igloo-web        - Web-based signer                │
  │  igloo-ios        - iOS (WIP)                       │
  │  igloo-android    - Android prototype (Expo RN)     │
  ├─────────────────────────────────────────────────────┤
  │  CORE LAYER (libraries)                             │
  │                                                     │
  │  igloo-core       - Key management, keyset ops      │
  │  bifrost          - Threshold signing SDK (TS)      │
  │  bifrost-rs       - Bifrost in Rust                 │
  ├─────────────────────────────────────────────────────┤
  │  SERVER LAYER                                       │
  │                                                     │
  │  igloo-server     - Self-hostable signing node      │
  │  bifrost-infra    - Infrastructure monorepo         │
  ├─────────────────────────────────────────────────────┤
  │  TRANSPORT LAYER                                    │
  │                                                     │
  │  Standard Nostr relays + E2E encrypted DMs          │
  │  (ChaCha20-Poly1305 encryption between peers)       │
  └─────────────────────────────────────────────────────┘
```

**Planned (from OpenSats grant roadmap):**
- **Heimdall** -- REST-API signing server
- **Frostbite** -- Mobile-native signer
- **Permafrost** -- Self-hostable persistent signer
- NIP-46 bridge integration
- `sign_psbt` for Bitcoin P2P protocols (coinjoins, payjoins over Nostr)
- Full security audit

### Bifrost: The Core SDK

Bifrost is the TypeScript library that implements the FROSTR threshold signing protocol. It provides:

```typescript
import { BifrostNode } from '@frostr/bifrost'
import { generate_dealer_package } from '@frostr/bifrost/lib'

// 1. Generate a 2-of-3 threshold group
const { group, shares } = generate_dealer_package(2, 3)

// 2. Create a signing node with one share
const node = new BifrostNode(group, shares[0], ['wss://relay.example.com'])

// 3. Connect to the relay network
await node.connect()

// 4. Request a threshold signature
const result = await node.req.sign('message to sign')
// result is a standard BIP-340 Schnorr signature
```

**Full API surface:**

| Method | Purpose |
|---|---|
| `node.req.sign(message)` | Request threshold signature on a message |
| `node.req.sign_batch(messages)` | Batch signing requests |
| `node.req.ecdh(pubkey)` | Collaborative ECDH shared secret derivation |
| `node.req.ecdh_batch(pubkeys)` | Batch ECDH |
| `node.req.ping(peer)` | Nonce exchange / connectivity check |
| `node.req.echo(message)` | Relay connectivity test |
| `node.req.onboard(pubkey)` | Peer onboarding |

**Event system for signing lifecycle:**

```
/sign/sender/req  → Request broadcast to threshold peers
/sign/sender/res  → Partial signature collection
/sign/sender/sig  → Final aggregated signature
/sign/sender/rej  → Rejection
/sign/sender/err  → Error

/ecdh/sender/res  → ECDH share reception
/ecdh/sender/ret  → Shared secret derivation complete
```

Bifrost uses Noble Cryptography (by Paul Miller) for underlying EC operations and implements the FROST paper's algorithms directly.

### igloo-core: Key Management Library

The `@frostr/igloo-core` package wraps bifrost with higher-level key management:

```typescript
import { IglooCore } from '@frostr/igloo-core'

const igloo = new IglooCore(['wss://relay.damus.io', 'wss://relay.primal.net'])

// Generate a keyset (trusted dealer model)
await igloo.generateKeyset(2, 3, existingSecretKey)
// Returns: { groupCredential: string, shareCredentials: string[] }

// Recover the original secret from threshold shares
const sk = await igloo.recoverSecretKey(groupCredential, [share1, share2])

// Create a signing node
await igloo.createNode(groupCredential, shareCredential)

// Convert between key formats
await igloo.convertKey(key, 'nsec' | 'hex' | 'npub')
```

### NIP-95 (PR #1400): The Protocol Specification

The NIP-95 draft by zmeyer44 proposes the on-protocol specification for FROST signing coordination. Key elements:

**Three key types:**
- **Client keypair**: A FROST share held locally, used to coordinate signing
- **Remote keypair**: A FROST share held by a remote signer (another device, a server)
- **Root user pubkey**: The actual npub the user signs as

**Kind 11100 Event -- FROST Configuration:**

The root key publishes metadata about the threshold scheme:

```json
{
  "kind": 11100,
  "pubkey": "fa984bd7dbb282f07e16e7ae87b26a2a7b9b90b7246a44771f0cf5ae58018f52",
  "content": "",
  "tags": [
    ["p", "eff37350d839ce3707332348af4549a96051bd695d3223af4aabce4993531d86", "1", "<optional signer URL>"],
    ["p", "1ce5a164bc3482a63efd010af17ea3585b4ae8fd35dc1d1cd0bd3037ba9acb51", "2"],
    ["threshold", "2"]
  ]
}
```

Each `p` tag contains: remote signer pubkey, FROST share index, and optional URL for direct connection.

**Protocol flow listed in the spec "Coming soon" section:**
- Relay-based client-to-signer communication (currently only direct HTTP)
- NIP-04 encryption for relay-based coordination
- Key rotation flow
- Key addition flow
- Dynamic signing permissions

Note: The current NIP-95 draft is explicitly described as "a very-very-rough draft" and uses direct HTTP connections rather than relay-based coordination. The actual FROSTR implementation (bifrost/igloo) has moved ahead of the NIP spec and uses relay-based E2E encrypted communication -- the spec needs updating to match the implementation.

### How a FROSTR Group Gets Created (Step by Step)

Using the trusted dealer model (existing nsec):

```
1. USER has existing nsec (e.g., from Alby, Amber, etc.)

2. KEYGEN (in igloo-desktop or via bifrost library):
   - Input: nsec, threshold t, total shares n
   - generate_dealer_package(t, n) runs Shamir split
   - Output: 1 group credential + n share credentials

3. DISTRIBUTE SHARES:
   - Each share is a string credential (encodable as QR code)
   - Share 1 → user's laptop (frost2x browser extension)
   - Share 2 → user's phone (igloo mobile, when ready)
   - Share 3 → user's server (igloo-server) or backup
   - Shares are password-encrypted (PBKDF2) for storage

4. PUBLISH CONFIG (optional, per NIP-95):
   - Root key signs kind:11100 event
   - Lists all share pubkeys + threshold
   - Published to relays so clients know this npub uses FROST

5. DESTROY ORIGINAL NSEC:
   - Once shares are distributed and verified, the original
     nsec should be destroyed
   - From this point, the key exists ONLY as shares
```

### How a FROSTR Signing Round Works (Step by Step)

```
1. TRIGGER: User clicks "Post" in a Nostr client (e.g., Primal, Amethyst)
   - Client calls window.nostr.signEvent(event) (NIP-07)
   - frost2x extension intercepts this call

2. COORDINATION (frost2x → bifrost node):
   - Extension's local BifrostNode broadcasts signing request
   - Request sent as E2E encrypted message via Nostr relays
   - Includes: event content, event id to sign, requester's share index

3. PEER RESPONSE:
   - Other online BifrostNodes (on phone, server, etc.) receive request
   - Each peer verifies the request authenticity
   - Each peer generates nonce commitment + partial signature
   - Responses sent back as E2E encrypted messages via relays

4. AGGREGATION:
   - Requesting node collects t partial signatures (including its own)
   - Aggregates into a single BIP-340 Schnorr signature
   - Signature is valid for the root pubkey (the user's npub)

5. RETURN:
   - frost2x returns the signed event to the Nostr client
   - Client publishes: standard kind:1 (or whatever) event
   - sig field contains a normal 64-byte Schnorr signature
   - Relay validates: schnorr_verify(sig, event_id, pubkey) → true
   - NO relay, NO client, NO observer can tell FROST was used
```

### Can Existing nsecs Be Converted?

Yes, using the trusted dealer model. This is the primary use case today. You take your existing nsec, run `generate_dealer_package(t, n)`, and get shares. Your npub does not change. Your followers, history, NIP-05, everything stays the same.

The trade-off: during the split, the full nsec existed in memory on one machine. If that machine was compromised at that moment, the scheme provides no protection. Best practice: perform the split on an airgapped device, verify shares work, then securely destroy the original nsec and wipe the machine.

### What Does the Signed Event Look Like?

Exactly like any other Nostr event. That is the entire point:

```json
{
  "id": "4376c65d2f232afbe9b882a35baa4f6fe8bce5c4e2ef3e95e501e5c38e0e5c39",
  "pubkey": "fa984bd7dbb282f07e16e7ae87b26a2a7b9b90b7246a44771f0cf5ae58018f52",
  "created_at": 1709856000,
  "kind": 1,
  "tags": [],
  "content": "Hello from a threshold-signed identity!",
  "sig": "a7b3c4d5e6f7...standard 64-byte BIP-340 Schnorr signature..."
}
```

No special tags. No multisig artifacts. No protocol overhead. `schnorr_verify(sig, id, pubkey)` returns true. Relays and clients require zero changes.

### Current Implementation Status (as of March 2026)

**Working today:**
- igloo-desktop: Alpha release, Electron app for Windows/macOS/Linux. Keyset creation, share distribution via QR, signing node management, event logging.
- frost2x: Chrome extension (NIP-07 compatible). Drop-in replacement for nos2x. Available on Chrome Web Store.
- bifrost: Core TypeScript library on npm (`@frostr/bifrost`). Signing, batch signing, ECDH, peer management.
- igloo-core: Key management library on npm (`@frostr/igloo-core`).
- igloo-server: Self-hostable signer with SQLite, REST/WebSocket API, Swagger docs. Deployable via Docker or Umbrel app store. Supports headless mode.
- igloo-web: Simple web-based signer.
- web-demo: Basic demo of a FROSTR node.
- bifrost-rs: Rust implementation (early).

**In development:**
- Heimdall (REST-API signing)
- Frostbite (mobile native)
- Permafrost (self-hostable persistent signer)
- NIP-46 bridge
- `sign_psbt` support
- Security audit

---

## 3. FROSTR for Identity & Signers

### How FROSTR Changes the Signing Model

Traditional Nostr signing: one secret key, one location, one point of failure. If that key is extracted (malicious app, compromised device, clipboard sniffing, social engineering), your entire identity is gone.

FROSTR signing: the secret key **does not exist** as a whole. It exists only as shares, distributed across devices. An attacker must compromise `t` devices simultaneously to reconstruct the key -- or, with FROST, they cannot even reconstruct it because partial signatures never reveal the underlying share to the coordinator.

```
TRADITIONAL MODEL:

  [nsec on phone] ←──── single point of failure
       │
       ▼
  sign event → publish

FROSTR MODEL (2-of-3):

  [share on laptop]──┐
  [share on phone]───┼──→ coordinate → aggregate → publish
  [share on server]──┘     (any 2)    (standard sig)
       │
       └── attacker needs 2 of 3 devices
```

### Agent Signing Use Case

The 2-of-3 model is especially powerful for agent signing:

```
AGENT SIGNING (2-of-3):

  Share 1: Agent process (always online, automated)
  Share 2: Hardware signer or phone (human approval)
  Share 3: Backup (cold storage, friend, safety deposit box)

  NORMAL OPERATION: Agent + Hardware = sign
  AGENT COMPROMISED: Attacker has 1 share, useless alone
  DEVICE LOST: Agent + Backup = sign (recovery)
  CATASTROPHIC: Need 2+ shares compromised simultaneously
```

This means an AI agent can hold a share and participate in signing without ever having the ability to sign unilaterally. The human retains veto power through the second share requirement. The backup share enables recovery without the agent.

### Relationship to NIP-46 (Remote Signing)

NIP-46 defines a protocol for a Nostr client to request signatures from a remote signer (e.g., Amber, nsecBunker) via encrypted Nostr events. The client never sees the nsec; the remote signer holds it and returns signed events.

FROSTR and NIP-46 are **complementary, not competing**:

- NIP-46 solves the **transport problem**: how does a client talk to a signer without exposing the key?
- FROSTR solves the **custody problem**: how do you prevent the signer itself from being a single point of failure?

The planned NIP-46 bridge in FROSTR's roadmap would allow a bifrost node to act as a NIP-46 signer backend. From the client's perspective, it is talking to a standard NIP-46 `bunker://` endpoint. Behind that endpoint, the bifrost node coordinates threshold signing with other shares before returning the signature.

```
FROSTR + NIP-46 ARCHITECTURE:

  Nostr Client (Primal, Coracle, etc.)
       │
       │  NIP-46 protocol (kind:24133 encrypted requests)
       ▼
  Bifrost NIP-46 Bridge (looks like a normal bunker)
       │
       │  FROSTR protocol (E2E encrypted via relays)
       ▼
  Other BifrostNodes (phone, server, etc.)
       │
       ▼
  Aggregate → return signature via NIP-46
```

frost2x already provides NIP-07 compatibility (the browser extension signing interface). The signing is transparent -- websites that support `window.nostr.signEvent()` work without modification.

### UX: Do All Signers Need to Be Online?

**Only `t` of them.** In a 2-of-3 setup, only 2 signers need to be online simultaneously for a signing round. The third can be offline (backup, cold storage, powered-off device).

With nonce pre-generation, the interaction is fast -- a single round-trip over Nostr relays once nonces are cached. In practice, for a 2-of-3 setup where your laptop and phone are both online, signing latency is roughly the relay round-trip time (sub-second on good relays).

For igloo-server (always-on signing node), one share is permanently available. The user only needs their personal device to be the second signer. This mimics the UX of a standard remote signer but with the security properties of threshold custody.

### "Your Phone + Your Laptop + Your Backup" Model

The most practical individual setup:

```
PERSONAL FROSTR SETUP (2-of-3):

  ┌──────────────┐   ┌──────────────┐   ┌──────────────┐
  │   LAPTOP     │   │    PHONE     │   │   BACKUP     │
  │  frost2x     │   │  igloo-ios   │   │  igloo-server│
  │  (browser    │   │  (mobile     │   │  (self-hosted│
  │   extension) │   │   app)       │   │   or friend) │
  │              │   │              │   │              │
  │  Share 1     │   │  Share 2     │   │  Share 3     │
  └──────┬───────┘   └──────┬───────┘   └──────┬───────┘
         │                  │                   │
         └──────────┬───────┘                   │
                    │                           │
              NORMAL SIGNING              RECOVERY MODE
           (laptop + phone)          (either device + backup)
```

- **Normal signing**: laptop (frost2x) + phone (igloo mobile). You approve on both devices, signature is produced. Like 2FA but at the cryptographic level.
- **Lost phone**: laptop + backup server. Recover your phone, provision a new share.
- **Lost laptop**: phone + backup. Get a new laptop, provision a new share.
- **Both lost**: You still have the backup, but you need 2-of-3. This is where share refresh and re-keying come in (see Section 4).

### Team/Org Signing: Multiple Humans, One npub

FROSTR naturally supports organizational use:

```
ORG SIGNING (3-of-5):

  Share 1: Alice (CEO)
  Share 2: Bob (CTO)
  Share 3: Carol (Community)
  Share 4: Dave (Ops)
  Share 5: Eve (Legal -- cold backup)

  Any 3 of 5 must agree to sign a post from @CompanyNpub
  No single person can post unilaterally
  If one person leaves, re-key with remaining 4 + new member
```

This is something NIP-46 cannot do on its own -- NIP-46 delegates to a single signer. FROSTR enables genuine multi-party control over a single identity.

---

## 4. FROSTR for Key Rotation -- The Critical Analysis

### FROST Share Refresh / Proactive Secret Sharing

This is the most consequential feature of FROST for Nostr identity. The protocol supports **share refresh**: updating all shares such that old shares become useless, **without changing the underlying secret key or public key.**

Here is how it works mathematically:

```
SHARE REFRESH (Proactive Secret Sharing):

SETUP: secret s, polynomial f(x) of degree t-1 where f(0) = s
       shares: s_1 = f(1), s_2 = f(2), ..., s_n = f(n)

REFRESH:
  1. Generate a NEW polynomial g(x) of degree t-1
     with g(0) = 0 (constant term is ZERO)

  2. Compute update values: delta_i = g(i) for each participant i

  3. Each participant updates their share:
     s_i' = s_i + delta_i

NEW STATE:
  - New shares s_1', s_2', ..., s_n' define a NEW polynomial h(x)
  - h(x) = f(x) + g(x)
  - h(0) = f(0) + g(0) = s + 0 = s  ← SECRET UNCHANGED
  - But any subset of old shares {s_i} cannot combine with
    new shares {s_j'} to reconstruct s
  - Old shares are CRYPTOGRAPHICALLY USELESS after refresh

PUBLIC KEY: P = s * G  ← UNCHANGED. Same npub forever.
```

**The zero-constant-term trick is the key insight.** By adding a polynomial that evaluates to zero at x=0, you change all the shares without changing the secret. The new shares interpolate to the same secret, but they lie on a different polynomial, making old shares incompatible.

### What This Means for Nostr Identity

This is a fundamentally different model of "key rotation" than any NIP-41 proposal:

| Property | NIP-41 Approaches | FROSTR Share Refresh |
|---|---|---|
| Public key changes? | Yes (new npub) | **No (same npub forever)** |
| Followers need to migrate? | Yes | **No** |
| History attribution breaks? | Yes (or needs linking events) | **No** |
| NIP-05 needs updating? | Yes | **No** |
| Old key can still sign? | Yes (until invalidated) | Old **shares** become useless |
| Requires protocol changes? | Yes (new event kinds, client support) | **No (transparent to relays/clients)** |

With FROSTR share refresh, a user can periodically rotate their shares -- say, every month -- and any share that was compromised in the previous period becomes worthless. The attacker's window is limited to the current refresh period, and they must compromise `t` shares within a single period.

### How Share Refresh Compares to NIP-41 Approaches

**FROSTR vs. #158 (fiatjaf's hash chain):**
- #158 pre-generates 255 keys from a seed. On compromise, you move to the next key. New npub each time. FROSTR refreshes shares behind the same npub.
- #158 works only for new keys. FROSTR works for existing keys (via trusted dealer).
- They could combine: use FROSTR for daily share rotation, keep #158 as a catastrophic fallback that proves succession to a new npub if all shares are compromised.

**FROSTR vs. #829 (pablof7z's OTS whitelist):**
- #829 whitelists a backup key anchored to Bitcoin via OTS. On compromise, the backup key takes over with a 60-day dispute window. FROSTR has no waiting period.
- FROSTR prevents compromise in the first place; #829 recovers after compromise.

**FROSTR vs. #1056 (vitorpamplona's social recovery):**
- #1056 uses web-of-trust propagation: friends verify migration out-of-band. FROSTR is cryptographic, not social.
- Interesting combination: FROSTR shares distributed to friends = social recovery built into the signing model. Your friends each hold a share. If you lose your devices, your friends can help you reconstruct or refresh.

**FROSTR vs. #2137 (staab's migration key + Shamir):**
- #2137 already uses Shamir sharding for the migration key distributed to friends. FROSTR uses Shamir (with FROST on top) for the actual signing key.
- They could combine: FROSTR for daily signing resilience, #2137's migration key as a catastrophic fallback. The migration key itself could even be FROSTR-sharded.

### Threshold Breach: When FROSTR Cannot Help

If an attacker compromises `t` or more shares within a single refresh period, they can reconstruct the full secret key. At that point:

- FROSTR cannot help -- the attacker has the key
- The attacker can sign as the user
- Share refresh is meaningless because the attacker knows `s`
- **This is where NIP-41 becomes the necessary fallback**

This is why FROSTR and NIP-41 are complementary, not competing. FROSTR is the first line of defense (prevent compromise). NIP-41 is the second line (recover after compromise).

```
DEFENSE IN DEPTH:

  Layer 1: FROSTR threshold signing
           → prevents single-device compromise from being fatal
           → share refresh limits the window of vulnerability

  Layer 2: NIP-41 key migration (any variant)
           → if attacker gets t shares and reconstructs the key
           → migrate to a new npub with provable succession
           → FROSTR cannot save you here; NIP-41 can

  Layer 3: Social recovery (#1056)
           → if all cryptographic mechanisms fail
           → your friends verify the new you out-of-band
```

### Combined Architectures: FROSTR + NIP-41

**FROSTR + #158 (hash chain fallback):**

```
SETUP:
  - Generate keys via #158 hash chain (256 pre-committed keys)
  - Take the CURRENT key (the one you're using as your npub)
  - Split it into FROSTR shares (2-of-3)
  - Daily use: sign via FROSTR threshold
  - Monthly: refresh FROSTR shares

ON COMPROMISE (< t shares):
  - Share refresh invalidates the compromised share
  - No visible change to anyone

ON CATASTROPHIC COMPROMISE (>= t shares, key reconstructed):
  - Invoke #158: publish kind:13 invalidation event
  - Move to next key in the hash chain
  - Split NEW key into FROSTR shares
  - Followers follow the new npub (verified by hash chain math)
```

**FROSTR + #2137 (migration key fallback):**

```
SETUP:
  - Existing npub, split into FROSTR shares (2-of-3)
  - Separately, create a migration key per #2137
  - Shamir-shard the migration key to friends (kind:362)
  - Daily use: sign via FROSTR threshold

ON CATASTROPHIC COMPROMISE:
  - Contact friends, recover migration key shards
  - Generate fresh successor key
  - Publish kind:361 migration event
  - Split NEW key into FROSTR shares
  - Old identity is linked to new via #2137 verification
```

**FROSTR + #1056 (social recovery as share distribution):**

```
SETUP:
  - Existing npub, split into FROSTR shares (3-of-5)
  - Share 1: your laptop
  - Share 2: your phone
  - Share 3: Friend A
  - Share 4: Friend B
  - Share 5: Backup (cold)

NORMAL: laptop + phone = sign (2 of 3 needed, you have 2)
  Wait -- that's not right with 3-of-5. You need 3.

REVISED (2-of-3 for daily, with social backup shares):
  - Share 1: your laptop
  - Share 2: your phone
  - Share 3: your server

  Plus separately, share the GROUP CREDENTIAL + any ONE share
  with trusted friends as emergency recovery material.

  Better: use a 2-of-3 for daily signing,
  and a SEPARATE 3-of-5 Shamir shard of the FULL nsec
  (or migration key) distributed to friends as catastrophic backup.
```

### Is a Standalone FROSTR-Based Key Rotation Proposal Possible?

Yes, and it would look something like this:

```
PROPOSAL: NIP-XX — FROSTR Share Refresh Protocol

New event kind for share refresh coordination:
  kind: XXXXX (e.g., kind:11101)

REFRESH FLOW:
  1. Any threshold group member initiates refresh
  2. kind:11101 event broadcast with refresh epoch number
  3. Each participant generates zero-polynomial update values
  4. Update values exchanged via E2E encrypted DMs
  5. Each participant computes new share: s_i' = s_i + delta_i
  6. Participants confirm new shares via verification round
  7. Old shares are destroyed

VERIFICATION:
  - Each participant publishes a commitment to their new share
  - Other participants verify the commitments are consistent
    (i.e., they all lie on a polynomial of degree t-1 with
    the same constant term as the original)

PROPERTIES:
  - No npub change
  - No relay/client changes needed
  - No on-chain interaction
  - Transparent to the rest of the network
  - Old shares become cryptographically useless
```

The beauty of this approach is that it requires **zero changes** to relays or clients. The refresh protocol is entirely between the FROSTR participants, communicated over standard Nostr events. The rest of the network never knows it happened.

### The Dynamic-FROST Paper (2025)

Published in April 2025 in the Journal of Mathematical Cryptology by Cimatti, De Sclavis, Galano, Giammusso, Iezzi, Muci, Nardelli, and Pedicini:

**Dynamic-FROST (D-FROST)** combines FROST with CHURP (a dynamic proactive secret sharing scheme) to create the first Schnorr threshold signature scheme that supports:

1. **Changing committee membership** -- add or remove participants without a trusted third party
2. **Changing the threshold** -- adjust `t` (e.g., go from 2-of-3 to 3-of-5) without re-keying
3. **Proactive share refresh** -- update shares periodically while keeping the same group key
4. All without revealing the secret or requiring a trusted dealer

Security proof: Existential Unforgeability under Chosen-Message Attack (EU-CMA).

For Nostr, Dynamic-FROST would enable:
- Adding a new device to your signing group without regenerating everything
- Removing a compromised device and adjusting the threshold
- Upgrading security (2-of-3 to 3-of-5) as your identity becomes more valuable
- All while keeping the same npub

This is the academic foundation for the features FROSTR would need to become a complete identity management solution. As of early 2026, Dynamic-FROST has not been implemented in FROSTR, but the roadmap aligns with these capabilities.

---

## 5. Trade-offs and Limitations

### Complexity vs. NIP-41 Approaches

FROSTR is significantly more complex to implement and operate than any NIP-41 proposal:

- NIP-41 (#1056, social recovery) requires: one event kind, social verification. A weekend project.
- NIP-41 (#158, hash chain) requires: BIP-32 derivation + one event kind. A focused week.
- FROSTR requires: Shamir secret sharing, FROST polynomial math, nonce management, relay-based P2P coordination, E2E encryption, share storage, multiple signing devices running simultaneously.

The FROSTR ecosystem already has 21+ repositories. That is an indicator of both ambition and complexity.

### Online Requirements

At least `t` signers must be online and reachable via Nostr relays during any signing operation. For a 2-of-3 setup with an always-on igloo-server, this means only the user's device needs to be online. But if the server goes down, the user needs both their remaining devices.

This is a different UX model from NIP-46 where a single bunker handles everything. FROSTR trades convenience for security.

### The Trusted Dealer Problem

The most practical FROSTR use case today -- splitting an existing nsec -- requires the trusted dealer model. During the split:

1. The full nsec exists in memory on the dealer machine
2. If that machine is compromised (before, during, or shortly after), the attacker has the full key
3. The entire threshold scheme is then security theater

Mitigations:
- Perform the split on an airgapped device
- Use a fresh, verified OS (Tails, etc.)
- Verify shares work before destroying the original
- Wipe the dealer machine after

DKG eliminates this problem entirely, but only works for **new keys**. For the vast majority of existing Nostr users with established identities, the trusted dealer is the only option.

### DKG Only Works for New Keys

If you have an existing npub with 10,000 followers, years of history, a NIP-05 domain, and zap receipts tied to it -- you cannot DKG that key. DKG creates a new key. You would have to start over or migrate (which brings you back to the NIP-41 problem).

The irony: the users who most need FROSTR (high-value, long-lived identities) are precisely the users who cannot use the strongest key generation model.

### Nonce Management Complexity

Nonce reuse in FROST is catastrophic -- it reveals the signer's secret share. Each signer must:
- Generate fresh nonces for each signing session
- Never reuse a nonce across sessions
- Track all nonce commitments to prevent replays
- Handle the case where a signing session is aborted (nonces must still be considered "used")

In practice, bifrost handles this internally, but it adds a class of bugs that single-key signing simply does not have. A bug in nonce management could silently compromise a share.

### Device Loss and Re-keying

If a signer device is permanently lost (not just offline, but gone -- dropped in a lake, seized, destroyed):

- The lost share must be considered potentially compromised
- You should refresh all remaining shares (proactive refresh)
- You may need to provision a new device with a new share
- If you've lost enough shares that you're below threshold, you're locked out

With FROST share repair (supported in the spec but not yet in FROSTR's implementation), existing participants can collectively generate a replacement share for a new device without reconstructing the secret. This requires `t` honest participants to cooperate.

---

## 6. Summary: How FROSTR Fits the Landscape

### The Two-Layer Model

FROSTR and NIP-41 address the identity problem from opposite directions:

```
FROSTR: PREVENTIVE
  - Distributes trust across multiple devices/parties
  - No single point of failure
  - Share refresh keeps the same npub forever
  - Works BEFORE compromise happens
  - Transparent to relays and clients

NIP-41: REACTIVE
  - Provides migration paths after compromise
  - Changes the public key (new npub)
  - Requires protocol support (new event kinds, client awareness)
  - Works AFTER compromise happens
  - Visible to the network (followers must update)
```

They are complementary, not competing. The strongest architecture uses both:

```
THE COMPLETE IDENTITY RESILIENCE STACK:

  ┌───────────────────────────────────────────────────┐
  │  Layer 0: Good key hygiene                        │
  │  (hardware signers, NIP-07, no clipboard nsecs)   │
  ├───────────────────────────────────────────────────┤
  │  Layer 1: FROSTR threshold signing                │
  │  (2-of-3 shares, periodic refresh)                │
  │  → prevents compromise from being fatal           │
  ├───────────────────────────────────────────────────┤
  │  Layer 2: NIP-41 migration (any variant)          │
  │  (pre-committed chain, migration key, social)     │
  │  → recovers identity if FROSTR is breached        │
  ├───────────────────────────────────────────────────┤
  │  Layer 3: Social verification (#1056)             │
  │  (friends verify, web-of-trust propagation)       │
  │  → last resort when all crypto fails              │
  └───────────────────────────────────────────────────┘
```

### What Builders Should Know

1. **FROSTR works today.** igloo-desktop and frost2x are alpha but functional. Bifrost is on npm. You can split a key and sign events right now.

2. **It is transparent.** No relay changes, no client changes, no NIP adoption required for basic threshold signing. The signed events are standard BIP-340.

3. **Share refresh is the killer feature for identity**, but it is not yet implemented in FROSTR. The FROST spec supports it. The Dynamic-FROST paper extends it. FROSTR's roadmap includes it. Someone needs to build it.

4. **The NIP-95 spec is stale.** The actual implementation (bifrost) has moved ahead of the NIP. The spec uses direct HTTP; the implementation uses relay-based E2E encrypted coordination. The spec needs a rewrite to match reality.

5. **NIP-46 bridge is the UX unlock.** Once bifrost can sit behind a NIP-46 `bunker://` endpoint, any NIP-46-compatible client gets FROSTR for free. This is the path to adoption without requiring every client to integrate frost2x.

6. **DKG for new keys, trusted dealer for existing.** Accept this trade-off. For new identities (agents, bots, org accounts), use DKG -- never let the full key exist. For existing identities, use trusted dealer with extreme care.

7. **FROSTR does not replace NIP-41.** It makes NIP-41 less likely to be needed (fewer compromises) and less urgent (share refresh buys time). But when a threshold breach happens, NIP-41 is the only recovery path. Build both.

### Key Resources

- FROSTR-ORG GitHub: https://github.com/FROSTR-ORG
- Bifrost SDK: `npm install @frostr/bifrost`
- igloo-core: `npm install @frostr/igloo-core`
- NIP-95 PR: https://github.com/nostr-protocol/nips/pull/1400
- FROST paper (Komlo & Goldberg): https://eprint.iacr.org/2020/852
- Dynamic-FROST paper: https://eprint.iacr.org/2024/896
- ZF FROST Book: https://frost.zfnd.org/frost.html
- Blockchain Commons FROST: https://developer.blockchaincommons.com/frost/
- Bitcoin Magazine article: https://bitcoinmagazine.com/business/no-password-reset-how-frostr-saves-your-nostr-identity
- nobsbitcoin coverage: https://www.nobsbitcoin.com/frostr-turn-your-nsec-into-rotatable-multisig/
- OpenSats grant announcement: https://opensats.org/blog/twelfth-wave-of-nostr-grants
