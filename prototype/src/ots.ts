import type { VerifiedEvent } from "nostr-tools/pure";
import { finalizeEvent } from "nostr-tools/pure";
import { hexToBytes } from "nostr-tools/utils";

/** Interface for OTS providers (mock or real). Async to support network-based providers. */
export interface OTSProvider {
  stamp(digest: Uint8Array): Promise<Uint8Array>;
  verify(proof: Uint8Array, digest: Uint8Array): Promise<boolean>;
  /** Timestamp encoded in the proof, if available. */
  extractTimestamp?(proof: Uint8Array): Promise<number | null>;
}

/** Mock OTS provider for testing and demos. */
export class MockOTSProvider implements OTSProvider {
  private timestamp: number;

  constructor(timestamp?: number) {
    this.timestamp = timestamp ?? Math.floor(Date.now() / 1000);
  }

  async stamp(digest: Uint8Array): Promise<Uint8Array> {
    // Format: "MOCK-OTS:" + hex(digest) + ":" + timestamp
    const encoder = new TextEncoder();
    const hexDigest = Array.from(digest)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return encoder.encode(`MOCK-OTS:${hexDigest}:${this.timestamp}`);
  }

  async verify(proof: Uint8Array, digest: Uint8Array): Promise<boolean> {
    const decoded = new TextDecoder().decode(proof);
    if (!decoded.startsWith("MOCK-OTS:")) return false;
    const hexDigest = Array.from(digest)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const parts = decoded.split(":");
    return parts[1] === hexDigest;
  }

  async extractTimestamp(proof: Uint8Array): Promise<number | null> {
    const decoded = new TextDecoder().decode(proof);
    const parts = decoded.split(":");
    return parts[2] ? parseInt(parts[2], 10) : null;
  }
}

/**
 * Create a kind:1040 OTS attestation event (NIP-03).
 * Content is the OTS proof bytes base64-encoded (binary-safe for JSON transport).
 * relayUrl: where the attested event can be found (NIP-03 requires this).
 */
export async function createOTSAttestation(
  attestedEvent: VerifiedEvent,
  signerSk: Uint8Array,
  provider: OTSProvider,
  relayUrl: string = "",
): Promise<VerifiedEvent> {
  const digest = hexToBytes(attestedEvent.id);
  const proof = await provider.stamp(digest);
  const content = Buffer.from(proof).toString("base64");

  return finalizeEvent(
    {
      kind: 1040,
      content,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["e", attestedEvent.id, relayUrl],
        ["k", String(attestedEvent.kind)],
      ],
    },
    signerSk,
  );
}
