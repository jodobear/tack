export { EventInterpreter } from "./client/interpreter";
export type { Identity, MigrationRecord, WhitelistRecord } from "./client/state";
export { IdentityStore } from "./client/state";
export { createMigrationEvent, createWhitelistEvent } from "./events";
export type { OTSProvider } from "./ots";
export { createOTSAttestation, MockOTSProvider } from "./ots";
export { RealOTSProvider } from "./ots-real";
export type { MigrationBundle, VerificationResult } from "./verify";
export { resolveCompetingMigrations, verifyMigration } from "./verify";
