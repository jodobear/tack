# FROSTR Evaluation: Relevance to the Nostr Key Rotation Problem

## Methodology

This evaluation is based on direct analysis of the following primary sources:

- **FROST paper**: Komlo & Goldberg (2020), "FROST: Flexible Round-Optimized Schnorr Threshold Signatures," eprint 2020/852, published at SAC 2020 (Springer LNCS 12804).
- **ZF FROST specification**: frost.zfnd.org -- the Zcash Foundation's FROST reference.
- **Dynamic-FROST**: Cimatti et al. (2025), "Dynamic-FROST: Schnorr Threshold Signatures with a Flexible Committee," eprint 2024/896.
- **Herzberg et al. (1995)**: "Proactive Secret Sharing, or: How to Cope With Perpetual Leakage," CRYPTO 1995.
- **NIP-95 PR #1400**: Full body, diff, issue comments, and review comments (fetched 2026-03-04).
- **FROSTR-ORG repositories**: Full organization listing plus bifrost package.json and source tree (fetched 2026-03-04).

The file `docs/references/frostr-research.md` (produced by a prior agent) was consulted as a secondary reference. Where it makes claims about implementation status or cryptographic properties, those claims were checked against the primary sources. Discrepancies are noted.

---

## 1. What FROST/FROSTR Actually Is

FROST is a threshold signature scheme for Schnorr signatures. A group of n participants each hold a share of a secret key s, distributed via Shamir secret sharing over a polynomial f(x) of degree t-1 where f(0) = s. Any t participants can cooperate to produce a valid Schnorr signature for the group public key P = sG, but fewer than t participants learn nothing about s.

The output is a standard BIP-340 Schnorr signature, indistinguishable from a single-signer signature. No verifier can tell threshold signing was used.

FROST's contribution over prior threshold Schnorr schemes (Komlo & Goldberg, Section 5) is twofold:

1. **Round optimization**: Signing requires two rounds. Round 1 (nonce commitment) is message-independent and can be pre-computed, making signing effectively single-round in practice.
2. **Misbehavior detection**: The protocol includes signature share verification (Section 5.3) that identifies misbehaving signers.

Key generation supports two models (Section 4):
- **Trusted dealer**: One party holds the full secret, performs the Shamir split, distributes shares. The dealer sees s.
- **Distributed Key Generation (DKG)**: A multi-round protocol where participants collectively generate the key. The full secret never exists at any single location.

