// client.ts

import type { Filter } from "nostr-tools/filter";
import { npubEncode } from "nostr-tools/nip19";
import { SimplePool } from "nostr-tools/pool";
import { EventInterpreter } from "./src/client/interpreter";
import { IdentityStore } from "./src/client/state";
import { RealOTSProvider } from "./src/ots-real";

const RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.nostr.band"];

const DISPUTE_PERIOD_MS = 42_000;
const TICK_INTERVAL_MS = 1_000;

const watchPubkeys = process.argv.slice(2);

function log(msg: string) {
  const time = new Date().toLocaleTimeString();
  console.log(`[${time}] ${msg}`);
}

function main() {
  console.log("=== NIP-41 Client Daemon ===");
  console.log(`   Dispute period: ${DISPUTE_PERIOD_MS / 1000} seconds (demo mode)`);
  console.log(`   Relays: ${RELAYS.join(", ")}`);
  if (watchPubkeys.length > 0) {
    console.log(`   Watching:`);
    for (const pk of watchPubkeys) {
      console.log(`     ${npubEncode(pk)}`);
    }
  } else {
    console.log("   Watching: ALL events (pass hex pubkeys as args to filter)");
  }
  console.log("");

  const store = new IdentityStore(DISPUTE_PERIOD_MS);
  const interpreter = new EventInterpreter(store);
  const pool = new SimplePool();
  const MAX_SEEN_IDS = 10_000;
  const seenIds = new Set<string>();

  // Track competing migrations that need OTS resolution
  const pendingResolutions = new Map<string, ReturnType<typeof setTimeout>>();
  // Cache kind:1040 event content (base64 OTS proofs) for OTS resolution
  const otsProofCache = new Map<string, string>();

  // D3: kind:1776/1040 events may have old created_at (pre-prepared days before demo).
  // Use separate filters: recent for kind:0/1, no time limit for migration events.
  // C2 fix: Do NOT filter kind:1776/1040/1777 by author — kind:1040 can be signed by
  // anyone (third-party OTS service), kind:1777 is signed by the NEW key (not in
  // watchPubkeys). Accept all migration events, categorize client-side.
  const filters: Filter[] = [];
  if (watchPubkeys.length > 0) {
    filters.push({ kinds: [0, 1], authors: watchPubkeys, since: Math.floor(Date.now() / 1000) - 3600 });
  } else {
    filters.push({ kinds: [0, 1], since: Math.floor(Date.now() / 1000) - 3600 });
  }
  // Migration events: accept ALL, no author filter, no time limit
  filters.push({ kinds: [1776, 1040, 1777] });

  // nostr-tools types `subscribeMany(relays, filter: Filter)` but runtime accepts Filter[].
  // Our two filters cannot be merged: kind:0/1 uses authors+since, kind:1776/1040/1777 does not.
  const sub = pool.subscribeMany(RELAYS, filters as any, {
    alreadyHaveEvent: (id) => {
      if (seenIds.has(id)) return true;
      seenIds.add(id);
      // Evict oldest entries when bounded limit is reached
      if (seenIds.size > MAX_SEEN_IDS) {
        const first = seenIds.values().next().value;
        if (first) seenIds.delete(first);
      }
      return false;
    },
    onevent: (event) => {
      const msg = interpreter.handleEvent(event);
      if (msg) log(msg);

      // Cache kind:1040 OTS proofs for later OTS resolution
      if (event.kind === 1040) {
        otsProofCache.set(event.id, event.content);
      }

      // Rebroadcast kind:1777 (Scenario 11 defense)
      if (event.kind === 1777) {
        Promise.allSettled(pool.publish(RELAYS, event));
        log("REBROADCAST kind:1777 to all relays (Scenario 11 defense)");
      }

      // If competing, (re-)schedule OTS resolution (D4: competing claims can arrive anytime)
      if (event.kind === 1777) {
        const oldPubkey = event.tags.find((t: string[]) => t[0] === "p")?.[1];
        if (oldPubkey) {
          const identity = store.getIdentity(oldPubkey);
          if (identity?.migrationStatus === "competing") {
            // Cancel any pending resolution — we need to re-evaluate with the new claim
            const existing = pendingResolutions.get(oldPubkey);
            if (existing) {
              clearTimeout(existing);
            }
            log("RESOLVING competing migrations by OTS timestamp...");
            const timer = setTimeout(async () => {
              // Resolve using RealOTSProvider — extracts Bitcoin timestamps from kind:1040 proofs
              const provider = new RealOTSProvider();
              const currentIdentity = store.getIdentity(oldPubkey);
              if (!currentIdentity || currentIdentity.migrationStatus !== "competing") {
                pendingResolutions.delete(oldPubkey);
                return;
              }
              const migrations = currentIdentity.migrations;
              let earliestWlId: string | null = null;
              let earliestTs = Infinity;
              for (const mig of migrations) {
                // Look up OTS proof from cached kind:1040 events
                const otsContent = otsProofCache.get(mig.otsEventId);
                if (otsContent) {
                  const proofBytes = new Uint8Array(Buffer.from(otsContent, "base64"));
                  const ts = await provider.extractTimestamp(proofBytes);
                  if (ts !== null && ts < earliestTs) {
                    earliestTs = ts;
                    earliestWlId = mig.whitelistEventId;
                  }
                  log(
                    `  OTS timestamp for ${npubEncode(mig.newPubkey).slice(0, 12)}...: ${ts ? new Date(ts * 1000).toISOString() : "pending"}`,
                  );
                } else {
                  log(
                    `  No confirmed OTS for ${npubEncode(mig.newPubkey).slice(0, 12)}... — cannot resolve without Bitcoin proof`,
                  );
                }
              }
              if (earliestWlId) {
                store.resolveCompeting(oldPubkey, earliestWlId);
                const winner = currentIdentity.migrations[0];
                if (winner) {
                  log(`RESOLVED *** ${npubEncode(winner.newPubkey).slice(0, 12)}... wins (earlier OTS timestamp) ***`);
                } else {
                  log(`RESOLVED — all competing claims filtered out (no matching whitelist)`);
                }
              } else {
                log(`UNRESOLVED — no confirmed OTS timestamps available yet, will re-evaluate on next competing claim`);
              }
              pendingResolutions.delete(oldPubkey);
            }, 500); // brief debounce to batch near-simultaneous arrivals
            pendingResolutions.set(oldPubkey, timer);
          }
        }
      }
    },
    oneose: () => {
      log("Initial sync complete — listening for real-time events...\n");
    },
  });

  // Tick loop: process expired dispute periods
  const tickInterval = setInterval(() => {
    const accepted = store.tick();
    for (const pubkey of accepted) {
      const identity = store.getIdentity(pubkey);
      if (!identity?.migrations.length) continue;
      const name = identity.name ?? `${npubEncode(pubkey).slice(0, 12)}...`;
      const newKey = identity.migrations[0].newPubkey;
      log(`ACCEPTED *** ${name} migrated to ${npubEncode(newKey).slice(0, 12)}... — dispute period expired ***`);
      log(`         Events from ${npubEncode(newKey).slice(0, 12)}... will now show as ${name}`);
    }
  }, TICK_INTERVAL_MS);

  // Graceful shutdown
  process.on("SIGINT", () => {
    console.log("\n");
    log("Shutting down...\n");
    sub.close();
    clearInterval(tickInterval);
    for (const timer of pendingResolutions.values()) clearTimeout(timer);
    pool.close(RELAYS);

    console.log("=== Final Identity State ===\n");
    for (const identity of store.getAllIdentities()) {
      if (identity.migrationStatus === "none" && !identity.name) continue;
      const name = identity.name ?? "unnamed";
      const npub = `${npubEncode(identity.pubkey).slice(0, 20)}...`;
      console.log(`   ${name} (${npub})`);
      console.log(`     Whitelists: ${identity.whitelists.length}`);
      console.log(`     Migration: ${identity.migrationStatus}`);
      if (identity.migrations.length > 0) {
        for (const m of identity.migrations) {
          console.log(`     → ${npubEncode(m.newPubkey).slice(0, 16)}...`);
        }
      }
    }
    console.log("");
    process.exit(0);
  });

  log("Subscribing to events...\n");
}

main();
