# Phase 1: Research & Comparative Analysis

## Entry Criteria

None — this is the starting phase.

## Task

Produce two documents:
1. `docs/research/nip41-comparative-analysis.md` — independent evaluation of all five NIP-41 proposals
2. `docs/research/frostr-evaluation.md` — assessment of FROSTR's relevance to key rotation

## Workflow

### 1. Read Every PR Discussion

The five NIP-41 PRs are listed in CLAUDE.md. For each, read the proposal diff AND the full comment thread. PR review comments and issue comments are separate API endpoints — hit both:

```
gh api repos/nostr-protocol/nips/pulls/{number}/comments
gh api repos/nostr-protocol/nips/issues/{number}/comments
```

Do not skip comments. The attack scenarios, design rationale, and convergence between authors live in the discourse — not the proposal text.

### 2. Read Background Material & FROSTR Sources

Listed in CLAUDE.md under "Other Sources." For FROSTR, evaluate independently whether threshold signing / share refresh addresses any part of the key rotation problem. Do not assume it's useful or useless.

### 3. Write the Comparative Analysis

**Per proposal:**
- Mechanism summary (concise — the PR is the reference)
- Key arguments FOR from the discussion, attributed by author name
- Key arguments AGAINST from the discussion, attributed by author name
- Threat model: what it defends against, what it cannot
- Works for existing keys? Agent keys? Relay/client requirements?
- Implementation complexity (honest: "a weekend" vs. "months of coordination")

**Synthesis:**
- Where proposals overlap or conflict
- Where authors already agree (there is convergence — find it, especially gzuuus + vitorpamplona on #1032)
- Genuinely unresolved tensions
- Sub-problems not addressed by any proposal
- Whether the "shared language" hypothesis holds

**Recommendation:**
- An existing proposal is good enough (with what modifications?)
- A combination covers the problem space
- A new approach is needed (only if you show why existing ones fail)

### 4. Challenge the Core Hypothesis

CLAUDE.md states: "There is no golden bullet." Evaluate this. Maybe one proposal IS sufficient. Maybe the problem decomposes differently than assumed. Follow the evidence, not the framing.

## Critical Questions for This Phase

1. **Can an attacker with the compromised key forge any rotation proof the legitimate owner can produce?** If yes, what is the actual security value of proofs?
2. **Is there a migration mechanism for existing keys WITHOUT requiring prior setup?** #1056 says yes (social). #2137 says yes (with migration key). #158 says no. What is the real answer?
3. **Can key rotation be transparent to relays?** Relays validate `schnorr_verify(sig, event_id, pubkey)`. Changing the pubkey means relays see a "different user." Can rotation avoid breaking this?

## Exit Criteria

- Both documents written and committed
- Each proposal evaluated against its PR discussion (not just the spec text)
- A clear recommendation for Phase 2 direction stated at the end of the comparative analysis
- Summary of what the design phase should focus on
