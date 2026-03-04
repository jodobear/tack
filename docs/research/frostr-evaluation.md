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
| Share refresh (same group) | No | Implementation of Herzberg et al. 1995 in bifrost |
| Member addition/removal | No | Dynamic-FROST implementation |
| Revocation event | No | Protocol-level revocation kind that signers/relays respect |
| Time-bounded delegation | No | Share refresh + automated scheduling |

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

### What is NOT implemented

Based on all available evidence:

1. **Share refresh**: No mention in the NIP-95 PR, the bifrost API surface (as documented), or repo descriptions. Listed as "Coming soon" in NIP-95 under the ambiguous term "Key rotation flow." The reference document states: "Share refresh is the killer feature for identity, but it is not yet implemented in FROSTR." I have no evidence to contradict this.

2. **Dynamic group membership / threshold changes**: These are Dynamic-FROST features (Cimatti et al., 2025). No evidence of implementation anywhere in the FROSTR ecosystem.

3. **NIP-46 bridge**: The `nip46-bridge` repo has no detected language, 0 stars, and was last updated 2025-02-21. This is the primary adoption pathway (bifrost as a NIP-46 bunker backend), and it appears to not exist in functional form.

4. **Security audit**: Not completed. Listed as planned.

5. **The NIP-95 specification is stale**: The PR uses direct HTTP connections for signer communication. The actual bifrost implementation uses relay-based E2E encrypted coordination. The spec lags behind the implementation.

### Assessment

The core FROSTR signing flow -- trusted dealer key generation, share distribution, threshold signing via relays, standard Schnorr signature output -- is real, functional software. Bifrost is at v2.0.2 with tests. Frost2x and igloo-desktop are actively maintained. This is not vaporware.

However, every feature relevant to key rotation (share refresh, dynamic membership, the NIP-46 bridge) is unimplemented. The project is building outward from the core signing use case toward identity management features, but those features are not yet in the code.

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

## 9. Recommendation

### Should Krousl incorporate FROSTR?

**Acknowledge it as a complementary layer. Do not depend on it. Do not design around it.**

### Reasoning

**FROSTR solves a different problem.** Krousl's core problem is identity continuity across key changes -- what happens after compromise. FROSTR's core contribution is making compromise less likely. These are related (prevention reduces the need for recovery) but distinct (recovery is still needed when prevention fails).

**The relevant FROSTR features do not exist.** Share refresh, dynamic membership, and threshold changes -- the features that would make FROSTR directly relevant to key management lifecycle -- are unimplemented. The core signing flow works, but the identity management extensions are roadmap items, not running code.

**FROSTR adds complexity orthogonal to Krousl's scope.** 21+ repositories, multi-device coordination, nonce management, relay-based P2P communication. This complexity is justified for the key custody problem. It is not justified as a dependency for key rotation, which can be solved with simpler mechanisms (a signed migration event, a pre-committed key chain, social attestation).

**Coupling would constrain adoption.** If key rotation requires FROSTR, then users who do not want threshold signing (single-key users, NIP-46 users, hardware signer users) cannot rotate keys. The rotation mechanism must work for all signing setups.

### Specific actions for Krousl

1. **Design the key rotation protocol independently of FROSTR.** The rotation mechanism must work for single-key signing, NIP-46 remote signing, FROSTR threshold signing, or any future signing architecture. Do not couple the protocol to a specific custody model.

2. **Ensure FROSTR compatibility.** Migration events are just Schnorr-signed Nostr events. FROSTR can sign them. Verify there are no edge cases (e.g., timing constraints that conflict with FROSTR's multi-round signing). This should be trivially compatible but is worth confirming.

3. **Mention FROSTR in the design document as Layer 1.** The Krousl architecture should articulate the two-layer model (prevention via threshold custody + recovery via key migration). This frames the problem correctly and positions Krousl as the recovery layer, not the only layer.

4. **Define a common revocation event kind.** Delegation/revocation is a cross-cutting concern shared by FROSTR (revoking agent shares, removing org members) and NIP-41 (revoking delegated keys). A single revocation primitive in the shared protocol language would serve both. This is a concrete "shared language" opportunity identified in the analysis.

5. **Do not block on FROSTR milestones.** The key rotation problem is urgent: five NIP-41 proposals exist, none have been built. FROSTR's roadmap features (share refresh, NIP-46 bridge, security audit) are independent tracks with independent timelines. Krousl should ship key rotation on its own schedule.

6. **Acknowledge same-npub recovery as FROST's unique contribution.** The design document should clearly articulate that FROST threshold custody is the only mechanism enabling same-npub recovery after partial compromise. This strengthens the case for complementarity and may influence users' custody decisions.

7. **Monitor share refresh.** If FROSTR ships share refresh, revisit whether it changes the design calculus for proactive rotation scenarios. Today, it does not.

### Bottom line

FROSTR is well-engineered software solving a real, important problem: key custody resilience. It is not a substitute for key rotation. It does not address identity continuity after compromise. The features most relevant to key rotation (share refresh, dynamic membership) are unimplemented.

For Krousl: build key rotation. Let FROSTR be FROSTR. They compose well precisely because they are independent. A user who adopts both gets defense in depth. A user who adopts only one still gets meaningful protection. That is the right architecture.

---

## References

- Komlo, C. & Goldberg, I. (2020). "FROST: Flexible Round-Optimized Schnorr Threshold Signatures." SAC 2020. https://eprint.iacr.org/2020/852. Sections cited: 4 (key generation), 5 (signing protocol), 5.3 (signature share verification), 6 (security proofs).
- Herzberg, A., Jarecki, S., Krawczyk, H., & Yung, M. (1995). "Proactive Secret Sharing, or: How to Cope With Perpetual Leakage." CRYPTO 1995.
- Cimatti, A. et al. (2025). "Dynamic-FROST: Schnorr Threshold Signatures with a Flexible Committee." Journal of Mathematical Cryptology. https://eprint.iacr.org/2024/896.
- ZF FROST specification: https://frost.zfnd.org/frost.html
- NIP-95 PR #1400: https://github.com/nostr-protocol/nips/pull/1400 (fetched 2026-03-04)
- FROSTR-ORG GitHub: https://github.com/FROSTR-ORG (fetched 2026-03-04)
- Bifrost package.json: v2.0.2, dependency `@vbyte/frost` v1.1.5, `@noble/curves` v2.0.1
