# NIP-41 Demo UI Redesign — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Rewrite the web inspector into a scenario-guided presentation tool with manual step buttons, event cards with njump links, and 6 scenarios.

**Architecture:** Single-file rewrite of `web/index.html`. Add `neventEncode` export to `web-entry.ts`. No server changes.

**Tech Stack:** Vanilla HTML+JS, nostr-tools, existing IdentityStore/EventInterpreter

---

### Task 0: Add neventEncode to browser bundle

**Files:**
- Modify: `prototype/src/web-entry.ts`

**Step 1:** Add `neventEncode` to nip19 exports:
```typescript
export { npubEncode, nsecEncode, neventEncode } from "nostr-tools/nip19";
```

**Step 2:** Rebuild bundle:
```bash
cd prototype && bun run build:web
```

**Step 3:** Verify:
```bash
grep neventEncode web/bundle.js | head -1
```
Expected: appears in bundle.

**Step 4:** Run tests:
```bash
bun test
```
Expected: 47 pass.

---

### Task 1: Rewrite index.html — Complete scenario-guided UI

**Files:**
- Rewrite: `prototype/web/index.html`

This is a full rewrite. The file structure:

#### HTML Structure

```html
<div id="app">
  <!-- Topbar: scenario selector + reset + relay dots -->
  <div id="topbar">
    <span>NIP-41 Key Rotation Demo</span>
    <select id="scenario-select">...</select>
    <select id="demo-set-select">...</select>
    <button id="btn-reset">Reset</button>
    <span id="relay-status">...</span>
  </div>

  <!-- Scenario narration + action buttons -->
  <div id="scenario-panel">
    <div id="scenario-header"><!-- title + step counter --></div>
    <div id="scenario-narration"><!-- 1-2 sentence explanation --></div>
    <div id="scenario-actions"><!-- step buttons --></div>
  </div>

  <!-- Main content: actors | events + state -->
  <div id="main">
    <div id="sidebar"><!-- actor cards --></div>
    <div id="right">
      <div id="feed"><!-- event cards with njump --></div>
      <div id="inspector"><!-- state JSON --></div>
    </div>
  </div>

  <!-- Dispute bar (same as before) -->
  <div id="dispute-bar">...</div>
</div>
```

#### CSS Changes

- New `#scenario-panel` styles: dark background, border-bottom, padding
- New `.scenario-btn` styles: large, color-coded action buttons
- New `.event-card` styles: bordered card with event JSON, copy button, njump link
- New `.tag-annotation` styles: inline explanation of what each tag means
- Keep existing identity card, dispute bar, feed styles (refined)
- `.scenario-btn:disabled` greyed out style for locked steps

#### JavaScript Architecture

**Scenario definitions** — Array of scenario objects:
```javascript
const SCENARIOS = [
  {
    id: "happy-migration",
    title: "Happy Migration",
    description: "Chuck loses his key. Not-Chuck, the pre-authorized recovery key, takes over.",
    steps: [
      {
        narration: "First, we publish profiles for our 3 actors and connect to live Nostr relays.",
        buttons: [{ label: "Publish Profiles", action: "publishProfiles", color: "#1a237e" }],
      },
      {
        narration: "Chuck whitelists Not-Chuck as his recovery key (kind:1776) and timestamps it via OpenTimestamps (kind:1040). This is the pre-rotation commitment — insurance created BEFORE anything goes wrong.",
        buttons: [{ label: "Chuck whitelists Not-Chuck", action: "publishLegitWhitelist", color: "#9c27b0" }],
      },
      {
        narration: "Chuck's key is compromised! Not-Chuck activates the recovery by publishing a migration claim (kind:1777). This starts the dispute period — 42 seconds in our demo, 21 days in production.",
        buttons: [{ label: "Not-Chuck claims Chuck's identity", action: "publishLegitMigration", color: "#1b5e20" }],
      },
      {
        narration: "The dispute period is running. Any competing claim can be submitted during this window. If none arrives, the migration is accepted.",
        buttons: [{ label: "Wait for dispute period...", action: "waitForDispute", color: "#555" }],
      },
      {
        narration: "Migration accepted! Not-Chuck is now recognized as Chuck's successor. Let's prove it — post a note as Not-Chuck and see it attributed to Chuck's identity.",
        buttons: [
          { label: "Post 'GM!' as Not-Chuck", action: "postAsRecovery", color: "#1b5e20" },
        ],
      },
    ],
  },
  // ... more scenarios
];
```

