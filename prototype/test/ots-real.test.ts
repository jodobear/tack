import { describe, expect, test } from "bun:test";
import { info, read } from "@lacrypta/typescript-opentimestamps";
import { RealOTSProvider } from "../src/ots-real";

// Network-dependent: these tests hit real OTS calendar servers.
// They may fail if offline or servers are unreachable.
describe("RealOTSProvider", () => {
  test("stamps a digest against real calendar servers", async () => {
    const provider = new RealOTSProvider();
    const digest = new Uint8Array(32);
    crypto.getRandomValues(digest);
    const digestHex = Buffer.from(digest).toString("hex");

    const proof = await provider.stamp(digest);

    // Should return non-empty OTS proof bytes
    expect(proof.length).toBeGreaterThan(0);
    // OTS files start with magic bytes: \x00 O p e n T i m e s t a m p s
    expect(proof[0]).toBe(0x00);
    expect(new TextDecoder().decode(proof.slice(1, 16))).toContain("OpenTimestamps");

    // Print verification links so the user can confirm submission
    const proofInfo = info(read(proof));
    const calendarUrls = proofInfo
      .split("\n")
      .filter((l: string) => l.includes("pendingVerify"))
      .map((l: string) => {
        const match = l.match(/pendingVerify\(msg, (.+)\)/);
        return match ? match[1] : null;
      })
      .filter(Boolean);

    console.log(`\n  Digest: ${digestHex}`);
    console.log(`  OTS proof size: ${proof.length} bytes`);
    console.log(`  Calendar servers that accepted the submission:`);
    for (const url of calendarUrls) {
      console.log(`    ${url}`);
    }
    console.log(`  Verify: https://opentimestamps.org (paste the .ots file)`);

    expect(calendarUrls.length).toBeGreaterThan(0);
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
