# NIP-41 Web Inspector — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a developer tool web UI that connects to live Nostr relays, processes NIP-41 events, and displays identity state, event feeds, dispute timers, and allows posting notes as any loaded identity.

**Architecture:** Bun-bundled SPA. Browser connects directly to relays via `nostr-tools` SimplePool. `IdentityStore` and `EventInterpreter` are bundled for browser via `bun build`. OTS verification stays server-side (Node-only lib). A small bun HTTP server serves the HTML, bundle, and API endpoints.

**Tech Stack:** Bun, nostr-tools, vanilla HTML/CSS/JS, existing prototype `src/` modules.

**Design doc:** `docs/plans/2026-03-06-nip41-web-inspector-design.md`

**Security note:** This is a local developer tool, not a public-facing app. All dynamic content MUST be inserted via `textContent` or safe DOM construction (createElement + textContent). Never use innerHTML with untrusted data. The `escapeHtml()` helper exists as a safety net but prefer `textContent` directly.

---

### Task 0: Browser entry point + build script

**Files:**
- Create: `prototype/src/web-entry.ts`
- Modify: `prototype/package.json`
- Modify: `prototype/.gitignore`

**Step 1: Create browser entry point**

Create `prototype/src/web-entry.ts`:

```typescript
// Browser entry point — re-exports browser-safe modules only.
// OTS (Node-only) is excluded; use /api/ots-verify instead.

export { IdentityStore } from "./client/state";
export type { Identity, WhitelistRecord, MigrationRecord } from "./client/state";
export { EventInterpreter } from "./client/interpreter";
export { createWhitelistEvent, createMigrationEvent } from "./events";

// Re-export nostr-tools for browser use
export { SimplePool } from "nostr-tools/pool";
export { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from "nostr-tools/pure";
export type { VerifiedEvent, Event } from "nostr-tools/pure";
export { npubEncode, nsecEncode } from "nostr-tools/nip19";
```

**Step 2: Add build script to package.json**

Add to `scripts`:
```json
"build:web": "bun build src/web-entry.ts --outfile web/bundle.js --target browser --format esm",
"web": "bun run build:web && bun run web.ts"
```

**Step 3: Add web/bundle.js to .gitignore**

Append to `prototype/.gitignore`:
```
web/bundle.js
```

**Step 4: Create web/ directory and verify build**

```bash
mkdir -p prototype/web
cd prototype && bun run build:web
```

Expected: `web/bundle.js` is created with no errors. If there are Node-only imports leaking in, fix by adjusting `web-entry.ts` imports.

**Step 5: Commit**

```bash
git add src/web-entry.ts package.json .gitignore
git commit -m "feat(web): browser entry point and build script"
```

---

### Task 1: Web server + minimal HTML shell

**Files:**
- Create: `prototype/web.ts`
- Create: `prototype/web/index.html`

**Step 1: Create bun HTTP server**

Create `prototype/web.ts`:

```typescript
// web.ts — Bun HTTP server for NIP-41 Web Inspector
// Serves: static files from web/, API endpoints for OTS + demo sets

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const PORT = 3041;
const WEB_DIR = join(import.meta.dir, "web");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
};

function serveStatic(path: string): Response | null {
  const filePath = join(WEB_DIR, path === "/" ? "index.html" : path);
  if (!existsSync(filePath)) return null;
  const ext = filePath.slice(filePath.lastIndexOf("."));
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
  return new Response(readFileSync(filePath), {
    headers: { "Content-Type": contentType },
  });
}

function getDemoSets(): object[] {
  const sets: object[] = [];
  const files = readdirSync(".")
    .filter((f) => f.match(/^demo-prepared-\d+\.json$/))
    .sort();
  for (const file of files) {
    try {
      sets.push(JSON.parse(readFileSync(file, "utf-8")));
    } catch {
      // skip invalid
    }
  }
  return sets;
}

const server = Bun.serve({
  port: PORT,
  fetch(req) {
    const url = new URL(req.url);

    // API: list demo sets
    if (url.pathname === "/api/demo-sets") {
      return Response.json(getDemoSets());
    }

    // API: OTS verify (placeholder — implemented in Task 9)
    if (url.pathname === "/api/ots-verify" && req.method === "POST") {
      return Response.json({ error: "not implemented yet" }, { status: 501 });
    }

    // Static files
    const staticResponse = serveStatic(url.pathname);
    if (staticResponse) return staticResponse;

    return new Response("Not found", { status: 404 });
  },
});

console.log(`NIP-41 Web Inspector running at http://localhost:${PORT}`);
```

**Step 2: Create minimal HTML shell**

Create `prototype/web/index.html` with the 4-panel layout structure, empty panels, and a `<script type="module">` that imports from `bundle.js`.

The HTML structure has these sections:
- `#topbar` — relay status, demo selector, post-as controls
- `#sidebar` — identity cards (left)
- `#feed` — event feed (top right)
- `#inspector` — state inspector (bottom right)
- `#dispute-bar` — dispute timer (bottom, hidden by default)

