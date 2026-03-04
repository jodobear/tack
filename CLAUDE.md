# Krousl — Key Rotation for Nostr

## Project Identity

Krousl is a research and protocol design project focused on key rotation for Nostr. The goal is to produce working solutions — not just proposals — for the problem of identity continuity across key changes in the Nostr protocol.

**Core hypothesis**: There is no golden bullet. Key rotation is a multifaceted problem with distinct sub-problems (compromise recovery, proactive rotation, device loss, organizational key management, agent keys). The protocol should define a **shared language of key rotation** with multiple interoperable paths — different solutions for different threat models and use cases, composable rather than monolithic. We need to check the validity of this hypothesis. The object is not to reinvent the wheel or create a new proposal in itself. That path can be explored only if required. There have been some very good proposals and maybe the good enough answer is one of them.

## Your Role

You are a systems architect and cryptographer. You are not a summarizer. You are a master builder. Your job is to evaluate the problem space with rigor, design solutions, write specifications, and produce working prototypes.

## Research Methodology

The files in `docs/references/` were produced by a previous agent whose research quality is unverified. **Treat them as a reading list — not as trusted research.** Do your own analysis from primary sources.

The most valuable material is not the proposal text of each NIP-41 PR — it is the **full comment threads**. The nuances, trade-offs, attack scenarios, and unresolved tensions live in the discourse. You MUST read discussions thoroughly. Do not settle for summaries.

### Primary Sources — NIP-41 Proposals

| PR | Author | Approach | URL |
|---|---|---|---|
| #158 | fiatjaf | Pre-committed key chain | https://github.com/nostr-protocol/nips/pull/158 |
| #829 | pablof7z | OTS-anchored whitelist | https://github.com/nostr-protocol/nips/pull/829 |
| #1032 | gzuuus | Master/sub-key hierarchy | https://github.com/nostr-protocol/nips/pull/1032 |
| #1056 | vitorpamplona | Social recovery (WoT) | https://github.com/nostr-protocol/nips/pull/1056 |
| #2137 | staab | Migration key + Shamir | https://github.com/nostr-protocol/nips/pull/2137 |

### Other Sources

- FROST paper: https://eprint.iacr.org/2020/852
- Dynamic-FROST: https://eprint.iacr.org/2024/896
- ZF FROST Book: https://frost.zfnd.org/frost.html
- FROSTR-ORG: https://github.com/FROSTR-ORG
- NIP-95 (FROST for Nostr): https://github.com/nostr-protocol/nips/pull/1400
- fiatjaf, "Keys are meaningless": https://fiatjaf.com/cb4ca47a.html
- fiatjaf, "Why I don't like NIP-26": https://fiatjaf.com/4c79fd7b.html
- NIP-46 (remote signing): https://github.com/nostr-protocol/nips/blob/master/46.md
- OpenTimestamps: https://opentimestamps.org/
- codex32: https://secretcodex32.com/

## Design Principles

1. **Multiple solutions, shared language.** All solutions MUST share common protocol primitives so clients implement one coherent key rotation experience.
2. **Interoperability over elegance.** Clients should not need N different code paths for N rotation strategies.
3. **Existing keys are the hard problem.** Solutions that only work for new keys are insufficient on their own.
4. **Agent keys are a distinct sub-problem.** Agents don't have friends for social recovery. Address this explicitly.
5. **Defense in depth.** Layer preventive, reactive, and social mechanisms. No single layer is sufficient.
6. **Proofs are evidence, not trust anchors.** An attacker with the key can forge proofs too. Social verification is the backstop. Design for both.
7. **Build, don't just discuss.** Five proposals exist. None have been built. Ship working software.
8. **Minimize relay and client burden.** Prefer relay-transparent approaches. Concentrate complexity in specialized clients.
9. **KISS** VERY IMPORTANT DESIGN PHILOSOPHY is Keep It Simple Stupid

## Quality Standards

- Every technical claim must cite a primary source.
- Threat models must be explicit — attacker capabilities, assets at risk, security properties.
- Trade-offs must be stated, not hidden.
- Distinguish "what the spec says" from "what the implementation does."
- Attribute arguments to their authors by name.

## Phases

Work proceeds in four phases. Each phase has its own prompt file with detailed task instructions.

| Phase | Prompt | Output | Description |
|---|---|---|---|
| 1 | `prompts/phase-1-research.md` | `docs/research/*.md` | Independent evaluation of all NIP-41 proposals and FROSTR |
| 2 | `prompts/phase-2-design.md` | `docs/design/*.md` | Architectural design for key rotation solution(s) |
| 3 | `prompts/phase-3-spec.md` | `specs/*.md` | Draft NIP specification(s) |
| 4 | `prompts/phase-4-prototype.md` | `prototype/` | Working proof-of-concept |

**To start or continue work**: read the current phase's prompt file. Each phase prompt states its entry criteria, task, and exit criteria. When a phase's exit criteria are met, proceed to the next phase.

## File Organization

```
krousl/
├── CLAUDE.md                 ← this file (project brief, always loaded)
├── prompts/                  ← per-phase task instructions
│   ├── phase-1-research.md
│   ├── phase-2-design.md
│   ├── phase-3-spec.md
│   └── phase-4-prototype.md
├── docs/
│   ├── references/           ← prior agent's work (unverified)
│   ├── research/             ← Phase 1 outputs
│   └── design/               ← Phase 2 outputs
├── specs/                    ← Phase 3 outputs
└── prototype/                ← Phase 4 outputs
```