FROSTR is the Nostr-specific implementation. The core library is `@frostr/bifrost` (TypeScript, v2.0.2), depending on `@vbyte/frost` (v1.1.5) for FROST math and `@noble/curves` / `@noble/hashes` for EC operations. The project was founded by Topher (cmdruid) and Austin (bitcoinplebdev) at TABCONF 2024 and received an OpenSats grant. NIP-95 (PR #1400 by zmeyer44) is the draft protocol specification.

---

## 2. Share Refresh: Mechanism and Properties

### Is share refresh in the original FROST paper?

**No.** The Komlo & Goldberg paper (eprint 2020/852) covers key generation (Section 4), the two-round signing protocol (Section 5), and security proofs (Section 6). Share refresh is not discussed. The paper cites Shamir secret sharing as the underlying share distribution mechanism but does not extend it with proactive properties.

### Where does share refresh come from?

Share refresh is a technique from proactive secret sharing, originating with Herzberg, Jarecki, Krawczyk, and Yung (1995). It applies to Shamir secret sharing generally, independent of FROST.

The mechanism:

1. Participants collectively generate a random polynomial g(x) of degree t-1 with g(0) = 0.
2. Each participant i receives an update value delta_i = g(i).
3. Each participant computes their new share: s_i' = s_i + delta_i.
4. The new polynomial h(x) = f(x) + g(x) has h(0) = f(0) + g(0) = s + 0 = s.

Result: new shares interpolate to the same secret s. Old shares are incompatible with new shares (they lie on different polynomials). The public key P = sG is unchanged.

### What does the ZF FROST specification say?

The ZF FROST Book (frost.zfnd.org) documents the core protocol and addresses share repair (redistributing a single participant's share using t honest participants). The specification treats proactive share refresh as an extension layerable on top of FROST's Shamir-based shares, not as a core protocol operation. The ZF specification's primary focus is the signing protocol and key generation.

### Properties -- what refresh does and does not provide

**Gained**: An attacker who obtained fewer than t shares before refresh gains no advantage afterward. The stolen shares are cryptographically useless once refresh completes.

**Not gained**: If an attacker obtained t or more shares before refresh, they have already reconstructed s. Since s is unchanged by refresh, the attacker still knows the full secret. Share refresh protects against partial compromise; it does not recover from full compromise.

### Execution requirements

Share refresh requires all n participants (not just t) to participate. Each must generate their portion of the update polynomial, distribute update values to all peers, verify consistency, and apply the update. Participants who do not complete the refresh hold stale shares.

This is important for operational planning: a 2-of-3 FROST group where one member is permanently offline cannot perform share refresh. All three must be reachable.

---

## 3. What FROSTR Solves

FROSTR addresses **key custody resilience** -- how to store and use a private key without creating a single point of failure. It does this well, and for specific sub-problems it provides genuine, substantial value.

### Single point of failure elimination

In a 2-of-3 FROSTR configuration, an attacker must compromise two separate devices simultaneously. This is a meaningful security improvement over the Nostr status quo where an nsec on one device is one clipboard-sniff, one malicious extension, or one compromised app away from total identity loss.

### Protocol transparency

FROST signatures are standard BIP-340 Schnorr signatures. Relays validate them normally. Clients display events normally. No new event kinds, no client updates, no relay coordination required for signature verification. This is a significant practical advantage.

### Organizational key management

A 3-of-5 configuration allows multiple humans to share control of a single npub. No single person can sign unilaterally. This is a genuine capability gap in the current Nostr ecosystem -- NIP-46 delegates to a single signer, FROSTR distributes signing authority.

### Agent key custody

For AI agents or automated systems, a threshold model where the agent holds one share prevents unilateral signing. The human operator retains cryptographic veto power through the threshold requirement. This directly addresses the agent key problem identified in CLAUDE.md Design Principle 4.

---

## 4. FROSTR as a Delegation and Revocation Layer

Beyond basic custody resilience, FROSTR's threshold model enables a class of use cases that sit between "custody" and "rotation" — **delegated access with deterministic revocation**. These use cases are not addressed by any NIP-41 proposal and represent a genuine capability gap in the Nostr ecosystem.

### 4.1 Agent Delegation

**Scenario**: A user wants an AI agent, bot, or automation to post Nostr events on their behalf. The agent should be able to sign independently (without requiring human co-signing for every event), but the user must be able to revoke the agent's access instantly if it is compromised or misbehaves.

**How FROST enables this**: In a 2-of-2 FROST setup, the agent cannot sign alone — every event requires human co-signing. This is secure but impractical for autonomous agents. A more flexible model:

- **Option A: t-of-n with agent minority.** In a 2-of-3 setup, give the agent one share and the user two shares (on different devices). The agent needs one human device to co-sign. Revocation = stop co-signing. Limitation: still requires real-time human involvement.
- **Option B: Delegated sub-key (not pure FROST).** Issue the agent a separate signing capability (akin to #1032's sub-keys or a NIP-46 delegation) that the master key can revoke by publishing a revocation event. The agent signs independently until revoked. This is outside FROST's scope but uses the same threshold group to manage the master key that authorizes/revokes sub-keys.
- **Option C: Time-bounded shares.** Conceptually, issue shares that the agent knows are valid only within a refresh period. After share refresh, the agent's old share is useless. This requires automated share refresh — not yet implemented in FROSTR.

**Key insight**: The revocation primitive is what is missing. FROST provides the custody model (no single point of failure), but there is no protocol-level mechanism to say "this share/delegation is revoked." The agent can continue to attempt signing if it has cached valid share material. True revocation requires either (a) the other participants refusing to co-sign, or (b) a protocol-level revocation event that signers and relays respect.

### 4.2 Organizational Access Control

**Scenario**: An organization (company, project, community) operates a shared npub. An intern is given posting access. When the intern's engagement ends, the org must be able to revoke access without changing the nsec (which all other members also use) and without trusting the intern to delete their credentials.

**How FROST enables this**: In a t-of-n FROST group, adding the intern as a participant and later removing them maps directly to Dynamic-FROST's group membership change (Cimatti et al. 2025). The flow:

1. **Onboarding**: Perform a share redistribution to include the intern as participant n+1. The threshold t may or may not change.
2. **Active period**: The intern co-signs events with other org members. In a t-of-(n+1) setup where t < n+1, the intern can participate but cannot sign alone.
3. **Offboarding**: Perform another share redistribution to exclude the intern. The intern's old shares are cryptographically useless against the new polynomial. The npub is unchanged. No nsec was ever exposed to the intern.

**Reality check**: This is the Dynamic-FROST scenario, which has NO implementation anywhere. The simpler fallback:

- Use a t-of-n FROST group where the intern holds one share.
- Revocation = share refresh excluding the departing member (redistribute among remaining members only).
- Requires all remaining members to participate in the refresh.
- The npub is preserved. The intern's share is dead. No key material was ever individually sufficient.

Even without Dynamic-FROST, basic share refresh among remaining members after removing one participant achieves deterministic revocation. But basic share refresh is also not implemented in FROSTR.

### 4.3 Gap Analysis: What Is Needed

| Capability | Available today | What is needed |
|---|---|---|
| Threshold co-signing | Yes (bifrost v2.0.2) | Nothing — works now |
| Agent delegation (co-signed) | Possible with manual coordination | Automated co-signing workflow |
| Agent delegation (autonomous) | No | Sub-key/delegation protocol with revocation events |
| Share refresh (same group) | **Crypto primitives exist** (`@vbyte/frost` has `gen_refresh_shares` + `refresh_share`) | Protocol coordination in bifrost: wire messages, API method, relay-based multi-round coordination |
| Share recovery (lost member) | **Crypto primitives exist** (`@vbyte/frost` has `gen_recovery_shares` + `recover_share`) | Protocol coordination in bifrost |
| Member addition/removal | No | Dynamic-FROST implementation |
| Revocation event | No | Protocol-level revocation kind that signers/relays respect |
| Time-bounded delegation | No | Share refresh protocol + automated scheduling |

**Implication for Krousl**: The delegation/revocation use cases are real and unserved. They occupy a space between FROSTR (custody) and NIP-41 (full key rotation). Krousl's protocol design should at minimum define the revocation event kind that could be used by both FROST-based and non-FROST-based delegation schemes. This is a "shared language" opportunity — the revocation mechanism should work regardless of whether the underlying custody is single-key, NIP-46, or FROST.

---

## 5. What FROSTR Does NOT Solve

### Same-npub recovery: when it works and when it doesn't

The question "can I recover my key and keep the same npub?" has a precise answer that depends on the type of compromise:

**Partial compromise (< t shares breached in FROST)**: YES. Share refresh generates new shares for the same secret s. The compromised shares become useless. Public key P = sG is unchanged. The npub is preserved. This is the unique value proposition of threshold custody — it is the only mechanism in the Nostr ecosystem that enables same-npub recovery.

**Full compromise (attacker has s)**: NO. On secp256k1, the group order is prime, so for any public key P there is exactly one scalar s where P = sG. If the attacker knows s, no cryptographic operation can produce a different s' that maps to the same P. The only option is migration to a new key — which changes the npub.

This means FROST threshold custody is not just a "nice to have" prevention layer — it is the ONLY path to same-npub recovery after compromise. For users who set up a FROST group, partial compromise is recoverable without identity disruption. For users on single-key setups, any compromise is full compromise, and the npub is lost.

### Share refresh is not key rotation

This is the critical distinction for Krousl. When the Nostr community says "key rotation," they mean migrating identity from one public key to another while maintaining continuity. This is the NIP-41 problem.

FROST share refresh changes the share values while keeping the same secret and public key. This is **share rotation**, not **key rotation**. The terms are being conflated in discourse around FROSTR.

| | Share refresh (FROST) | Key rotation (NIP-41) |
|---|---|---|
| What changes | Share values (points on the polynomial) | The public key (npub) |
| What stays the same | Secret key s, public key P = sG | Nothing -- new identity |
| Threat model | Attacker compromised < t shares in a prior epoch | Attacker has the full secret key s |
| Recovery from full compromise | **No** | **Yes** (migrate to new key) |
| Requires protocol changes | No | Yes (new event kinds, client support) |

Share refresh makes full compromise less likely by narrowing the window during which a given set of shares is valid. It does not make full compromise recoverable. When an attacker has s, share refresh is meaningless because all shares -- old, new, future -- reconstruct to the same s.

### No recovery after threshold breach

If an attacker obtains t or more shares within a single refresh period, they reconstruct s. At that point:
- The attacker can sign any event as the user, forever.
- The attacker can perform their own trusted-dealer split of s and create their own FROST group.
- Share refresh is irrelevant -- the attacker knows s, not just individual shares.
- There is no FROSTR-internal recovery mechanism.

The only recovery path is to migrate to a new public key. That is the NIP-41 problem, which FROSTR does not address.

### The trusted dealer problem for existing keys

Converting an existing nsec to a FROST group requires the trusted dealer model. During the split, the full secret exists in memory on one machine. If that machine was compromised before, during, or shortly after the split (before secure erasure), the scheme provides no security from inception.

DKG eliminates this but only works for new keys. Users with established npubs, followers, and reputation -- the users who most need protection -- can only use the weaker model.

### The "same npub forever" limitation

FROSTR advocacy presents "same npub forever" as an unqualified advantage. It is an advantage for custody: no follower migration, no identity linking events, no client coordination. But once the underlying secret is compromised, "same npub forever" becomes "attacker has your npub forever." There is no FROSTR-internal mechanism to abandon a compromised npub and prove succession to a new one.

### NIP-95 lists key rotation as "Coming soon"

The NIP-95 PR (#1400) diff includes a "Coming soon" section that lists:
- Relay based Client <> Remote signer communication
- NIP-04 encryption and decryption
- **Key rotation flow**
- Key addition flow
- Dynamic signing permissions

"Key rotation flow" is a bullet point, not a protocol. There is no description of what this means or how it would work. Based on the FROST literature, "key rotation" in this context most likely refers to share refresh (since FROST cannot change the public key). But this is speculation -- the term is undefined in the PR.

The PR has minimal discussion: one question from arthurfranca about NIP-04/44 shared ECDH keys, answered affirmatively by zmeyer44. There are no review comments. The spec is self-described as "a very-very-rough draft."

---

## 6. Implementation Reality

### Repository inventory

The FROSTR-ORG GitHub organization has 21 repositories. Based on the fetched listing (2026-03-04):

**Active development (recent updates, identified language):**

| Repo | Description | Language | Stars | Last updated |
|---|---|---|---|---|
| frost2x | Browser extension (NIP-07) | TypeScript | 13 | 2026-03-03 |
| igloo-desktop | Desktop signer/manager | TypeScript | 28 | 2026-03-01 |
| bifrost | Core signing SDK | TypeScript | 8 | 2026-01-25 |
| igloo-server | Self-hostable signing node | TypeScript | 7 | 2025-12-25 |
| igloo-cli | CLI for frostr operations | TypeScript | 0 | 2026-01-06 |
| igloo-web | Web signer | TypeScript | 1 | 2026-01-03 |
| igloo-core | Key management library | TypeScript | 1 | 2025-10-18 |
| bifrost-rs | Rust port of bifrost | Rust | 0 | 2026-02-27 |
| igloo-ios | iOS client | TypeScript | 0 | 2026-03-03 |
| igloo-android-prototype | Android prototype (Expo RN) | TypeScript | 0 | 2026-03-03 |
| bifrost-infra | Infrastructure monorepo | Shell | 0 | 2026-02-21 |
| igloo-ui | UI library | (unknown) | 0 | 2026-02-26 |

**Inactive or empty:**

| Repo | Last updated | Notes |
|---|---|---|
| nip46-bridge | 2025-02-21 | No language detected. Over a year without updates. |
| igloo-mobile | 2025-05-19 | "I haven't decided yet" in description. |
| igloo-android | 2025-12-24 | Kotlin. Separate from the Expo prototype. |
| nostr-connect | 2025-09-25 | No description. |

### Bifrost package.json analysis

The bifrost package.json (v2.0.2) reveals:

**Dependencies that confirm FROST implementation:**
- `@vbyte/frost` (v1.1.5) -- the core FROST math library
- `@noble/curves` (v2.0.1) -- EC operations (Paul Miller)
- `@noble/hashes` (v2.0.1) -- hash functions
- `@noble/ciphers` (v2.1.1) -- E2E encryption (ChaCha20-Poly1305)

**Test infrastructure exists:**
- Unit, integration, and e2e test runners
- Demo scripts with multi-node setup (alice, bob, carol)

**Exports structure:**
- Main module, encoder, lib (API), util -- suggests a reasonably structured library

### Share refresh: the critical nuance

**The cryptographic primitives for share refresh exist. The protocol coordination layer does not.**

Independent investigation (2026-03-04) of `@vbyte/frost` (v1.1.5, by cmdruid/Christopher Scott, https://github.com/cmdruid/frost) reveals that the underlying FROST math library already implements share refresh and share recovery:

**`src/lib/refresh.ts`** exports two functions:
- `gen_refresh_shares(index, threshold, share_max, secrets?)` — generates refresh shares for a member to distribute to the group
- `refresh_share(refresh_shares, current_share)` — applies collected refresh shares to update an existing share

**`src/lib/recover.ts`** exports two functions:
- `gen_recovery_shares()` — generates recovery shares for a lost member
- `recover_share()` — reconstructs a member's share from recovery shares

Both modules are exported from the library's public API (`src/lib/index.ts`). A complete working example exists at `test/example/refresh.ts` demonstrating the full refresh cycle: generate 2-of-3 dealer set → each member generates refresh shares → each member collects and applies updates → refreshed shares produce valid signatures for the same group public key.

**What is missing is bifrost's protocol layer.** Bifrost's API surface (`req.sign`, `req.ecdh`, `req.ping`, `req.echo`, `req.onboard`) has no `req.refresh()` method. The bifrost source tree (`src/api/`) contains: `ecdh.ts`, `echo.ts`, `index.ts`, `onboard.ts`, `ping.ts`, `sign.ts`. No refresh module. The wire protocol has message types for `/sign/*`, `/ecdh/*`, `/echo/*`, `/ping/*`, `/onboard/*` but no `/refresh/*` messages.

Building the protocol integration would require:
1. New wire protocol messages (`/refresh/req`, `/refresh/res`, `/refresh/ack`)
2. A new API method (`req.refresh()`)
3. Coordination logic for collecting and distributing refresh shares across the threshold group via Nostr relays
4. State management for the refresh lifecycle (epoch tracking, commitment verification)

**This changes the assessment.** The gap is not "share refresh is a theoretical feature on a roadmap." The gap is "the math works; someone needs to wire it into the relay coordination layer." This is closer to being real than previously documented. The estimated effort is significant (new protocol state machine, multi-round coordination, error handling for partial participation) but the cryptographic risk is zero — the primitives are proven.

**Evidence from FROSTR repos:**
- bifrost issue #4: "Implement key rotation in frost library" (created by AustinKelsay, 2025-02-18, closed same day with no body). Likely closed because the `@vbyte/frost` primitives already existed.
- bifrost SECURITY.md contains: "Rotate shares periodically if the protocol supports it" — the conditional "if" confirms bifrost does not yet support it.
- bifrost PROTOCOL.md mentions "proactive replenishment" but this refers to nonce replenishment during signing, not share refresh.

### What "key rotation" means in FROSTR today

The igloo-desktop README FAQ section titled "Key Rotation" reveals the current workaround:

> 1. Re-import your nsec into Igloo and generate a new set of shares
> 2. Destroy all existing shares from the old keyset
> 3. Transfer your newly created shares to your signing devices
> 4. Your npub remains unchanged

This is **manual re-splitting**, not cryptographic share refresh. It requires:
- Having the nsec available (defeating a key purpose of threshold splitting)
- Manual coordination to destroy old shares on each device
- No on-chain or protocol-level proof that rotation occurred
- No protection if an attacker obtained threshold shares before the re-split
- Trust that all share holders actually delete their old shares

The igloo-core library provides `recoverSecretKeyFromCredentials` for reconstruction and `generateKeysetWithSecret` for splitting, but has no share refresh protocol. The igloo-cli has no `refresh`, `rotate`, or `reshare` command.

### Other features NOT implemented

1. **Dynamic group membership / threshold changes**: These are Dynamic-FROST features (Cimatti et al., 2025). No evidence of implementation anywhere in the FROSTR ecosystem.

2. **NIP-46 bridge**: The `nip46-bridge` repo is **empty** — contains only a LICENSE and a one-line README. No source code, no package.json, zero commits beyond initial setup. Last updated 2025-02-21. Some NIP-46-adjacent functionality has migrated to igloo-server (which provides a self-hostable signer with REST/WebSocket APIs), but the transparent `bunker://` bridge that would make FROSTR invisible to NIP-46 clients does not exist.

3. **Security audit**: Not completed. Listed as planned.

4. **The NIP-95 specification is stale**: The PR uses direct HTTP connections for signer communication. The actual bifrost implementation uses relay-based E2E encrypted coordination. The spec lags behind the implementation. NIP-95 has been open for 19+ months with 2 comments, 0 reviews, and 0 formal approvals.

### Assessment

The core FROSTR signing flow -- trusted dealer key generation, share distribution, threshold signing via relays, standard Schnorr signature output -- is real, functional software. Bifrost is at v2.0.2 with 716 tests. Frost2x and igloo-desktop are actively maintained. This is not vaporware.

The share refresh situation is more nuanced than previously documented: the cryptographic building blocks exist one layer down (in `@vbyte/frost`), but the protocol coordination layer (in bifrost) has not been built. Every other feature relevant to key rotation (dynamic membership, the NIP-46 bridge) remains unimplemented. The project is building outward from the core signing use case toward identity management features, but the most critical identity feature — share refresh — is stuck at the "math works, plumbing missing" stage.

---

## 7. Dynamic-FROST Relevance

Cimatti et al. (2025, eprint 2024/896) describe Dynamic-FROST, combining FROST with CHURP (a dynamic proactive secret sharing scheme). It supports:

1. Changing committee membership (add/remove participants without a trusted dealer).
2. Changing the threshold (e.g., 2-of-3 to 3-of-5) without re-keying.
3. Proactive share refresh integrated with membership changes.

Security proof: EU-CMA (Existential Unforgeability under Chosen-Message Attack).

### Is it practical for Krousl?

**No. Dynamic-FROST is academic, not practical, for Krousl's near-term purposes.**

1. **No implementation exists anywhere.** The paper was published in 2025 in the Journal of Mathematical Cryptology. No reference implementation, no library, no integration with FROSTR or any other production system.

2. **Complexity is substantial.** Dynamic-FROST uses bivariate polynomial commitments and multi-round handoff protocols between old and new committees. This is significantly more complex than basic FROST signing, which is itself non-trivial.

3. **Even basic share refresh is not implemented in FROSTR.** The simpler proactive refresh (Herzberg et al. 1995) -- which only refreshes shares without changing group membership -- would cover the most important preventive use case and is much easier to implement. But even this is not in FROSTR's codebase.

4. **Timeline mismatch.** Building on unimplemented features of an unimplemented extension of a partially-implemented system is three layers of speculation. Krousl cannot design around this.

Dynamic-FROST is relevant as a theoretical ceiling: it shows what is cryptographically achievable. If FROSTR eventually implements it, the Krousl architecture should be compatible. But it should not factor into near-term design decisions.

---

## 8. Complementarity with NIP-41

### Layer model

FROSTR and NIP-41 address different threat models and operate at different layers:

```
Layer 0: Prevention -- key hygiene
  NIP-07 (browser signing), NIP-46 (remote signing), hardware signers
  Reduces casual exposure of the raw secret

Layer 1: Prevention -- custody resilience (FROSTR)
  Threshold signing distributes trust across devices
  Share refresh (when implemented) limits window of vulnerability
  Transparent to the network: same npub, standard signatures
  FAILS when attacker obtains t shares or the full secret

Layer 2: Recovery -- key migration (NIP-41)
  Provides provable succession from old npub to new npub
  Requires new event kinds, client support, social verification
  FAILS when no prior setup was done, or attacker can forge proofs too

Layer 3: Recovery -- social verification
  Friends verify identity out-of-band
  Last resort when all cryptographic mechanisms fail
```

### How they interact

The interaction is loose, not tight. Specifically:

1. **FROSTR reduces NIP-41 urgency.** With threshold signing, a stolen device does not compromise identity. Share refresh narrows the vulnerability window further. The scenarios requiring NIP-41 migration become rarer.

2. **NIP-41 covers FROSTR's failure mode.** When FROSTR is breached (full secret compromised), NIP-41 provides the migration path. The user moves to a new npub, proves succession, and optionally splits the new key into a new FROSTR group.

3. **FROSTR can sign migration events.** A NIP-41 migration event is just a Nostr event with a Schnorr signature. A FROSTR group can sign it. No special integration needed.

4. **The two do not share protocol machinery.** FROSTR operates entirely between threshold participants over encrypted relay messages. NIP-41 operates as publicly visible events verified by clients and relays. They compose by operating on different failure modes, not by sharing infrastructure.

5. **Neither requires the other.** A single-key user can use NIP-41 without FROSTR. A FROSTR user can operate without NIP-41 (accepting the risk that full compromise has no recovery path). The strongest posture uses both, but neither is a prerequisite for the other.

6. **Delegation/revocation is a shared concern.** Both FROSTR and NIP-41 need a "revocation event" concept — FROSTR for revoking a participant's signing access (agent compromised, intern departing), NIP-41 for revoking a delegated key or signaling that a previous key is no longer valid. A common revocation event kind could serve both use cases (see Section 4).

7. **FROST enables same-npub recovery for partial compromise.** This is FROSTR's unique contribution to the key rotation problem space. After partial compromise (< t shares), share refresh preserves the npub — something no NIP-41 proposal can offer. After full compromise, NIP-41 migration is the only option. The two mechanisms cover complementary failure modes along the compromise severity spectrum.

This orthogonality is a design feature. **The key rotation protocol (Krousl's output) should not depend on FROSTR, and FROSTR should not be required for key rotation.** However, the protocol should define shared primitives (migration events, revocation events) that work for both FROST-based and single-key setups.

---

## 9. Adoption Reality

*Data collected 2026-03-04 from GitHub, Chrome Web Store, and npm.*

### Quantitative adoption metrics

| Metric | Value | Source |
|---|---|---|
| frost2x Chrome Web Store users | **21** | Chrome Web Store listing |
| frost2x Chrome Web Store ratings | **0** (zero ratings) | Chrome Web Store listing |
| frost2x Chrome Web Store version | 0.2.0 (updated 2025-08-28) | Chrome Web Store listing |
| frost2x GitHub release downloads (total) | **22** (17 for v0.1.1-alpha, 5 for v0.1.0-alpha) | GitHub releases |
| igloo-desktop GitHub release downloads (total, all 13 releases) | **245** | GitHub releases |
| igloo-desktop platforms | Windows (.exe), macOS (Intel+ARM DMG), Linux (AppImage+.deb) | GitHub releases |
| igloo-cli npm monthly downloads | **7** | npm registry |
| @frostr/bifrost npm monthly downloads | **624** | npm registry |
| @frostr/igloo-core npm monthly downloads | **407** | npm registry |
| NIP-95 PR #1400 comments | **2** | GitHub PR |
| NIP-95 PR #1400 reviews | **0** | GitHub PR |
| NIP-95 PR #1400 age | **19+ months** (opened 2024-07-29) | GitHub PR |
| External projects building on FROSTR | **1** (privkeyio/keep-esp32, an ESP32-S3 hardware signer, 1 star) | GitHub search |
| FROSTR-ORG total repos | 21 | GitHub org page |
| FROSTR-ORG total stars (all repos) | ~60 | GitHub org page |
| bifrost test count | 716 (v2.0.2) | CHANGELOG |

**Context for npm numbers**: The bifrost (624) and igloo-core (407) monthly download counts likely include CI/CD pipelines and development builds from the FROSTR team itself. npm download counts are notoriously inflated by automated tooling. With 21 Chrome extension users, the actual human user base is likely in the low dozens.

### Client application maturity

**igloo-desktop** is the most mature FROSTR product:
- 13 releases from v0.0.3 through v1.0.3 (latest 2026-02-05)
- Electron app with polished UI: keyset creation, QR code share transfer, signing node management, event logging
- Apple code-signed and notarized since v0.1.2
- GPG-signed releases with SHA256 checksums
- IPC security hardening (Zod validation, context isolation, CSP, SSRF-aware relay validation)
- 445+ tests passing
- Onboarding flow added in v1.0.3

**frost2x** is a functional NIP-07 replacement:
- Fork of fiatjaf's nos2x with FROST threshold signing in the background
- Works with any NIP-07-compatible website transparently
- But setup requires CLI keygen, copy-paste of credentials, and running a separate signing node

**igloo-server** provides a self-hostable always-on signer:
- SQLite storage, REST/WebSocket API, Swagger docs
- Docker and Umbrel app store deployment
- Functions as the "always-on share holder" in a 2-of-3 setup

**igloo-cli** provides command-line operations:
- Keyset creation, share management, signer lifecycle, relay configuration
- No share refresh, rotate, or reshare commands

### External adoption signals

No evidence of FROSTR integration by any mainstream Nostr client (Damus, Amethyst, Primal, Snort, Coracle). All FROSTR tooling is within the FROSTR-ORG organization. The only external project found is an ESP32 hardware signer with 1 star.

The OpenSats grant (twelfth wave of Nostr grants) provides funding, but grant funding is an input, not an adoption signal.

---

## 10. Complexity and Burden Evaluation

### Protocol awareness: what each approach requires from the network

| Dimension | FROSTR (threshold signing) | Krousl key rotation protocol |
|---|---|---|
| New event kinds | None for basic signing; kind:11100 for optional FROST config metadata | 3 (migration, attestation, pre-rotation) |
| Relay changes | None | None (relays stay dumb), but SHOULD persist migration events |
| Client changes for signing | None — output is standard BIP-340 Schnorr | N/A (signing method unchanged) |
| Client changes for verification | None — signatures are indistinguishable from single-key | Subscribe to 2 additional kinds, display migration warnings, offer follow-list update |
| Network visibility | Invisible — no observer can tell FROST was used | Visible — migration events are public |
| Relay burden | None (coordination uses standard encrypted events between participants) | Store migration/attestation events, resist NIP-09 deletion for these kinds |

FROSTR's protocol transparency is its strongest practical advantage. Our key rotation protocol requires modest client changes comparable to implementing NIP-25 reactions. The two do not compound — implementing one does not make the other harder.

### Complexity comparison

| Aspect | FROSTR | Krousl key rotation |
|---|---|---|
| Cryptographic primitives | Shamir SSS, FROST polynomial math, nonce commitment/aggregation, E2E encryption (ChaCha20-Poly1305), HMAC-based nonce derivation | Schnorr signatures (already universal), OTS timestamps (optional) |
| Runtime requirements | t-of-n devices online simultaneously for every signing operation; relay-based P2P coordination between participants | Single signer publishes one event; social verification is asynchronous |
| Infrastructure | 21+ repositories; multiple signing devices; relay connectivity for coordination; nonce pool management | 2 NIP specs; vault client for setup; social clients for verification |
| Failure modes unique to the approach | Nonce reuse → share extraction (catastrophic); stale nonces; peer unavailability during signing; coordinator failure; nonce pool exhaustion | Relay persistence failure breaks verification chain; competing migration claims; recovery key compromise |
| Setup complexity | Generate shares via CLI/desktop app → distribute to multiple devices → configure signing nodes → manage nonce pools → keep t devices reachable | Generate recovery keypair → publish one pre-rotation event → OTS-timestamp it → store recovery key securely |
| Ongoing operational burden | Maintain t-of-n device availability; monitor nonce pools; perform manual re-splitting for "rotation" | None until rotation is needed; then sign one migration event |

### Client burden

**For social clients (read-side):**
- FROSTR: **Zero.** Social clients never see FROST. Events arrive with standard signatures.
- Krousl: **Moderate.** Subscribe to migration and attestation event kinds. Display warning banners with confidence levels. Offer follow-list update button. Comparable to implementing NIP-25 reactions — a focused implementation, not a paradigm shift.

**For signing infrastructure (write-side):**
- FROSTR: **High.** Requires specialized applications (frost2x, igloo-desktop, igloo-server) that implement the full threshold signing protocol: nonce generation, commitment exchange, partial signature collection, aggregation, share storage, peer management.
- Krousl: **Moderate.** Vault clients handle pre-rotation setup (generate recovery key, publish event, OTS-timestamp) and migration execution (construct migration event, sign with recovery key). This is specialized but much simpler than threshold signing coordination.

### User burden

| User task | FROSTR difficulty | Krousl difficulty |
|---|---|---|
| Understanding the concept | High — "why do I need 2 of 3 devices to post?" | Medium — "you have a backup key in case your main key is stolen" |
| Initial setup | High — generate shares, distribute to devices, verify each device, configure signing nodes, understand threshold model | Low — generate recovery keypair, click "set up recovery" in vault client |
| Daily usage | Moderate — need t devices reachable (mitigated by igloo-server as always-on); signing latency is relay round-trip | None — signing is unchanged |
| Device loss | Moderate — use remaining shares if above threshold; locked out if below threshold | Low — use recovery key to migrate (if pre-rotation set up); social migration if not |
| Compromise response | If partial: share refresh (not yet available, currently requires manual re-splitting with nsec) | Use recovery key to sign migration event (precommit-backed) or contact friends (social) |
| Rotation / refresh | Currently: manual re-split requiring the nsec | Publish new pre-rotation event with fresh recovery key (replaceable event, one step) |

The fundamental UX asymmetry: FROSTR imposes ongoing operational burden (multi-device coordination for every signing operation) in exchange for prevention. Our protocol imposes near-zero ongoing burden in exchange for recovery capability. A user who wants both gets prevention (FROSTR) without the rotation protocol adding any daily friction, and recovery (Krousl) without FROSTR being a prerequisite.

---

## 11. Why FROSTR Is Not Widely Adopted

Despite being well-engineered, funded (OpenSats grant), and solving a genuine problem, FROSTR has ~21 active users. Seven root causes explain this.

### 11.1 Complexity cliff with no gradual onramp

The conceptual gap between "paste your nsec into a client" and "distribute threshold shares across multiple coordinated signing nodes" is enormous. There is no intermediate step. A user cannot "try a little FROST" — they must understand threshold cryptography, set up multiple devices, configure signing nodes, and manage share distribution before signing a single event.

Compare to NIP-07 browser extensions: install extension, paste nsec, done. FROSTR requires installing igloo-desktop, generating shares via keygen, distributing shares to separate devices, configuring each device as a signing node, and ensuring t devices are online before every signing operation.

### 11.2 Solving a problem users don't feel yet

Most Nostr users have not experienced key compromise. FROSTR solves a problem they understand intellectually but don't feel viscerally. This is the same adoption curve as password managers (which took over a decade to achieve mainstream adoption despite obvious value), two-factor authentication (which many users still avoid), and encrypted email (which PGP failed to make mainstream in 30 years).

Prevention tools face a structural adoption disadvantage: success is invisible (nothing bad happened), while the cost is tangible (multi-device coordination friction for every post).

### 11.3 Multi-device coordination friction

Requiring t devices online for every signature is a fundamentally different UX paradigm. Users are accustomed to: open app → compose → post. FROSTR adds: open app → compose → wait for threshold coordination → post. Even with igloo-server as an always-on participant reducing this to "your device + the server," it's still a latency and availability change.

For high-frequency posters, zap senders, or users on spotty mobile connections, this friction compounds. It's the difference between "click to sign" and "click and wait for distributed consensus."

### 11.4 The NIP-46 bridge gap

The `nip46-bridge` repository is empty — no code, no package, just a LICENSE and a one-line README. This is the critical missing multiplier.

If bifrost could sit behind a standard NIP-46 `bunker://` endpoint, any NIP-46-compatible client (Damus, Amethyst, Coracle, and others) would get FROSTR transparently. Users would connect to their "bunker" and never know threshold signing was happening behind it. The UX would be identical to current NIP-46 remote signing.

Without this bridge, adoption requires every user to install FROSTR-specific tooling (frost2x or igloo-desktop). The 21 Chrome extension users reflect this bottleneck — adoption is limited to users willing to install a specialized, unfamiliar extension instead of their existing NIP-07 signer.

igloo-server partially fills this gap (it's a self-hostable signer), but it operates as one node in the threshold group, not as a transparent NIP-46 facade.

### 11.5 NIP-95 standards process stagnation

NIP-95 has been open for 19+ months with 2 comments and 0 reviews. The FROSTR team is building independently of the NIP process, but this means:
- No ecosystem-wide coordination on how threshold signing integrates with other NIPs
- No formal endorsement or review from NIP maintainers (fiatjaf, jb55, etc.)
- Other client developers have no reviewed specification to implement against
- The spec (direct HTTP) doesn't match the implementation (relay-based E2E encryption)

Without a merged NIP, FROSTR remains a standalone ecosystem rather than part of the Nostr protocol fabric.

### 11.6 The trusted dealer paradox

The users who need FROSTR most — established identities with large followings, reputation, NIP-05 domains, zap histories — can only use the weaker key generation model (trusted dealer). During the split, the full nsec exists in memory. If that machine was compromised at any point before, during, or after the split (before secure erasure), the entire threshold scheme is security theater.

DKG (where the full secret never exists anywhere) is cryptographically stronger but only works for **new keys**. The target audience cannot use the strongest protection model.

Mitigation (airgapped split, verified OS, secure erasure) exists but adds further setup complexity.

### 11.7 Share refresh is the missing retention feature

Without share refresh, FROSTR is a one-time security upgrade. The user splits their key, distributes shares, and... that's it. There's no ongoing security improvement. The same shares persist indefinitely. A slow attacker who compromises devices one at a time over months faces no time pressure.

Share refresh would make FROSTR an ongoing security practice: refresh monthly, and any share stolen in a previous period becomes cryptographically useless. This is the "killer feature for identity" (as the reference document correctly notes), and its absence means FROSTR offers static protection rather than dynamic defense.

The crypto primitives exist in `@vbyte/frost`. Building the protocol coordination in bifrost would transform FROSTR from "split your key once" to "your key actively defends itself." This is likely the single highest-impact development that could change the adoption calculus.

---

## 12. FROSTR Mapped to Krousl's Problem Space

### Sub-problem mapping

| Krousl sub-problem | FROSTR addresses it? | How? | Limitations |
|---|---|---|---|
| **Existing key compromise (no setup)** | **No** | FROSTR has no recovery mechanism after full compromise. The attacker has s. | This IS the NIP-41/Krousl problem. FROSTR is irrelevant here. |
| **Existing key compromise (with pre-rotation)** | **No** | Pre-rotation is our protocol's mechanism. FROSTR has nothing equivalent. | FROSTR can sign the migration event (as any signing method can). |
| **Future key protection** | **Partially** | Threshold custody makes full compromise harder — attacker must breach t devices. | Once t shares are breached, FROSTR provides no protection. Our pre-rotation commitment fills this gap. |
| **Device loss (key gone, not stolen)** | **Partially** | In 2-of-3, losing one device is non-fatal (use remaining 2 + backup). Share recovery primitives exist in `@vbyte/frost` but aren't exposed in bifrost. | Losing ≥ (n-t+1) devices = locked out. No protocol-level recovery beyond threshold reconstruction. |
| **Partial FROST compromise (< t shares)** | **Yes (unique)** | Share refresh invalidates stolen shares. The npub is preserved. No migration needed. This is the ONLY same-npub recovery mechanism in the Nostr ecosystem. | Share refresh protocol not yet built in bifrost. Currently requires manual re-splitting with the nsec available. |

### The complementarity spectrum

FROSTR and our key rotation protocol fail at different thresholds along the compromise severity spectrum:

```
Compromise severity →

  No compromise    Partial (<t)     Full (≥t shares    Full (single-key
  (prevention)     compromise       or attacker has s)  compromise)
  ─────────────────────────────────────────────────────────────────
  FROSTR works     FROSTR works     FROSTR FAILS       FROSTR N/A
  (threshold       (share refresh   (attacker has s;   (not a FROST
  prevents         invalidates      same npub forever   user)
  compromise)      old shares)      = attacker has
                                    npub forever)
  ─────────────────────────────────────────────────────────────────
  Krousl N/A       Krousl N/A       Krousl works       Krousl works
  (no rotation     (no rotation     (pre-rotation +    (social migration
  needed)          needed)          migration to       + attestation)
                                    new npub)
```

The two protocols hand off at exactly the right boundary. FROSTR handles everything up to full compromise. Our protocol handles everything from full compromise onward. Neither duplicates the other's coverage. Neither requires the other. Together they provide defense in depth across the entire spectrum.

### Key architectural insight

FROSTR's protocol transparency means our key rotation protocol does not need to "integrate" with FROSTR. Migration events are standard Schnorr-signed Nostr events. A FROSTR group signs them identically to how it signs any other event. No special event tags, no FROST-specific verification paths, no conditional logic in clients.

This is why our architecture document (Section 10) correctly states: "All signing methods produce standard BIP-340 Schnorr signatures. Migration events are standard Nostr events. No special integration is needed."

The design principle holds: **build key rotation independently; ensure compatibility by doing nothing special.** The compatibility is inherent in FROST's protocol transparency.

---

## 13. Recommendation

### Should Krousl incorporate FROSTR?

**Acknowledge it as a complementary layer. Do not depend on it. Do not design around it.**

### Reasoning

**FROSTR solves a different problem.** Krousl's core problem is identity continuity across key changes -- what happens after compromise. FROSTR's core contribution is making compromise less likely. These are related (prevention reduces the need for recovery) but distinct (recovery is still needed when prevention fails).

**The relevant FROSTR features are partially built.** Share refresh primitives exist in `@vbyte/frost` but lack protocol coordination in bifrost. Dynamic membership and threshold changes remain unimplemented. The core signing flow works, but the identity management extensions are at various stages between "math exists" and "not started."

**FROSTR adds complexity orthogonal to Krousl's scope.** 21+ repositories, multi-device coordination, nonce management, relay-based P2P communication. This complexity is justified for the key custody problem. It is not justified as a dependency for key rotation, which can be solved with simpler mechanisms (a signed migration event, a pre-committed key chain, social attestation).

**Coupling would constrain adoption.** FROSTR has ~21 active users. If key rotation requires FROSTR, then users who do not want threshold signing (single-key users, NIP-46 users, hardware signer users) cannot rotate keys. The rotation mechanism must work for all signing setups.

**FROSTR's adoption barriers are structural, not temporary.** The complexity cliff (no gradual onramp), multi-device coordination friction, NIP-46 bridge absence, and stale NIP-95 specification are not bugs that will be fixed in the next release. They reflect fundamental characteristics of threshold signing as a user-facing paradigm. FROSTR adoption may grow if the NIP-46 bridge ships (making threshold signing invisible to end users), but this is speculative.

### Specific actions for Krousl

1. **Design the key rotation protocol independently of FROSTR.** The rotation mechanism must work for single-key signing, NIP-46 remote signing, FROSTR threshold signing, or any future signing architecture. Do not couple the protocol to a specific custody model.

2. **Ensure FROSTR compatibility.** Migration events are just Schnorr-signed Nostr events. FROSTR can sign them. Verify there are no edge cases (e.g., timing constraints that conflict with FROSTR's multi-round signing). This should be trivially compatible but is worth confirming.

3. **Mention FROSTR in the design document as Layer 1.** The Krousl architecture should articulate the two-layer model (prevention via threshold custody + recovery via key migration). This frames the problem correctly and positions Krousl as the recovery layer, not the only layer.

4. **Do not block on FROSTR milestones.** The key rotation problem is urgent: five NIP-41 proposals exist, none have been built. FROSTR's roadmap features (share refresh protocol, NIP-46 bridge, security audit) are independent tracks with independent timelines. Krousl should ship key rotation on its own schedule.

5. **Acknowledge same-npub recovery as FROST's unique contribution.** The design document should clearly articulate that FROST threshold custody is the only mechanism enabling same-npub recovery after partial compromise. This strengthens the case for complementarity and may influence users' custody decisions.

6. **Monitor share refresh protocol development.** The crypto primitives in `@vbyte/frost` mean share refresh could ship in bifrost relatively quickly if prioritized. If it does, it changes the landscape for proactive rotation: FROSTR users would have a complete prevention+refresh cycle that makes key migration (our protocol) rarer. This strengthens the complementarity thesis — it does not threaten it.

7. **Do not define a common revocation event kind.** The v2 architecture correctly removed delegation and revocation from scope (see design-discussion-log.md, Section 6). Delegation/revocation is an access control problem (NIP-46/FROST), not a key rotation problem. Adding a revocation kind to our protocol would re-introduce the complexity and scope creep that v2 eliminated.

### Bottom line

FROSTR is well-engineered software solving a real, important problem: key custody resilience. It has ~21 active users, 245 desktop downloads, and no external client integrations. It is not a substitute for key rotation. It does not address identity continuity after compromise. The share refresh primitives exist in the underlying library but lack protocol coordination.

For Krousl: build key rotation. Let FROSTR be FROSTR. They compose well precisely because they are independent. A user who adopts both gets defense in depth. A user who adopts only one still gets meaningful protection. That is the right architecture.

---

## References

- Komlo, C. & Goldberg, I. (2020). "FROST: Flexible Round-Optimized Schnorr Threshold Signatures." SAC 2020. https://eprint.iacr.org/2020/852. Sections cited: 4 (key generation), 5 (signing protocol), 5.3 (signature share verification), 6 (security proofs).
- Herzberg, A., Jarecki, S., Krawczyk, H., & Yung, M. (1995). "Proactive Secret Sharing, or: How to Cope With Perpetual Leakage." CRYPTO 1995.
- Cimatti, A. et al. (2025). "Dynamic-FROST: Schnorr Threshold Signatures with a Flexible Committee." Journal of Mathematical Cryptology. https://eprint.iacr.org/2024/896.
- ZF FROST specification: https://frost.zfnd.org/frost.html
- NIP-95 PR #1400: https://github.com/nostr-protocol/nips/pull/1400 (fetched 2026-03-04, 2 comments, 0 reviews)
- FROSTR-ORG GitHub: https://github.com/FROSTR-ORG (fetched 2026-03-04, 21 repos)
- Bifrost: v2.0.2, `@frostr/bifrost` on npm (624 monthly downloads). Source: `src/api/` contains ecdh, echo, onboard, ping, sign (no refresh module).
- `@vbyte/frost`: v1.1.5, https://github.com/cmdruid/frost. Source: `src/lib/refresh.ts` (gen_refresh_shares, refresh_share), `src/lib/recover.ts` (gen_recovery_shares, recover_share). Working example: `test/example/refresh.ts`.
- Bifrost CHANGELOG.md: version history v1.0.0 through v2.0.2, 716 tests.
- Bifrost issue #4: "Implement key rotation in frost library" (AustinKelsay, 2025-02-18, closed same day).
- frost2x Chrome Web Store: https://chromewebstore.google.com/detail/frost2x/gpbndcgoaehgeckcfmmbmaaaeljnaiof (21 users, 0 ratings, v0.2.0, fetched 2026-03-04).
- igloo-desktop GitHub releases: 13 releases, 245 total downloads across all platforms (fetched 2026-03-04).
- igloo-desktop README FAQ "Key Rotation" section: documents manual re-splitting, not cryptographic share refresh.
- nip46-bridge repo: https://github.com/FROSTR-ORG/nip46-bridge (empty, LICENSE + one-line README only, last updated 2025-02-21).
- igloo-cli README: feature checklist showing implemented and unimplemented commands (no refresh/rotate/reshare).
- npm download counts: @frostr/bifrost 624/month, @frostr/igloo-core 407/month, igloo-cli 7/month (fetched 2026-03-04).
- OpenSats twelfth wave Nostr grants: https://opensats.org/blog/twelfth-wave-of-nostr-grants