**Key functions:**

- `loadScenario(id)` — Resets state, loads demo set, renders scenario panel
- `advanceStep()` — Enables next step's buttons after current completes
- `executeAction(action)` — Switch on action name, creates/publishes events
- `addEventCard(event, annotations)` — Rich event card with JSON, copy, njump
- `njumpUrl(event)` — Creates `https://njump.me/{nevent}` URL with relay hints
- `copyToClipboard(text)` — Copies event ID to clipboard
- `resetAll()` — Clears store, interpreter, feed, subscriptions, step counter

**Event card rendering:**
```
┌─ kind:1776 Whitelist ────────────────────────────┐
│ id: cd03395ecdf48470...          [Copy ID] [njump]│
│                                                    │
│ pubkey: 7ffd48c3... (Chuck)                       │
│ tags:                                              │
│   ["p", "e6b207..."]  → recovery key (Not-Chuck)  │
│   ["alt", "pubkey whitelisting event"]             │
│ sig: 9bb4c4d9...                                   │
│                                                    │
│ ▼ Full JSON                                        │
└────────────────────────────────────────────────────┘
```

**All 6 scenarios with their steps:**

1. **Happy Migration** (5 steps above)

2. **Attacker Defeated** (6 steps):
   - Publish profiles
   - Chuck whitelists both Not-Chuck AND Evil-Chuck (show both kind:1776 + kind:1040)
   - Evil-Chuck claims Chuck's identity (kind:1777)
   - Not-Chuck counter-claims (COMPETING detected)
   - OTS resolves — Not-Chuck wins (earlier timestamp)
   - Post as Not-Chuck → shows as Chuck

3. **Attacker Wins** (5 steps):
   - Publish profiles
   - Setup with MOCK OTS: Evil-Chuck's whitelist gets earlier timestamp
   - Evil-Chuck claims identity
   - Not-Chuck counter-claims (COMPETING)
   - OTS resolves — Evil-Chuck wins. Narration: "The protocol is fair — earliest timestamp wins, regardless of intent."

4. **Withholding Defense** (4 steps):
   - Publish profiles + whitelists
   - Attacker publishes kind:1777 with old created_at
   - Show: firstSeenAt = NOW, dispute starts from NOW not created_at
   - Narration explains defense

5. **Chain Migration A→B→C** (6 steps):
   - Publish profiles for A, B, C
   - A whitelists B
   - B claims A (migration accepted via fast-forward)
   - B whitelists C
   - C claims B (migration accepted)
   - C posts → resolves through chain to A

6. **Free Play** — All buttons available, manual control

#### njump integration

Every event published to relays gets a clickable njump link:
```javascript
function njumpUrl(event) {
  const nevent = neventEncode({
    id: event.id,
    relays: RELAYS.slice(0, 2),
    author: event.pubkey,
    kind: event.kind,
  });
  return `https://njump.me/${nevent}`;
}
```

Events created with mock data (local only, not on relays) show "LOCAL ONLY" badge instead of njump link.

---

### Task 2: Build, test, commit

**Step 1:** Rebuild bundle:
```bash
cd prototype && bun run build:web
```

**Step 2:** Run tests:
```bash
bun test
```
Expected: 47 pass.

**Step 3:** Commit:
```bash
git add prototype/src/web-entry.ts prototype/web/index.html
git commit -m "feat: scenario-guided demo UI with njump links"
```

---

### Task 3: Manual smoke test

Start the server and verify each scenario works:
```bash
cd prototype && bun run web
```

Check:
- Scenario selector populates
- Each scenario's steps execute in order
- Event cards show with njump links
- Copy ID button works
- njump links open correct events
- Identity cards update
- Dispute bar works
- Reset clears everything
- Free play mode works
