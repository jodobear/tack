// web.ts — Bun HTTP server for NIP-41 Web Inspector
// Serves: static files from web/, API endpoints for OTS + demo sets

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RealOTSProvider } from "./src/ots-real";

const otsProvider = new RealOTSProvider();

const PORT = Number(process.env.PORT) || 3041;
const WEB_DIR = join(import.meta.dir, "web");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
};

function serveStatic(path: string): Response | null {
  const filePath = join(WEB_DIR, path === "/" ? "index.html" : path);
  if (!filePath.startsWith(WEB_DIR)) return null;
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
  async fetch(req) {
    const url = new URL(req.url);

    // API: list demo sets
    if (url.pathname === "/api/demo-sets") {
      return Response.json(getDemoSets());
    }

    // API: OTS verify
    if (url.pathname === "/api/ots-verify" && req.method === "POST") {
      try {
        const body: any = await req.json();
        const { proofBase64, digestHex } = body;
        const proof = new Uint8Array(Buffer.from(proofBase64, "base64"));
        const digest = new Uint8Array(Buffer.from(digestHex, "hex"));

        const verified = await otsProvider.verify(proof, digest);
        const timestamp = await otsProvider.extractTimestamp(proof);
        return Response.json({ verified, timestamp });
      } catch (e: any) {
        return Response.json({ error: e.message }, { status: 400 });
      }
    }

    // Static files
    const staticResponse = serveStatic(url.pathname);
    if (staticResponse) return staticResponse;

    return new Response("Not found", { status: 404 });
  },
});

console.log(`NIP-41 Web Inspector running at http://localhost:${server.port}`);
