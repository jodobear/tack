import { describe, test, expect } from "bun:test";
import { RealOTSProvider } from "../src/ots-real";

describe("RealOTSProvider", () => {
  test("stamps a digest against real calendar servers", async () => {
    const provider = new RealOTSProvider();
    const digest = new Uint8Array(32);
    crypto.getRandomValues(digest);

    const proof = await provider.stamp(digest);

    // Should return non-empty OTS proof bytes
    expect(proof.length).toBeGreaterThan(0);
    // OTS files start with magic bytes: \x00 O p e n T i m e s t a m p s
    expect(proof[0]).toBe(0x00);
    expect(new TextDecoder().decode(proof.slice(1, 16))).toContain("OpenTimestamps");
  }, 15000); // 15s timeout for network call

  test("pending proof cannot be verified yet (no Bitcoin attestation)", async () => {
    const provider = new RealOTSProvider();
    const digest = new Uint8Array(32);
    crypto.getRandomValues(digest);

    const proof = await provider.stamp(digest);
    // Freshly stamped proof is pending — verify should return false
    const verified = await provider.verify(proof, digest);
    expect(verified).toBe(false);
  }, 15000);
});
