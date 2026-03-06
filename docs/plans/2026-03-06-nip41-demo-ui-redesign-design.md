# NIP-41 Demo UI Redesign — Design

**Date:** 2026-03-06
**Status:** Approved
**Audience:** Live presentation (meetup/conference)
**Scope:** Core 3 scenarios + edge cases (~7 min demo)
**Tech:** Focused update to existing vanilla HTML+JS SPA

## Problem

Current web inspector is a raw developer tool with 2 hardcoded buttons, no narrative, no guidance, no njump verification links, and can only demo 1 outcome (legitimate wins). A presenter can't tell the NIP-41 story.

## Solution

Scenario-guided demo with manual step buttons, event cards with njump links, and 6 scenarios covering happy path through edge cases.

## Layout

```
┌──────────────────────────────────────────────────────────────┐
│  NIP-41 Key Rotation Demo          [Scenario ▼]  [⟲ Reset]  │
├──────────────────────────────────────────────────────────────┤
│  SCENARIO 2: Attacker Defeated                    Step 3/6   │
│  Evil-Chuck compromised Chuck's key and created their own    │
│  whitelist. But Chuck's was timestamped FIRST...             │
│                                                              │
│  [▶ Evil-Chuck claims Chuck's identity]                      │
│  [▶ Not-Chuck counter-claims]           ← greyed until prev  │
├──────────────┬───────────────────────────────────────────────┤
│  ACTORS      │  EVENTS (most recent first)                   │
│  Chuck       │  ┌─ kind:1777 Migration ──────────────────┐  │
│  ● competing │  │ id: a8f3c...              [📋] [njump↗]│  │
│              │  │ tags: [["p","7ff.."],["e","2cc.."]]     │  │
│  Not-Chuck   │  └────────────────────────────────────────┘  │
│  ● none      │                                               │
│              ├───────────────────────────────────────────────┤
│  Evil-Chuck  │  STATE (Chuck)                                │
│  ● none      │  { migrationStatus: "competing", ... }        │
├──────────────┴───────────────────────────────────────────────┤
│  ⚠ DISPUTE  ████████░░░░ 18s/42s   Evil vs Not-Chuck        │
└──────────────────────────────────────────────────────────────┘
```

## Scenarios

### 1. Happy Migration (5 steps)
1. Meet the actors — profiles published, explain roles
2. Chuck whitelists Not-Chuck — kind:1776 + kind:1040
3. Not-Chuck claims identity — kind:1777, dispute starts
4. Dispute period expires — 42s, migration accepted
5. Identity continuity — post as Not-Chuck, shows as Chuck

### 2. Attacker Defeated (6 steps)
1. Setup — profiles + both whitelists (legit earlier, evil later)
2. Show both whitelists with OTS timestamps
3. Evil-Chuck claims identity — kind:1777
4. Not-Chuck counter-claims — COMPETING
5. OTS resolves — Not-Chuck wins (earlier timestamp)
6. Post-resolution — Evil dropped

### 3. Attacker Wins (5 steps)
Flipped mock OTS timestamps. Evil has earlier timestamp. Proves protocol fairness.

### 4. Withholding Defense (4 steps)
Attacker holds aged events, publishes at once. Client uses firstSeenAt.

### 5. Chain Migration A→B→C (5 steps)
A→B accepted, B whitelists C, C claims B, C posts → resolves to A.

### 6. Free Play
Raw inspector mode, all manual controls available.

## Event Cards

Each published event shows:
- Kind label + color
- Full event JSON (collapsible)
- Tag annotations (human-readable meaning)
- Copy ID button (clipboard)
- njump link using nevent bech32 encoding with relay hints
- "local only" badge for mock events

## Real vs Mock

| Element | Real (njump verifiable) | Mock (local only) |
|---|---|---|
| Profiles, whitelists, migrations, notes | Yes | — |
| OTS proofs from demo-prepared sets | Yes | — |
| Scenario 3/4 flipped OTS timestamps | — | Yes (mock) |

## Files Changed

- `prototype/web/index.html` — major rewrite of HTML + JS
- `prototype/web.ts` — no changes expected
- `prototype/src/web-entry.ts` — may need nevent encoding export
