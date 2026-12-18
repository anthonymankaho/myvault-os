// Static file server for the myvault-os repo root, used by test/worklog.e2e.mjs
// (Phase 4 serves the #worklog view locally with an injected owner token).
// The repo root is resolved relative to this file (the parent of test/), so the
// script works from any clone location — no session-scratchpad paths.
// Listens on 127.0.0.1:8080 and prints "myvault on http://127.0.0.1:8080".
import http from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

http
  .createServer((req, res) => {
    let p = decodeURIComponent((req.url || "/").split("?")[0]);
    if (p === "/" || p.endsWith("/")) p += "index.html";
    const f = resolve(join(ROOT, p));
    // Containment check: never serve outside the repo root.
    if (f !== ROOT && !f.startsWith(ROOT + sep)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    if (!existsSync(f) || !statSync(f).isFile()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": (TYPES[extname(f)] || "application/octet-stream") + "; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(readFileSync(f));
  })
  .listen(8080, "127.0.0.1", () => console.log("myvault on http://127.0.0.1:8080"));