CSS uses monospace font, dark theme (`#1a1a2e` background). All panels are laid out with flexbox.

The initial `<script type="module">` imports from `/bundle.js` and sets up global state:

```javascript
import {
  IdentityStore,
  EventInterpreter,
  SimplePool,
  finalizeEvent,
  getPublicKey,
  npubEncode,
  createMigrationEvent,
} from "/bundle.js";

window.__inspector = {
  store: null,
  interpreter: null,
  pool: null,
  relays: [],
  demoSets: [],
  loadedKeys: {},
  selectedPubkey: null,
};
```

**Important DOM safety rules for the HTML:**
- Use `element.textContent = value` for all dynamic text
- Use `document.createElement()` + `appendChild()` for building DOM
- Never assign untrusted strings to `innerHTML`
- The only `innerHTML` allowed is for static structural markup (CSS classes, empty containers) written at page load, not from runtime data

**Step 3: Verify server starts and page loads**

```bash
cd prototype && bun run web
```

Expected: Server starts on port 3041. Open `http://localhost:3041` — page loads with empty panels. Browser console shows imported constructors are defined.

**Step 4: Commit**

```bash
git add web.ts web/index.html
git commit -m "feat(web): server + HTML shell with 4-panel layout"
```

---

### Task 2: Demo Sets API + loading UI

**Files:**
- Modify: `prototype/web/index.html` (script section)

**Step 1: Add feed entry helper**

A function to add entries to the event feed. Must use safe DOM methods:

```javascript
function addFeedEntry(kind, text, event = null) {
  const feed = document.getElementById("feed");
  // Clear placeholder on first entry
  const placeholder = feed.querySelector(".placeholder");
  if (placeholder) placeholder.remove();

  const div = document.createElement("div");
  div.className = "feed-entry kind-" + kind;

  const kindSpan = document.createElement("span");
  kindSpan.className = "kind";
  kindSpan.textContent = String(kind);
  div.appendChild(kindSpan);

  const textNode = document.createTextNode(" " + text);
  div.appendChild(textNode);

  const tsSpan = document.createElement("span");
  tsSpan.className = "ts";
  tsSpan.textContent = new Date().toLocaleTimeString();
  div.appendChild(tsSpan);

  // Click to expand event JSON
  if (event) {
    div.addEventListener("click", () => {
      const existing = div.nextElementSibling;
      if (existing && existing.classList.contains("feed-expanded")) {
        existing.remove();
      } else {
        const pre = document.createElement("div");
        pre.className = "feed-expanded";
        pre.textContent = JSON.stringify(event, null, 2);
        div.after(pre);
      }
    });
  }

  feed.appendChild(div);
  feed.scrollTop = feed.scrollHeight;
}
```

**Step 2: Add demo set loading logic**

