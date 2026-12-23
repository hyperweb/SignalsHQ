#!/usr/bin/env node
// Checks a tour file against the interface source. Run after any interface change.
//   node check-tour.mjs --tour public/walkthrough/desk.tour.js --src pages/desk.html[,other.html] [--reviewed]
// Fails if a step points at a data-tour marker that no longer exists. Then lists what changed in the
// source since the tour was last reviewed, so someone can decide whether a step needs new words.
// --reviewed records the source as it stands now (in <tour>.lock.json) once that's done.
import fs from "node:fs"; import path from "node:path"; import vm from "node:vm"; import { execFileSync } from "node:child_process";
const arg = (n) => { const i = process.argv.indexOf("--" + n); return i < 0 ? "" : process.argv[i + 1] || ""; };
const file = arg("tour"), srcs = arg("src").split(",").filter(Boolean);
if (!file || !srcs.length) { console.error("Usage: check-tour.mjs --tour <file.tour.js> --src <a.html,b.html> [--reviewed]"); process.exit(2); }
const win = {}; vm.runInNewContext(fs.readFileSync(file, "utf8"), { window: win, document: { querySelector: () => null, getElementById: () => null }, console });
const tour = Object.values(win).find((v) => v && Array.isArray(v.steps)); if (!tour) { console.error("No tour found in " + file); process.exit(2); }
const src = srcs.map((f) => fs.readFileSync(f, "utf8")).join("\n"), bad = [], warn = [], seen = new Set();
const sels = (s) => [s.target, s.open, s.close, s.else && s.else.target].flat().filter(Boolean).join(" ").split(/(?=\[data-)/);
for (const s of tour.steps) {
  if (seen.has(s.id)) bad.push(`Two steps are called "${s.id}"`); seen.add(s.id);
  for (const m of sels(s).join(" ").matchAll(/\[(data-[a-z-]+)="([^"]+)"\]/g)) {
    if (m[2] === "walkthrough") continue; // the engine's own button
    const plain = src.includes(`${m[1]}="${m[2]}"`), dyn = new RegExp(`${m[1]}="\\$\\{[^}]*"${m[2]}"`).test(src);
    if (!plain && !dyn) bad.push(`"${s.id}" points at ${m[0]}, which isn't in ${srcs.join(", ")}`);
  }
  if ((s.since || 1) > tour.version) bad.push(`"${s.id}" is since ${s.since} but the tour is version ${tour.version}: raise version`);
  const words = typeof s.body === "string" ? s.body.split(/\s+/).length : 0; if (words > 40) warn.push(`"${s.id}" is ${words} words; keep it under 40`);
  if (/[\u2013\u2014]/.test(`${s.title} ${s.body}`)) warn.push(`"${s.id}" uses a dash; use a comma`);
}
if (tour.steps.length > 12) warn.push(`${tour.steps.length} steps is long; people drop off after about ten`);
const lock = file.replace(/\.js$/, ".lock.json"), git = (...a) => { try { return execFileSync("git", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (e) { return ""; } };
const hashes = Object.fromEntries(srcs.map((f) => [f, git("hash-object", "-w", f).trim()]));
if (process.argv.includes("--reviewed") && !bad.length) { fs.writeFileSync(lock, JSON.stringify({ tour: tour.id, version: tour.version, reviewed: new Date().toISOString().slice(0, 10), source: hashes }, null, 2) + "\n"); console.log("Recorded as reviewed in " + path.basename(lock)); }
else if (fs.existsSync(lock)) {
  const old = JSON.parse(fs.readFileSync(lock, "utf8"));
  for (const f of srcs) if (old.source[f] !== hashes[f]) {
    const d = git("diff", "--unified=0", old.source[f], hashes[f]);
    console.log(`\n${f} changed since the tour was reviewed on ${old.reviewed}. Read this, then update steps or pass --reviewed:`);
    console.log(d ? d.split("\n").filter((l) => /^[+-](?![+-])/.test(l)).map((l) => l.slice(0, 260)).slice(0, 80).join("\n") : "  (the earlier copy isn't in this clone, so compare with git log)");
  }
} else console.log("Not reviewed yet: pass --reviewed once the steps match the interface.");
warn.forEach((w) => console.log("Note: " + w)); bad.forEach((b) => console.error("Broken: " + b));
console.log(bad.length ? `\n${bad.length} problem${bad.length > 1 ? "s" : ""}` : `\n${tour.id} v${tour.version}: ${tour.steps.length} steps, every marker found`);
process.exit(bad.length ? 1 : 0);
