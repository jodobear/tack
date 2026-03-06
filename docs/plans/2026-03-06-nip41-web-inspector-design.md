# NIP-41 Developer Inspector — Design

**Date:** 2026-03-06
**Status:** Approved
**Audience:** Developer tool for NIP-41 implementers
**Tech:** Vanilla HTML+JS, bun-bundled SPA, live relay connection

## Decisions

| Question | Choice |
|----------|--------|
| Audience | Developer tool (functional over pretty) |
| Data source | Live relay connection (browser connects directly) |
| Framework | Vanilla HTML + JS (no React/Svelte) |
| Architecture | Bun-bundled SPA (Approach A) |

## Architecture

```
┌─────────────────────────────────────────────┐
│  Browser (index.html + bundle.js)           │
│                                             │
│  nostr-tools SimplePool ──→ Relays (WSS)    │
│       ↓                                     │
│  EventInterpreter → IdentityStore           │
│       ↓                                     │
│  UI Panels (DOM manipulation)               │
│                                             │
│  OTS verify ──→ POST /api/ots ──→ bun server│
└─────────────────────────────────────────────┘
```

**`web.ts`** — Bun HTTP server:
1. Serves `web/index.html` (the SPA)
2. Serves `web/bundle.js` (bun-built from `src/`)
3. `POST /api/ots-verify` — accepts base64 OTS proof + digest, returns timestamp (Node-only OTS lib)
4. `GET /api/demo-sets` — returns prepared demo JSON files for loading pre-confirmed events

## Panel Layout

```
┌──────────────────────────────────────────────────┐
│  [Relay ●●○]  [Pubkeys]  [Demo ▼]  [Post as ▼]  │
│                            [Hello I'm Chuck] [⏎] │
├────────────────────┬─────────────────────────────┤
│                    │                             │
│   Identity Cards   │      Event Feed            │
│                    │   (scrolling, color-coded)  │
│  ┌──────────────┐  │                             │
│  │ Chuck        │  │  WHITELIST  npub1abc...     │
│  │ npub1abc...  │  │  OTS       attests abc...   │
│  │ Status: ●    │  │  MIGRATION *** COMPETING ** │
│  │ Whitelists: 2│  │  NOTE      Chuck: "GM"      │
│  │ Migration: — │  │                             │
│  └──────────────┘  │                             │
│                    │                             │
│  ┌──────────────┐  ├─────────────────────────────┤
│  │ Not-Chuck    │  │                             │
│  │ npub1def...  │  │   State Inspector          │
│  │ Status: ●    │  │  (JSON tree of selected    │
│  └──────────────┘  │   identity's full record)  │
│                    │                             │
├────────────────────┴─────────────────────────────┤
│  Dispute Timer: ████████░░░░░░ 18s / 42s         │
│  Competing: npub1def (OTS: block 890123)         │
│          vs npub1ghi (OTS: block 890456)         │
│  Winner: npub1def (earlier timestamp)            │
└──────────────────────────────────────────────────┘
```

## Panels

### 1. Identity Cards (left sidebar)

One card per known identity from `store.getAllIdentities()`.

- Name, short npub, migration status badge
- Badge colors: green=active, yellow=pending, red=competing, blue=accepted
- Whitelist count, migration chain if any
- Click to select → populates State Inspector

### 2. Event Feed (top right)

Scrolling log of all processed events.

- Color-coded by kind: 1776=purple, 1040=orange, 1777=red, 0=gray, 1=white
- Each row: `[kind] [short description] [timestamp]`
- Click to expand → full event JSON
- Filter by kind or pubkey

### 3. State Inspector (bottom right)

Selected identity's full `Identity` object as collapsible JSON tree.

- Whitelists array, migrations array, status
- Updates live as events arrive
- Shows `resolveIdentity()` chain if migrations exist

### 4. Dispute Bar (bottom)

Only visible when any identity has `migrationStatus === "competing"` or `"pending"`.

- Progress bar showing dispute timer countdown
- Lists competing claims with OTS timestamps
- Shows winner when resolved

### 5. Quick Post Box (top bar, right side)

Compose and publish notes as any loaded identity.

- **Npub selector:** dropdown of all loaded identities (from demo sets or manually added)
- **Text input:** one-line message field (e.g., "GM!" or "Hello I'm Chuck")
- **Send button:** signs kind:1 note with selected identity's secret key, publishes to all connected relays
- Posted note appears immediately in Event Feed and is processed by EventInterpreter
- After migration, posting as the new key shows the note attributed to the old identity name — this is the key identity continuity test

## Controls (top bar)

- **Relay status:** green/red dots for each connected relay
- **Pubkey filter:** paste pubkeys to watch (pre-filled from demo sets)
- **Demo Sets dropdown:** load `demo-prepared-*.json` — auto-fills pubkey filter, publishes pre-confirmed events to relays on demand
- **Publish button:** manually publish events from demo sets (step through scenarios)
- **Quick Post:** npub selector + text input + send (see Panel 5 above)

## Data Flow

1. Browser creates `SimplePool`, connects to relays
2. Subscribes to kinds 0, 1, 1776, 1040, 1777 filtered by watched pubkeys
3. Events → `EventInterpreter.handleEvent()` → log string + store update
4. UI polls `store.getAllIdentities()` on each event + 1s tick interval
5. OTS verification: `fetch('/api/ots-verify', { body: proof })` → server returns timestamp
6. Dispute timer reads from `MigrationRecord.firstSeenAt` + `disputePeriodMs`

## Files

```
prototype/
├── web.ts              ← bun HTTP server (serves files + OTS API)
├── web/
│   ├── index.html      ← single-page app (HTML + CSS + JS)
│   └── bundle.js       ← bun build output (generated, gitignored)
└── src/
    └── web-entry.ts    ← browser entry point (exports store, interpreter, pool)
```

## Trade-offs

| Decision | Trade-off |
|----------|-----------|
| Browser-side relay connection | Can inspect in devtools, but browser must handle WebSocket |
| Server-side OTS only | `@lacrypta/typescript-opentimestamps` uses Node crypto; keeps browser bundle clean |
| Vanilla JS | No reactivity framework — must manually update DOM on state change. Fine for developer tool. |
| Single HTML file | All CSS inline. Gets unwieldy past ~500 lines but acceptable for prototype. |
| Reuse IdentityStore | Must ensure no Node-only imports leak into browser bundle |