```javascript
const state = window.__inspector;

async function loadDemoSets() {
  const resp = await fetch("/api/demo-sets");
  state.demoSets = await resp.json();
  const sel = document.getElementById("demo-select");
  // Clear existing options
  while (sel.options.length > 1) sel.remove(1);
  for (const ds of state.demoSets) {
    const opt = document.createElement("option");
    opt.value = String(ds.set);
    opt.textContent = "Set " + ds.set + " (" + ds.otsStatus + ")";
    sel.appendChild(opt);
  }
}

function loadDemoSet(setNumber) {
  const ds = state.demoSets.find((d) => d.set === setNumber);
  if (!ds) return;

  state.loadedKeys = {};
  const names = { identity: "Chuck", recovery: "Not-Chuck", evil: "Evil-Chuck" };
  for (const [role, name] of Object.entries(names)) {
    const k = ds.keys[role];
    state.loadedKeys[name] = { sk: k.sk, pubkey: k.pubkey, npub: k.npub, role };
  }

  // Update "Post as" dropdown
  const postAs = document.getElementById("post-as");
  while (postAs.options.length > 1) postAs.remove(1);
  for (const [name, k] of Object.entries(state.loadedKeys)) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name + " (" + k.npub.slice(0, 12) + "...)";
    postAs.appendChild(opt);
  }

  addFeedEntry("system", "Loaded demo set " + setNumber + " — " + ds.otsStatus);
}

document.getElementById("btn-load-demo").addEventListener("click", () => {
  const val = document.getElementById("demo-select").value;
  if (val) loadDemoSet(parseInt(val, 10));
});

loadDemoSets();
```

**Step 3: Verify demo loading works**

Rebuild and restart: `bun run web`. Select a demo set, click Load. Expected: feed shows "Loaded demo set N", Post as dropdown shows Chuck/Not-Chuck/Evil-Chuck.

**Step 4: Commit**

```bash
git add web/index.html
git commit -m "feat(web): demo set loading and feed entry helper"
```

---

### Task 3: Relay connection + event processing

**Files:**
- Modify: `prototype/web/index.html` (script section)

**Step 1: Add relay connection and event subscription**

```javascript
const RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.nostr.band"];
const DISPUTE_PERIOD_MS = 42_000;

state.store = new IdentityStore(DISPUTE_PERIOD_MS);
state.interpreter = new EventInterpreter(state.store);
state.pool = new SimplePool();
state.relays = RELAYS;

// Relay status indicators
function updateRelayStatus() {
  const container = document.getElementById("relay-status");
  container.textContent = "";
  for (const r of RELAYS) {
    const dot = document.createElement("span");
    dot.className = "relay-dot connected";
    dot.title = r;
    container.appendChild(dot);
    const label = document.createElement("span");
    label.style.cssText = "font-size:11px;margin-right:8px";
    label.textContent = new URL(r).hostname.split(".")[0];
    container.appendChild(label);
  }
}
updateRelayStatus();

const seenIds = new Set();
const MAX_SEEN = 10_000;

function processEvent(event) {
  if (seenIds.has(event.id)) return;
  seenIds.add(event.id);
  if (seenIds.size > MAX_SEEN) {
    const first = seenIds.values().next().value;
    if (first) seenIds.delete(first);
  }

  const log = state.interpreter.handleEvent(event);
  if (log) {
    addFeedEntry(event.kind, log, event);
  }

  updateIdentityCards();
  updateInspector();
  updateDisputeBar();
}

function subscribe(pubkeys = []) {
  const filters = [];
  if (pubkeys.length > 0) {
    filters.push({
      kinds: [0, 1],
      authors: pubkeys,
      since: Math.floor(Date.now() / 1000) - 3600,
    });
  }
  filters.push({ kinds: [1776, 1040, 1777] });

  return state.pool.subscribeMany(RELAYS, filters, {
    onevent: processEvent,
    oneose: () => addFeedEntry("system", "EOSE — caught up with relay history"),
  });
}

let currentSub = subscribe();

// Tick every second for dispute period expiry
setInterval(() => {
  const accepted = state.store.tick();
  for (const pubkey of accepted) {
    const name = state.store.getIdentity(pubkey)?.name ?? npubEncode(pubkey).slice(0, 12);
    addFeedEntry("system", "ACCEPTED — " + name + " migration finalized");
  }
  if (accepted.length > 0) {
    updateIdentityCards();
    updateInspector();
    updateDisputeBar();
  }
}, 1000);

// Placeholder update functions (filled in Tasks 4-6)
function updateIdentityCards() {}
function updateInspector() {}
function updateDisputeBar() {}
```

**Step 2: Re-subscribe when demo set loads**

Add to end of `loadDemoSet()`:

```javascript
if (currentSub) currentSub.close();
const pubkeys = Object.values(state.loadedKeys).map((k) => k.pubkey);
currentSub = subscribe(pubkeys);
addFeedEntry("system", "Subscribed to " + pubkeys.length + " pubkeys on " + RELAYS.length + " relays");
```

