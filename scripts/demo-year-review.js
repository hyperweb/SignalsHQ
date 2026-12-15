// Local only: fills an empty database with two fictional sample desks so Year in Review can be tried.
// Never run against production. Usage: DATABASE_URL=postgres://... node scripts/demo-year-review.js
const { pool, migrate } = require("../lib/db");
const store = require("../lib/store");

if (/ondigitalocean|signalshq/i.test(process.env.DATABASE_URL || "")) { console.error("Refusing: this is for a local database."); process.exit(1); }

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const TOWNS = ["Oakville", "Burlington", "Milton", "Mississauga", "Hamilton", "Brampton", "Guelph", "Toronto", "Kitchener"];
const REASONS = [["Outside territory", 9], ["Too small", 5], ["Not a real trigger", 4], ["Wrong industry", 3], ["Already a client or lead", 2], ["Other", 1]];
const weighted = (list) => { const t = list.reduce((a, x) => a + x[1], 0); let r = rnd() * t; for (const [v, w] of list) { if ((r -= w) <= 0) return v; } return list[0][0]; };

async function desk(id, name, n, sources, types) {
  await store.setDoc("hq", `desks/${id}`, { name, type: "Client", status: "Live" });
  await store.setDoc(`desk:${id}`, "workspace/profile", { digestTo: ["owner@example.com"] });
  for (let i = 0; i < n; i++) {
    const m = 9 + Math.floor(rnd() * 3), d = 1 + Math.floor(rnd() * 28);
    const date = `2026-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (date > "2026-12-14") continue;
    const roll = rnd(), src = weighted(sources);
    const status = roll < 0.22 ? "Accepted" : roll < 0.68 ? "Dismissed" : "New";
    const s = { company: `Sample Co ${i + 1}`, city: pick(TOWNS), type: pick(types), source: src, sourceName: src, foundAt: date + "T12:00:00Z", date, status,
      triage: rnd() < 0.2 ? "Promote" : rnd() < 0.85 ? "Review" : "Dismiss" };
    if (status === "Dismissed") { s.dismissReason = weighted(REASONS); s.decidedBy = "Desk"; }
    await store.setDoc(`desk:${id}`, `signals/s${i}`, s);
    if (status === "Accepted") await store.setDoc(`desk:${id}`, `leads/s${i}`, { company: s.company, stage: weighted([["New", 4], ["Working", 3], ["Meeting", 2], ["Won", 1]]), acceptedAt: date });
  }
}

(async () => {
  await migrate();
  await desk("sample-roofing", "Sample: Ridgeview Roofing", 96, [["Building permits", 6], ["Hiring posts", 3], ["New locations", 2], ["Desk sweep", 2]], ["Permit filed", "Hiring", "New location", "Expansion"]);
  await desk("sample-facilities", "Sample: Northshore Facility Services", 54, [["Hiring posts", 5], ["Tender alerts", 3], ["Desk sweep", 2]], ["Hiring", "Tender", "Leadership change", "New location"]);
  console.log("Sample desks ready.");
  await pool.end();
})();
