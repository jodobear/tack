# Krousl — Key Rotation for Nostr

## Project State

Phases 1 (research) and 2 (design) are complete. Research outputs are in `docs/research/`. We are now in Phase 3 (specification).

## What We're Building

Two complementary NIP implementations, in order:

1. **#829** (pablof7z) — Pre-rotation commitment with OTS timestamping. `kind:1776` + `kind:1777`. Implement as-is with one change: 21-day observation window (SHOULD) instead of 60 days. Cryptographic key rotation mechanism.

2. **#1056** (vitorpamplona) — Social key migration via WoT. `kind:18`. Implement as-is. Social migration for keys without prior setup.

These are separate NIPs for separate use cases. Each event kind has one clear meaning.

## Primary Sources

| PR | Author | Spec | URL |
|---|---|---|---|
| #829 | pablof7z | `docs/research/raw/pr-829.md` | https://github.com/nostr-protocol/nips/pull/829 |
| #1056 | vitorpamplona | `docs/research/raw/pr-1056.md` | https://github.com/nostr-protocol/nips/pull/1056 |

## Design Principles

1. **KISS.** Keep it simple.
2. **As-is.** Honor the original proposals. Don't modify unnecessarily.
3. **Build, don't just discuss.** Ship working software.
4. **Relays stay dumb.** No relay-side validation.
5. **Trade-offs must be stated, not hidden.**

## Technical

- always use hzrd/applesauce as TS Nostr library
- always use bun

## Phases

| Phase | Status | Output |
|---|---|---|
| 1 Research | Complete | `docs/research/*.md` |
| 2 Design | Complete | `docs/research/key-rotation-architecture.md` |
| 3 Spec | **Current — #829 first, then #1056** | `specs/*.md` |
| 4 Prototype | Pending | `prototype/` |

**To start or continue work**: read the current phase's prompt file in `prompts/`.

## File Organization

```
krousl/
├── CLAUDE.md                 ← this file
├── prompts/                  ← per-phase task instructions
├── docs/
│   ├── references/           ← prior agent's work (unverified)
│   └── research/             ← Phase 1 & 2 outputs
├── specs/                    ← Phase 3 outputs
└── prototype/                ← Phase 4 outputs
```