**Step 3: Verify relay connection**

Rebuild and open browser. Load a demo set. Expected: feed shows EOSE messages, existing events appear.

**Step 4: Commit**

```bash
git add web/index.html
git commit -m "feat(web): relay connection, event processing, tick loop"
```

---

### Task 4: Identity Cards panel

**Files:**
- Modify: `prototype/web/index.html` (replace `updateIdentityCards` placeholder)

**Step 1: Implement identity card rendering using safe DOM methods**

```javascript
function updateIdentityCards() {
  const sidebar = document.getElementById("sidebar");
  // Clear all except header
  while (sidebar.children.length > 1) sidebar.removeChild(sidebar.lastChild);

  const identities = state.store.getAllIdentities();

  for (const id of identities) {
    const card = document.createElement("div");
    card.className = "identity-card" + (state.selectedPubkey === id.pubkey ? " selected" : "");

    const nameDiv = document.createElement("div");
    nameDiv.className = "name";
    nameDiv.textContent = id.name ?? "unknown";
    card.appendChild(nameDiv);

    const npubDiv = document.createElement("div");
    npubDiv.className = "npub";
    npubDiv.textContent = npubEncode(id.pubkey).slice(0, 16) + "...";
    card.appendChild(npubDiv);

    const badge = document.createElement("span");
    badge.className = "badge badge-" + id.migrationStatus;
    badge.textContent = id.migrationStatus;
    card.appendChild(badge);

    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = "Whitelists: " + id.whitelists.length + " | Migrations: " + id.migrations.length;
    card.appendChild(meta);

    const resolved = state.store.resolveIdentity(id.pubkey);
    if (resolved !== id.pubkey) {
      const chain = document.createElement("div");
      chain.className = "meta";
      chain.textContent = "→ " + npubEncode(resolved).slice(0, 16) + "...";
      card.appendChild(chain);
    }

    card.addEventListener("click", () => {
      state.selectedPubkey = id.pubkey;
      updateIdentityCards();
      updateInspector();
    });

    sidebar.appendChild(card);
  }
}
```

**Step 2: Verify cards render**

Load a demo set. Cards should appear with name, npub, status badge, and counts.

**Step 3: Commit**

```bash
git add web/index.html
git commit -m "feat(web): identity cards with status badges"
```

---

### Task 5: State Inspector panel

**Files:**
- Modify: `prototype/web/index.html` (replace `updateInspector` placeholder)

**Step 1: Implement state inspector using safe DOM methods**

```javascript
function updateInspector() {
  const inspector = document.getElementById("inspector");
  inspector.textContent = "";

  if (!state.selectedPubkey) {
    inspector.textContent = "Select an identity to inspect";
    return;
  }

  const identity = state.store.getIdentity(state.selectedPubkey);
  if (!identity) {
    inspector.textContent = "Identity not found";
    return;
  }

  const pre = document.createElement("pre");
  let text = JSON.stringify(identity, null, 2);

  const resolved = state.store.resolveIdentity(identity.pubkey);
  if (resolved !== identity.pubkey) {
    text += "\n\n// resolveIdentity() chain:\n// "
      + npubEncode(identity.pubkey).slice(0, 16) + "... → "
      + npubEncode(resolved).slice(0, 16) + "...";
  }

  pre.textContent = text;
  inspector.appendChild(pre);
}
```

**Step 2: Verify inspector**

Click on an identity card. Inspector shows full JSON with chain info.

**Step 3: Commit**

```bash
git add web/index.html
git commit -m "feat(web): state inspector panel"
```

---

### Task 6: Dispute Timer bar

**Files:**
- Modify: `prototype/web/index.html` (replace `updateDisputeBar` placeholder)

**Step 1: Implement dispute bar**

