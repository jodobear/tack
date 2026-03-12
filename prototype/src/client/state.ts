// src/client/state.ts

export interface WhitelistRecord {
  recoveryPubkey: string;
  whitelistEventId: string;
  otsEventId: string;
  registeredAt: number;
}

export interface MigrationRecord {
  newPubkey: string;
  oldPubkey: string;
  whitelistEventId: string;
  otsEventId: string;
  migrationEventId: string;
  firstSeenAt: number; // Date.now() — defense against withholding (Scenario 10)
  otsVerified: boolean; // PR#829 check #4: OTS proof validated against Bitcoin
}

export interface Identity {
  pubkey: string;
  name: string | null;
  whitelists: WhitelistRecord[];
  migrations: MigrationRecord[];
  migrationStatus: "none" | "pending" | "competing" | "accepted";
}

const DEFAULT_DISPUTE_PERIOD_MS = 42_000; // 42 seconds for demo

export class IdentityStore {
  private identities = new Map<string, Identity>();
  private migrationLinks = new Map<string, string>(); // newPubkey -> oldPubkey
  private disputePeriodMs: number;

  constructor(disputePeriodMs?: number) {
    this.disputePeriodMs = disputePeriodMs ?? DEFAULT_DISPUTE_PERIOD_MS;
  }

  private ensureIdentity(pubkey: string): Identity {
    if (!this.identities.has(pubkey)) {
      this.identities.set(pubkey, {
        pubkey,
        name: null,
        whitelists: [],
        migrations: [],
        migrationStatus: "none",
      });
    }
    // biome-ignore lint/style/noNonNullAssertion: just set above
    return this.identities.get(pubkey)!;
  }

  handleProfile(pubkey: string, name: string): void {
    this.ensureIdentity(pubkey).name = name;
  }

  handleWhitelist(identityPubkey: string, recoveryPubkey: string, whitelistEventId: string, otsEventId: string): void {
    const identity = this.ensureIdentity(identityPubkey);
    if (identity.whitelists.some((w) => w.whitelistEventId === whitelistEventId)) return;
    identity.whitelists.push({
      recoveryPubkey,
      whitelistEventId,
      otsEventId,
      registeredAt: Date.now(),
    });
  }

  handleMigration(
    newPubkey: string,
    oldPubkey: string,
    whitelistEventId: string,
    otsEventId: string,
    migrationEventId: string,
  ): void {
    const identity = this.ensureIdentity(oldPubkey);
    // Must have a matching whitelist
    const hasWhitelist = identity.whitelists.some(
      (w) => w.recoveryPubkey === newPubkey && w.whitelistEventId === whitelistEventId,
    );
    if (!hasWhitelist) return;
    // D8: Deduplicate by claim (newPubkey + whitelistEventId), not event ID.
    // A paranoid user may publish multiple kind:1777 referencing the same kind:1776 — that's
    // the same migration claim. What matters is the kind:1776 (with its kind:1040).
    if (identity.migrations.some((m) => m.newPubkey === newPubkey && m.whitelistEventId === whitelistEventId)) return;

    identity.migrations.push({
      newPubkey,
      oldPubkey,
      whitelistEventId,
      otsEventId,
      migrationEventId,
      firstSeenAt: Date.now(),
      otsVerified: false,
    });

    identity.migrationStatus = identity.migrations.length > 1 ? "competing" : "pending";
  }

  /**
   * Mark a migration's OTS proof as verified against Bitcoin.
   * PR#829 check #4: required before tick() will accept the migration.
   */
  markOtsVerified(identityPubkey: string, whitelistEventId: string): void {
    const identity = this.identities.get(identityPubkey);
    if (!identity) return;
    const mig = identity.migrations.find((m) => m.whitelistEventId === whitelistEventId);
    if (mig) mig.otsVerified = true;
  }

  /**
   * Resolve competing migrations: keep only the winner (by whitelist event ID).
   * Called after OTS comparison determines which whitelist is earlier.
   * The winner is marked as OTS-verified since it was validated during resolution.
   */
  resolveCompeting(identityPubkey: string, winningWhitelistEventId: string): void {
    const identity = this.identities.get(identityPubkey);
    if (!identity) return;
    identity.migrations = identity.migrations.filter((m) => m.whitelistEventId === winningWhitelistEventId);
    // Winner's OTS was verified during the comparison — mark it
    for (const m of identity.migrations) m.otsVerified = true;
    identity.migrationStatus = identity.migrations.length > 0 ? "pending" : "none";
  }

  /**
   * Process expired dispute periods. Returns list of newly accepted identity pubkeys.
   * PR#829 compliance: requires both dispute period expiry AND OTS verification.
   */
  tick(): string[] {
    const now = Date.now();
    const accepted: string[] = [];
    for (const identity of this.identities.values()) {
      if (identity.migrationStatus !== "pending") continue;
      if (identity.migrations.length !== 1) continue;
      const mig = identity.migrations[0];
      // PR#829 checks #3 + #4: dispute period expired AND OTS proof verified
      if (mig.otsVerified && now - mig.firstSeenAt >= this.disputePeriodMs) {
        identity.migrationStatus = "accepted";
        this.migrationLinks.set(mig.newPubkey, identity.pubkey);
        accepted.push(identity.pubkey);
      }
    }
    return accepted;
  }

  /** Resolve a pubkey to its canonical identity (follows chain: C→B→A returns A). */
  resolveIdentity(pubkey: string): string {
    let current = pubkey;
    const visited = new Set<string>();
    while (this.migrationLinks.has(current)) {
      if (visited.has(current)) break; // cycle protection
      visited.add(current);
      // biome-ignore lint/style/noNonNullAssertion: guarded by .has() check
      current = this.migrationLinks.get(current)!;
    }
    return current;
  }

  getIdentity(pubkey: string): Identity | null {
    return this.identities.get(pubkey) ?? null;
  }

  getAllIdentities(): Identity[] {
    return Array.from(this.identities.values());
  }
}
