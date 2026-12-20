#!/usr/bin/env node
/**
 * Tiny server for the run explorer.
 *
 * Serves the explorer page and the raw run_outputs tree:
 *   /                 -> explorer.html
 *   /api/runs         -> JSON list of runs with their final scores
 *   /files/<...>      -> any file under run_outputs/ (path-traversal guarded)
 *
 * Usage: node run_outputs/serve.mjs [port]
 */
import { createServer } from "http";
import { readFileSync, readdirSync, statSync, existsSync } from "fs";
import { join, dirname, extname, normalize } from "path";
import { fileURLToPath } from "url";

const HERE = dirname(fileURLToPath(import.meta.url)); // explorer/
const ROOT = join(HERE, "..", "run_outputs"); // served run data
const PORT = Number(process.argv[2] || 8734);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function listRuns() {
  const runs = [];
  for (const sub of readdirSync(ROOT, { withFileTypes: true })) {
    if (!sub.isDirectory() || sub.name.startsWith(".")) continue;
    const subDir = join(ROOT, sub.name);
    for (const run of readdirSync(subDir, { withFileTypes: true })) {
      if (!run.isDirectory() || !run.name.startsWith("run_")) continue;
      const dir = join(sub.name, run.name);
      let score = null;
      const scorePath = join(ROOT, dir, "final_score.json");
      if (existsSync(scorePath)) {
        try {
          score = JSON.parse(readFileSync(scorePath, "utf-8"));
        } catch {}
      }
      // List the run's files (including inside pi-session/) so the explorer
      // can fetch raw data without a directory-listing endpoint.
      const files = [];
      for (const f of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        if (f.isDirectory()) {
          for (const g of readdirSync(join(ROOT, dir, f.name))) {
            files.push(`${f.name}/${g}`);
          }
        } else if (f.isFile()) {
          files.push(f.name);
        }
      }
      runs.push({
        id: dir.replaceAll("\\", "/"),
        subdir: sub.name,
        runId: run.name,
        score,
        files,
      });
    }
  }
  return runs.reverse(); // newest first
}

function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "Content-Type": type });
  res.end(body);
}

createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (url.pathname === "/api/runs") {
    return send(res, 200, JSON.stringify(listRuns()));
  }

  // Explorer page and static files: the page lives next to the server,
  // run data under ROOT.
  let rel = url.pathname === "/" ? "explorer.html" : decodeURIComponent(url.pathname);
  if (rel.startsWith("/files/")) rel = rel.slice("/files".length);
  const base = rel === "explorer.html" || rel === "/" ? HERE : ROOT;
  const file = normalize(join(base, rel));
  if (!file.startsWith(ROOT) && !file.startsWith(HERE)) return send(res, 403, '"forbidden"');

  try {
    const data = readFileSync(file);
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    send(res, 404, '"not found"');
  }
}).listen(PORT, () => {
  console.log(`Run explorer: http://localhost:${PORT}/`);
});