```javascript
function updateDisputeBar() {
  const bar = document.getElementById("dispute-bar");
  const textEl = document.getElementById("dispute-text");
  const fillEl = document.getElementById("dispute-fill");
  const claimsEl = document.getElementById("dispute-claims");

  const identities = state.store.getAllIdentities();
  const active = identities.filter((id) =>
    id.migrationStatus === "pending" || id.migrationStatus === "competing"
  );

  if (active.length === 0) {
    bar.classList.remove("visible");
    return;
  }

  bar.classList.add("visible");

  const id = active[0];
  const migration = id.migrations[0];
  if (!migration) return;

  const elapsed = Date.now() - migration.firstSeenAt;
  const remaining = Math.max(0, DISPUTE_PERIOD_MS - elapsed);
  const pct = Math.min(100, (elapsed / DISPUTE_PERIOD_MS) * 100);

  textEl.textContent = "Dispute: " + (id.name ?? npubEncode(id.pubkey).slice(0, 12))
    + " — " + id.migrationStatus.toUpperCase()
    + " — " + Math.ceil(remaining / 1000) + "s remaining";
  fillEl.style.width = pct + "%";

  // List competing claims using safe DOM
  claimsEl.textContent = "";
  if (id.migrationStatus === "competing" && id.migrations.length > 1) {
    for (let i = 0; i < id.migrations.length; i++) {
      const m = id.migrations[i];
      const div = document.createElement("div");
      div.textContent = (i + 1) + ". " + npubEncode(m.newPubkey).slice(0, 16)
        + "... (whitelist: " + m.whitelistEventId.slice(0, 8) + "...)";
      claimsEl.appendChild(div);
    }
  }
}

// Update dispute bar every second (separate from tick)
setInterval(updateDisputeBar, 1000);
```

**Step 2: Verify dispute bar appears during migration**

Requires an active migration event. The bar should show countdown and auto-hide when accepted.

**Step 3: Commit**

```bash
git add web/index.html
git commit -m "feat(web): dispute timer bar with countdown"
```

---

### Task 7: Quick Post box + event publishing

**Files:**
- Modify: `prototype/web/index.html` (script section)

**Step 1: Add hex-to-bytes helper**

```javascript
function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
  }
  return bytes;
}
```

**Step 2: Implement post functionality**

```javascript
document.getElementById("btn-post").addEventListener("click", async () => {
  const name = document.getElementById("post-as").value;
  const text = document.getElementById("post-text").value.trim();
  if (!name || !text) return;

  const key = state.loadedKeys[name];
  if (!key) return;

  const skBytes = hexToBytes(key.sk);
  const event = finalizeEvent({
    kind: 1,
    created_at: Math.floor(Date.now() / 1000),
    tags: [],
    content: text,
  }, skBytes);

  const results = await Promise.allSettled(state.pool.publish(RELAYS, event));
  const ok = results.filter((r) => r.status === "fulfilled").length;
  addFeedEntry("system", "Published kind:1 as " + name + " → " + ok + "/" + RELAYS.length + " relays");

  processEvent(event);
  document.getElementById("post-text").value = "";
});

document.getElementById("post-text").addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("btn-post").click();
});
```

**Step 3: Implement demo event publishing**

When loading a demo set, publish profiles + pre-prepared NIP-41 events:

```javascript
function publishDemoEvents(ds) {
  // Publish profiles so names show up
  const profiles = [
    { name: "Chuck", sk: ds.keys.identity.sk },
    { name: "Not-Chuck", sk: ds.keys.recovery.sk },
    { name: "Evil-Chuck", sk: ds.keys.evil.sk },
  ];

  for (const p of profiles) {
    const skBytes = hexToBytes(p.sk);
    const profileEvent = finalizeEvent({
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({ name: p.name }),
    }, skBytes);
    processEvent(profileEvent);
    Promise.allSettled(state.pool.publish(RELAYS, profileEvent));
  }

  // Publish NIP-41 events (whitelists + OTS)
  const events = [
    ds.legitimateWhitelist.event,
    ds.legitimateWhitelist.otsEvent,
    ds.attackerWhitelist.event,
    ds.attackerWhitelist.otsEvent,
  ];

  for (const event of events) {
    processEvent(event);
    Promise.allSettled(state.pool.publish(RELAYS, event));
  }

  addFeedEntry("system", "Published " + (profiles.length + events.length) + " events from set " + ds.set);
}
```

Update the Load button handler to call `publishDemoEvents`:

```javascript
// Replace existing btn-load-demo handler:
document.getElementById("btn-load-demo").addEventListener("click", () => {
  const val = document.getElementById("demo-select").value;
  if (!val) return;
  const setNum = parseInt(val, 10);
  loadDemoSet(setNum);
  const ds = state.demoSets.find((d) => d.set === setNum);
  if (ds) publishDemoEvents(ds);
});
```

