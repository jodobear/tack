# Captain's Talk — SEC-06: Identity & Signers

## Part 1: Introduction (~3 min)

[YOUR INTRO — who you are, your background, what SEC-06 is about, the cohort theme: Identity & Signers]

---

## Part 2: Keys, Identity, and the Problem (~10 min)

In Nostr, your key *is* your identity. Keypairs are also cheap - unlimited.

But a key is just a number. fiatjaf said [keys are meaningless](https://fiatjaf.com/cb4ca47a.html) — and he's right. What matters is what got attached to it: the social graph, the trust, the prrof of work. You build it over months and years and it accumulates proof of work the longer it lives. It starts having a life of its own — followers, highlights, reputation, funds — and it stops being disposable. It becomes a thing with soul you have to take care of. But all of that is pinned to this one artifact, and the protocol has no concept of continuity beyond it.

We have this in Bitcoin as well - lose your keys, lose your bitcoin. But the problem is less acute there. Bitcoin keys can sit in cold storage. You don't sign a hundred, a thousand bitcoin txs a day. In Nostr, your keys always have to be available to sign. You could be signing a million events a day. And the way signing UX is right now, it's a hot key bonanza for hackers.

We have a long way to go. Some of the open problems are related to hardware signers, signing UX, remote signing, key relationships, signing policies — especially now as agents are clawing all over everyone's world.

This week though I'd like to draw your attention to the question: "What happens to your identity when you lose your key? How do you prove a new key is still you?" Today, the answer is: you start over. New key, zero followers, no history. And if your key is compromised - what then? How do you signal that to the world?

If Nostr aspires to be the foundational communications protocol that people actually depend on - where real communities form, where value flows, where agents have their wild west dramas - it needs to solve this. Without it Nostr is just a cool experiment and cannot be considered a serious protocol.

We need is a way to prove identity continuity across key changes. A way to say "this new key is the same identity as that old key" - and have the protocol understand and respect that claim.

---

## Part 3: The NIP-41 Discourse (~10 min)

There have been many attempts to address this issue and all have had different approaches and what i want to do today is go through them at a high level to provide a starting point.

**[#158](https://github.com/nostr-protocol/nips/pull/158) — fiatjaf, 2023. Pre-committed key chain.**

Pre-generate 256 keys from a seed at creation time. Each one cryptographically commits to the next. If your key is compromised, you prove succession with pure math. No external dependencies, no social proof, no waiting period. A single invalidation event is self-proving.

```
SETUP (one-time):

  Seed ──BIP-32──▶ generates all 256 keys at once (same level, different indices)

  Keys are then linked into a commitment chain:
  Key₀ ──commits to──▶ Key₁ ──commits to──▶ ... ──▶ Key₂₅₅
   │
   start here

ON COMPROMISE (Key₀ leaked):

  Key₁ signs kind:13 → "I am the successor of Key₀"
  Verification: pure math, single computation, no external dependency
```

The problem: new keys only — can't help existing Nostr identities. Max 255 rotations. A working prototype was built, the crypto checked out — but it was closed as too restrictive on its own.

---

**[#829](https://github.com/nostr-protocol/nips/pull/829) — pablof7z, 2023. OTS-anchored whitelist.**

Whitelist a backup key ahead of time, anchor it to Bitcoin via OpenTimestamps. Competing migration claims? Earliest timestamp wins. Any existing Nostr user can set this up today.

```
SETUP (ahead of time):

  Key A (current) → publishes whitelist: "Key B is my backup"
                     → OTS-stamped on Bitcoin (proves when it was declared)

ON COMPROMISE:

  Key B → claims migration, references the whitelist + OTS proof
       → 60-day dispute window
            ├── competing claim with earlier OTS proof? → that one wins
            └── no competing claim? → clients auto-follow Key B
```

The problem: 60-day waiting period where your identity's in limbo. And if you *haven't* set up a whitelist before you're compromised, the attacker can set one up first. Got three approvals from core contributors but stalled — no one built it.

---

**[#1032](https://github.com/nostr-protocol/nips/pull/1032) — gzuuus, 2024. Master/sub-key hierarchy.**

Inspired by GPG and TLS certificate hierarchies. Cold master key stays offline. Hot sub-keys handle daily use. If a sub-key is compromised, the master just announces a new one — instant rotation, no waiting.

- Master keypair stored cold — never touches a hot environment, serves as source of truth
- Sub-keys derived via BIP-32 for daily signing (posts, DMs, zaps)
- Master publishes kind:1776 declaring which sub-key is active
- Sub-key's kind:0 metadata references master — clients can verify the link
- On sub-key compromise: master publishes new kind:1776, instant rotation
- On master key compromise: kind:1777 revocation with checkpoint preimage + optional witness voting (>51% of designated witnesses)
- "Secure checkpoint" (kind:1775) — hashed secret + OTS anchor, published ahead of time as revocation proof

```
  Master Key (cold storage, never touches a hot environment)
       │
       ├── announces: "Active sub-key is: Sub-Key A"
       │                    │
       │                    ▼
       │              Sub-Key A (daily use — posts, DMs, zaps)
       │
       └── ON COMPROMISE of Sub-Key A:
             Master announces: "Active sub-key is now: Sub-Key B"
             → instant rotation, no waiting period

  MASTER KEY COMPROMISED:
       → checkpoint proof + optional witness voting
```

The problem: most complex of the five proposals — master keys, sub-keys, checkpoints, witness voting. The BIP-32 hardened derivation needed for security made public verifiability of the master-sub relationship awkward (worked around via explicit announcements, but added complexity). fiatjaf called it "confusing." When #1056 offered a simpler alternative, gzuuus himself agreed the complexity wasn't justified and closed it — suggesting the right path was: migrate first (#1056), then layer proofs on top.

---

**[#1056](https://github.com/nostr-protocol/nips/pull/1056) — vitorpamplona, 2024. "Your friends can."**

The counterpoint to all the cryptographic approaches. Vitorpamplona's argument: proofs quickly become attack vectors — anyone with your stolen key can create them too. The only thing that can't be faked is out-of-band human verification. No proofs, no timestamps, no master keys. Just a single event declaring "I've moved," and your friends verify out-of-band. Web of trust propagation handles the rest.

His position on proofs vs. social:

> "If you rely on Web of Trust, then you don't need proofs. It's about trust on top of everything else. Sure, proofs are a datapoint in the process, but because the proofs themselves can be faked, the proofs can't be used to make any trust assessment. In fact, they can be used to diminish the need for a web of trust assessment. The proofs are just confusing."

> "Hopefully, with this PR focusing on Web of Trust, we can get to a point where new key-controlling schemes can do these migrations without any web of trust component. Those are the proofs that make sense to have."

> "The goal is to offer a way to migrate current keys to new key schemes so that we can introduce the idea of key derivation to most users today. I strongly believe that many potential identity management proposals are held back by their need to make it work with current keys."

In short: proofs are pointless for existing keys (attacker can create the same ones), but make sense for future keys designed with proper derivation from day one. #1056 is the bootstrap — social migration now, cryptographic schemes later.

- Old key signs kind:18 declaring migration to a new pubkey
- The kind:18 itself CANNOT be trusted (attacker has the same key and can publish competing ones)
- Verification is entirely social: you contact friends out-of-band (phone, in person)
- Trusted friends update their contact lists (kind:3) to follow the new key
- Friends repost the kind:18 via kind:16 (generic repost) — spreading the signal
- Other contacts see trusted people migrating and follow suit — WoT propagation
- Clients present the information; users decide whether to trust the migration
- Not a key recovery protocol — lost keys stay lost. This is migration only

```
ON COMPROMISE:

  Old Key → publishes kind:18: "I've moved to New Key"
       ⚠ can't be trusted on its own (attacker has the same key)

VERIFICATION:

  You verify out-of-band (phone, in person, etc.)
       → your friends update their contact lists
            → their contacts see them migrate → follow suit
                 → web of trust propagates
```

The problem: entirely dependent on social reach — if your friends don't see it or can't verify, no fallback. Agent keys don't have friends. melvincarvalho pointed out one bad click could nuke your identity forever. mikedilger wanted to migrate gradually (post under both keys for a while) — but vitorpamplona argued that's incompatible: if you trust kind:18, you don't need WoT confirmation; if you don't trust it, you can't trust the old key at all. Still open, and intentionally minimal — designed to unblock all the other proposals by solving the "existing keys" problem first.

---

**[#2137](https://github.com/nostr-protocol/nips/pull/2137) — staab, 2025. Migration key + Shamir sharding.**

The latest synthesis, and the most interesting structurally. The key insight: separate *authorization to migrate* from *destination of migration*. You have a dedicated migration key that can trigger rotation to a successor generated fresh at that moment — the successor never exists until you need it, so it can't be pre-compromised. The migration key itself is Shamir-sharded across trusted contacts. No mandatory waiting period. Social attestation for verification.

Staab's design rationale: pre-signing a migration event (fiatjaf's suggestion) forces you to generate the successor key eagerly and store it somewhere — exposing it to the same failure mode as your primary key. The migration key avoids this: it authorizes rotation to a successor generated fresh on demand, then gets destroyed. Single-use by design.

- Identity Key publishes kind:360 precommit declaring the Migration Key (OTS-stamped)
- Migration Key is Shamir-sharded (codex32) and distributed to trusted friends via NIP-59 gift-wrapped DMs
- On compromise: recover enough shards out-of-band → reconstitute Migration Key → generate fresh Successor Key
- Migration Key signs kind:361 migration event pointing to Successor, then is destroyed
- Successor Key publishes kind:362 claiming the identity; clients walk the chain to verify
- Social attestation layer: friends who verify out-of-band update contact lists, spreading trust signal
- Worst case: if attacker gets key material *before* user publishes precommit, attacker can execute migration first — worse than status quo

Discourse: fiatjaf pushed back on the migration key as unnecessary complexity, suggesting pre-signing with the old key instead. pablof7z wanted an explicit attestation mechanism beyond contact list changes. vitorpamplona suggested migration should only be implemented by dedicated "Vault" clients, not regular clients, due to the security risks of getting it wrong.

```
THREE KEYS:  Identity Key    (your current npub)
             Migration Key   (single-use, designated in advance)
             Successor Key   (generated fresh only when you need it)

SETUP:

  Identity Key → declares Migration Key on relay (OTS-stamped)
  Migration Key → Shamir-sharded across trusted friends

RECOVERY:

  Contact friends → recover enough shards → reconstitute Migration Key
       → generate fresh Successor Key
       → Migration Key signs migration event, then is destroyed
       → clients verify: migration signed by declared key → follow Successor
```

The problem: requires a set of trusted migration relays that won't backdate or delete events — staab envisions 10+ relays replicating via negentropy, similar to promenade coordinators or purplepag.es indexers. That's centralization pressure. Bitcoin OP_RETURN anchoring has been floated as an alternative but nobody's built it. Additionally, staab considers social key recovery alone (without cryptographic authorization) "a bridge too far" — it compromises the integrity of keys as root identity. Still open, actively discussed.

---

### Comparison

| | #158 | #829 | #1032 | #1056 | #2137 |
|---|---|---|---|---|---|
| **Approach** | Hash chain | OTS whitelist | Master/sub-key | Social recovery | Migration key + Shamir |
| **Event kinds** | `13` | `1776`, `1777` | `1775`, `1776`, `1777` | `18` | `360`, `361`, `362` |
| **Existing keys** | No | Yes | Partial | Yes | Yes |
| **Waiting period** | None | 60 days | None (secured) | Indefinite (social) | None |
| **Bitcoin dep.** | None | OTS | OTS | None | OTS |
| **Trusted relays** | No | Soft (no deletion) | Soft (no deletion) | Soft (no deletion) | Hard (migration relay set) |
| **Social graph** | No | No | Optional (witnesses) | Required | Optional |
| **Max rotations** | 255 | Unlimited | Unlimited | Unlimited | Unlimited |
| **If attacker has key** | Can't rotate (next key committed) | Can race with whitelist | Can't (if secured) | Can publish competing claim | Can hijack if no precommit |
| **Old events** | Client follows chain | Migration event links keys; ambiguous during 60-day window | Cleanest — sub-keys reference master; identity persists | Orphaned; depends on social propagation | Migration event links keys; clients walk chain |
| **Status** | Closed | Open (3 approvals) | Closed | Open | Open |

In all proposals, old events are never re-signed — they stay on relays under the old key. Clients must understand the succession mechanism to stitch history across keys.

Broadly there's two main approaches cryptographic proof of succession, and social proof; that says cryptographic tools are an illusion because an attacker with your key can use them too. Only humans can verify humans.

The practical answer though, i think, is probably both. And they're not mutually exclusive.

---

## Part 4: The Seed (~3 min)

These approaches aren't competing. They're layers.

A pre-committed key chain like #158 is self-prooving and clean for newly generated keys. For existing keys, a migration mechanism like #2137 gives you a path forward without requiring you to have planned ahead. And if you are in YOLO mode, the good old ways of social recovery as proposed in #1056 is good. In fact, #1056 is agnostic of proofs and applies in all cases.

And guess what, none of them exist as of today. Why? Nobody built it out. A lot of smart people have discussed and dissected this problem in many way and thanks to them we have a very good body of ideas and reasonings. What's needed is someone to take charge of it and build it.

The longer Nostr grows - the more people build communities, craft their identities, livelihoods, webs of trust on it - the more unacceptable it becomes that a lost device means starting from zero.

This is Sovereign ENGINEERING, we build stuff here. And so, i invite you all to explore this problem and see what we can build this week.

---

## References

**NIP-41 Proposals:**
- [#158 — Pre-committed key chain (fiatjaf, 2023)](https://github.com/nostr-protocol/nips/pull/158)
- [#829 — OTS-anchored whitelist (pablof7z, 2023)](https://github.com/nostr-protocol/nips/pull/829)
- [#1032 — Master/sub-key hierarchy (gzuuus, 2024)](https://github.com/nostr-protocol/nips/pull/1032)
- [#1056 — Social recovery (vitorpamplona, 2024)](https://github.com/nostr-protocol/nips/pull/1056)
- [#2137 — Migration key + Shamir (staab, 2025)](https://github.com/nostr-protocol/nips/pull/2137)

**Background reading:**
- [Keys are meaningless — fiatjaf](https://fiatjaf.com/cb4ca47a.html)
- [Why I don't like NIP-26 as a solution for key management — fiatjaf](https://fiatjaf.com/4c79fd7b.html)
- [Names: Decentralized, Secure, Human-Meaningful: Choose Two — Zooko](https://web.archive.org/web/20120204172516/http://zooko.com/distnames.html)
- [OpenTimestamps](https://opentimestamps.org/)
- [codex32 — Shamir secret sharing for BIP-32 seeds](https://secretcodex32.com/)
