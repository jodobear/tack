// web.ts — Bun HTTP server for NIP-41 Web Inspector
// Serves: static files from web/, API endpoints for OTS + demo sets

import { existsSync, readdirSync, readFileSync } from "node:fs";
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

console.log(`NIP-41 Web Inspector running at http://localhost:${server.port}`);