**Step 4: Verify posting works**

Load a demo set. Type "GM!" in the post box, select "Chuck", click Send. Expected: feed shows published note, identity cards show Chuck with profile.

**Step 5: Commit**

```bash
git add web/index.html
git commit -m "feat(web): quick post box + demo event publishing"
```

---

### Task 8: Migration publishing from UI

**Files:**
- Modify: `prototype/web/index.html` (script section)

**Step 1: Add migration trigger buttons to sidebar**

After demo events are published, add buttons for triggering migrations. Add to `loadDemoSet()`:

```javascript
function addMigrationButtons(ds) {
  const sidebar = document.getElementById("sidebar");

  const container = document.createElement("div");
  container.style.cssText = "padding:4px;font-size:12px;";
  container.className = "demo-actions";

  const header = document.createElement("div");
  header.style.cssText = "color:#666;margin:4px 0";
  header.textContent = "DEMO ACTIONS";
  container.appendChild(header);

  // Evil migration button
  const evilBtn = document.createElement("button");
  evilBtn.textContent = "Evil-Chuck migrates";
  evilBtn.style.cssText = "font-family:monospace;font-size:11px;background:#b71c1c;color:#fff;border:none;padding:4px 8px;cursor:pointer;margin:2px;border-radius:3px;display:block;width:100%";
  evilBtn.addEventListener("click", () => {
    const skBytes = hexToBytes(ds.keys.evil.sk);
    const migration = createMigrationEvent(
      skBytes,
      ds.keys.identity.pubkey,
      ds.attackerWhitelist.event.id,
      ds.attackerWhitelist.otsEvent.id,
    );
    processEvent(migration);
    Promise.allSettled(state.pool.publish(RELAYS, migration));
    addFeedEntry("system", "Evil-Chuck published migration claim!");
  });
  container.appendChild(evilBtn);

  // Legitimate migration button
  const legitBtn = document.createElement("button");
  legitBtn.textContent = "Not-Chuck migrates";
  legitBtn.style.cssText = "font-family:monospace;font-size:11px;background:#1b5e20;color:#fff;border:none;padding:4px 8px;cursor:pointer;margin:2px;border-radius:3px;display:block;width:100%";
  legitBtn.addEventListener("click", () => {
    const skBytes = hexToBytes(ds.keys.recovery.sk);
    const migration = createMigrationEvent(
      skBytes,
      ds.keys.identity.pubkey,
      ds.legitimateWhitelist.event.id,
      ds.legitimateWhitelist.otsEvent.id,
    );
    processEvent(migration);
    Promise.allSettled(state.pool.publish(RELAYS, migration));
    addFeedEntry("system", "Not-Chuck published migration claim!");
  });
  container.appendChild(legitBtn);

  sidebar.appendChild(container);
}
```

Call `addMigrationButtons(ds)` at end of `publishDemoEvents(ds)`.

**Step 2: Verify migration flow end-to-end**

1. Load a demo set → profiles + whitelists + OTS published, cards appear
2. Click "Evil-Chuck migrates" → dispute bar appears (pending)
3. Click "Not-Chuck migrates" → status changes to COMPETING
4. Wait 42 seconds → migration accepted
5. Post as Not-Chuck → feed shows note attributed to "Chuck" via migration

**Step 3: Commit**

```bash
git add web/index.html
git commit -m "feat(web): migration trigger buttons for demo scenarios"
```

---

### Task 9: OTS verify API endpoint

**Files:**
- Modify: `prototype/web.ts`

**Step 1: Implement OTS verify endpoint**

Add import at top of `web.ts`:
```typescript
import { RealOTSProvider } from "./src/ots-real";
const otsProvider = new RealOTSProvider();
```

Replace the placeholder handler:
```typescript
if (url.pathname === "/api/ots-verify" && req.method === "POST") {
  try {
    const body: any = await req.json();
    const { proofBase64, digestHex } = body;
    const proof = new Uint8Array(Buffer.from(proofBase64, "base64"));
    const digest = new Uint8Array(Buffer.from(digestHex, "hex"));

    const verified = await otsProvider.verify(proof, digest);
    let timestamp: number | null = null;
    if (otsProvider.extractTimestamp) {
      timestamp = await otsProvider.extractTimestamp(proof);
    }

    return Response.json({ verified, timestamp });
  } catch (e: any) {
    return Response.json({ error: e.message }, { status: 400 });
  }
}
```

