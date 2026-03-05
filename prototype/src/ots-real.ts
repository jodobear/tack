import {
  submit,
  read,
  write,
  verify as otsVerify,
  verifiers,
  canVerify,
} from "@lacrypta/typescript-opentimestamps";
import type { OTSProvider } from "./ots";

const DEFAULT_CALENDARS = [
  "https://a.pool.opentimestamps.org",
  "https://b.pool.opentimestamps.org",
  "https://alice.btc.calendar.opentimestamps.org",
];

/**
 * Real OTS provider using OpenTimestamps calendar servers.
 *
 * stamp() submits to calendar servers and returns a pending proof (serialized .ots bytes).
 * verify() checks for a confirmed Bitcoin attestation (will fail on pending proofs).
 */
export class RealOTSProvider implements OTSProvider {
  private calendars: string[];

  constructor(calendars?: string[]) {
    this.calendars = calendars ?? DEFAULT_CALENDARS;
  }

  async stamp(digest: Uint8Array): Promise<Uint8Array> {
    // submit() expects (algorithm, value, fudge?, calendarUrls?)
    // digest is already a 32-byte sha256 hash, so we use 'sha256' as the algorithm
    const { timestamp, errors } = await submit(
      "sha256",
      digest,
      undefined,
      this.calendars as any
    );
    if (errors.length > 0) {
      console.warn(
        `OTS submit encountered ${errors.length} error(s):`,
        errors.map((e) => e.message)
      );
    }
    return write(timestamp);
  }

  async verify(proof: Uint8Array, digest: Uint8Array): Promise<boolean> {
    try {
      const timestamp = read(proof);
      // If there are no non-pending leaves, verification is not possible
      if (!canVerify(timestamp)) {
        return false;
      }
      const { attestations } = await otsVerify(timestamp, verifiers);
      // attestations maps UNIX timestamp strings to arrays of verifier names
      return Object.keys(attestations).length > 0;
    } catch {
      return false;
    }
  }

  async extractTimestamp(proof: Uint8Array): Promise<number | null> {
    try {
      const timestamp = read(proof);
      if (!canVerify(timestamp)) {
        return null;
      }
      const { attestations } = await otsVerify(timestamp, verifiers);
      const times = Object.keys(attestations)
        .map(Number)
        .filter((n) => !isNaN(n));
      return times.length > 0 ? Math.min(...times) : null;
    } catch {
      return null;
    }
  }
}
