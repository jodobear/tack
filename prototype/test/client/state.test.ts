// test/client/state.test.ts
import { describe, expect, test } from "bun:test";
import { IdentityStore } from "../../src/client/state";

describe("IdentityStore", () => {
  test("tracks a new profile", () => {
    const store = new IdentityStore();
    store.handleProfile("pubkeyA", "Chuck");
    const identity = store.getIdentity("pubkeyA");
    expect(identity).not.toBeNull();
    expect(identity?.name).toBe("Chuck");
    expect(identity?.migrationStatus).toBe("none");
  });

  test("tracks a whitelist event", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity?.whitelists).toHaveLength(1);
    expect(identity?.whitelists[0].recoveryPubkey).toBe("recoveryB");
  });

  test("tracks multiple whitelists for same identity (Scenario 2)", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "recoveryC", "wlId2", "otsId2");
    expect(store.getIdentity("pubkeyA")?.whitelists).toHaveLength(2);
  });

  test("deduplicates whitelist by event ID", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    expect(store.getIdentity("pubkeyA")?.whitelists).toHaveLength(1);
  });

  test("tracks a migration with first-seen time", () => {
    const store = new IdentityStore();
    const now = Date.now();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity?.migrationStatus).toBe("pending");
    expect(identity?.migrations).toHaveLength(1);
    expect(identity?.migrations[0].firstSeenAt).toBeGreaterThanOrEqual(now);
  });

  test("ignores migration from non-whitelisted key (Scenario 3)", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    // attackerX is not whitelisted
    store.handleMigration("attackerX", "pubkeyA", "wlId1", "otsId1", "migId1");
    expect(store.getIdentity("pubkeyA")?.migrationStatus).toBe("none");
  });

  test("tracks competing migrations (Scenario 8)", () => {
    const store = new IdentityStore();
    // Two whitelists: legitimate (recoveryB) and attacker (evilX)
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "evilX", "wlId2", "otsId2");
    // Both claim migration
    store.handleMigration("evilX", "pubkeyA", "wlId2", "otsId2", "migId2");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity?.migrationStatus).toBe("competing");
    expect(identity?.migrations).toHaveLength(2);
  });

  test("resolves competing migrations by OTS timestamp (Scenario 8)", () => {
    const store = new IdentityStore();
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleWhitelist("pubkeyA", "evilX", "wlId2", "otsId2");
    store.handleMigration("evilX", "pubkeyA", "wlId2", "otsId2", "migId2");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    // Resolve: recoveryB's whitelist has earlier OTS (timestamp 1000 vs 2000)
    store.resolveCompeting("pubkeyA", "wlId1");
    const identity = store.getIdentity("pubkeyA");
    expect(identity?.migrationStatus).toBe("pending");
    expect(identity?.migrations).toHaveLength(1);
    expect(identity?.migrations[0].newPubkey).toBe("recoveryB");
  });

  test("dispute period expires after configured duration (Scenario 7)", async () => {
    const store = new IdentityStore(100); // 100ms dispute period
    store.handleProfile("pubkeyA", "Chuck");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    store.markOtsVerified("pubkeyA", "wlId1"); // PR#829: OTS verified before acceptance
    await new Promise((r) => setTimeout(r, 150));
    const accepted = store.tick();
    expect(accepted).toHaveLength(1);
    expect(store.getIdentity("pubkeyA")?.migrationStatus).toBe("accepted");
  });

  test("tick() does NOT accept when OTS is unverified (PR#829 check #4)", async () => {
    const store = new IdentityStore(100);
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    // NO markOtsVerified call
    await new Promise((r) => setTimeout(r, 150));
    const accepted = store.tick();
    expect(accepted).toHaveLength(0);
    expect(store.getIdentity("pubkeyA")?.migrationStatus).toBe("pending");
  });

  test("resolveIdentity links new key to old after acceptance (Scenario 5/6)", async () => {
    const store = new IdentityStore(100);
    store.handleProfile("pubkeyA", "Chuck");
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    store.markOtsVerified("pubkeyA", "wlId1");
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity("recoveryB")).toBe("pubkeyA");
  });

  test("resolveIdentity returns self for non-migrated keys", () => {
    const store = new IdentityStore();
    expect(store.resolveIdentity("pubkeyA")).toBe("pubkeyA");
  });

  test("chain migration A→B→C (Scenario 14)", async () => {
    const store = new IdentityStore(100);
    store.handleProfile("A", "Chuck");
    // A → B
    store.handleWhitelist("A", "B", "wl1", "ots1");
    store.handleMigration("B", "A", "wl1", "ots1", "mig1");
    store.markOtsVerified("A", "wl1");
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity("B")).toBe("A");
    // B → C
    store.handleWhitelist("B", "C", "wl2", "ots2");
    store.handleMigration("C", "B", "wl2", "ots2", "mig2");
    store.markOtsVerified("B", "wl2");
    await new Promise((r) => setTimeout(r, 150));
    store.tick();
    expect(store.resolveIdentity("C")).toBe("A"); // full chain
  });

  test("withholding defense: uses first-seen, not created_at (Scenario 10)", () => {
    const store = new IdentityStore(42_000); // 42s
    store.handleWhitelist("pubkeyA", "recoveryB", "wlId1", "otsId1");
    store.handleMigration("recoveryB", "pubkeyA", "wlId1", "otsId1", "migId1");
    // Even if event's created_at was 30 days ago, firstSeenAt is NOW
    const mig = store.getIdentity("pubkeyA")?.migrations[0];
    expect(Date.now() - mig!.firstSeenAt).toBeLessThan(1000);
    // So tick() should NOT accept it yet
    const accepted = store.tick();
    expect(accepted).toHaveLength(0);
  });
});