**Step 2: Verify endpoint works**

Start server, use curl to test with a real OTS proof from a demo set.

**Step 3: Commit**

```bash
git add web.ts
git commit -m "feat(web): OTS verify API endpoint"
```

---

### Task 10: OTS resolution + final polish

**Files:**
- Modify: `prototype/web/index.html` (OTS resolution in script)
- Modify: `prototype/web.ts` (if needed)

**Step 1: Wire OTS resolution into competing migration handling**

Cache kind:1040 event content for OTS verification lookup. When competing migrations are detected, call the server-side OTS verify endpoint to determine which whitelist has the earlier Bitcoin timestamp, then call `store.resolveCompeting()`.

```javascript
// Cache kind:1040 content (OTS proofs) — eventId → base64 proof
const otsProofCache = new Map();

// Extend processEvent to cache OTS proofs
const baseProcessEvent = processEvent;
// Wrap: after the interpreter processes a kind:1040, cache its content
// (The interpreter already processes it; we just need to cache the raw event content)
```

Add to the event processing (after `state.interpreter.handleEvent`):
```javascript
if (event.kind === 1040 && event.content) {
  otsProofCache.set(event.id, event.content);
}
```

Add OTS resolution function:
```javascript
async function resolveViaOTS(identityPubkey) {
  const identity = state.store.getIdentity(identityPubkey);
  if (!identity || identity.migrationStatus !== "competing") return;

  const results = [];
  for (const mig of identity.migrations) {
    const proof = otsProofCache.get(mig.otsEventId);
    if (!proof) continue;

    try {
      const resp = await fetch("/api/ots-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proofBase64: typeof proof === "string" ? btoa(proof) : proof,
          digestHex: mig.whitelistEventId,
        }),
      });
      const result = await resp.json();
      if (result.timestamp) {
        results.push({ mig, timestamp: result.timestamp });
      }
    } catch (e) {
      console.error("OTS verify failed:", e);
    }
  }

  if (results.length > 0) {
    results.sort((a, b) => a.timestamp - b.timestamp);
    const winner = results[0];
    state.store.resolveCompeting(identityPubkey, winner.mig.whitelistEventId);
    addFeedEntry("system", "OTS resolved: "
      + npubEncode(winner.mig.newPubkey).slice(0, 12)
      + "... wins (earliest timestamp: " + winner.timestamp + ")");
    updateIdentityCards();
    updateInspector();
    updateDisputeBar();
  }
}
```

Trigger OTS resolution when a competing status is detected. Add a debounce in processEvent:
```javascript
let otsResolveTimeout = null;
// After processEvent updates, check for competing:
// Add to processEvent after updateDisputeBar():
for (const id of state.store.getAllIdentities()) {
  if (id.migrationStatus === "competing") {
    if (otsResolveTimeout) clearTimeout(otsResolveTimeout);
    otsResolveTimeout = setTimeout(() => resolveViaOTS(id.pubkey), 500);
  }
}
```

**Step 2: Run lint and existing tests**

```bash
cd prototype && bunx biome check . && bun test
```

Expected: lint clean (or warnings only), all existing tests pass. Web UI code is in HTML so biome won't lint it.

**Step 3: Final commit**

```bash
git add web/index.html web.ts
git commit -m "feat(web): OTS resolution for competing migrations, final polish"
```

---

## Summary

| Task | Description | Key Files |
|------|-------------|-----------|
| 0 | Browser entry + build | `src/web-entry.ts`, `package.json`, `.gitignore` |
| 1 | Web server + HTML shell | `web.ts`, `web/index.html` |
| 2 | Demo sets API + loading | `web/index.html` |
| 3 | Relay connection + events | `web/index.html` |
| 4 | Identity cards | `web/index.html` |
| 5 | State inspector | `web/index.html` |
| 6 | Dispute timer | `web/index.html` |
| 7 | Quick post + publishing | `web/index.html` |
| 8 | Migration buttons | `web/index.html` |
| 9 | OTS verify API | `web.ts` |
| 10 | OTS resolution + polish | `web/index.html`, `web.ts` |
