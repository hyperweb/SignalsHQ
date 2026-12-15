// Year in Review: a tap-through story of a desk's year on Signals HQ (or every desk at once, for the team).
// Built from the desks' own data: signals found, leads accepted, reasons for dismissing, sources, towns, stages.
// Every number on a slide comes from that data. Reviews are snapshots stored in the hq space
// (yearReviews/<public id>), so a client's link keeps showing what was sent even as the desk moves on.
const crypto = require("crypto");
const { pool } = require("./db");
const store = require("./store");
const mail = require("./mail");

const appUrl = () => (process.env.APP_URL || "https://app.signalshq.ca").replace(/\/$/, "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const num = (n) => Number(n || 0).toLocaleString("en-CA");
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || one + "s"}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const day = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const GONE = ["Archived", "Delete requested"];

// When a signal arrived: sources stamp foundAt, desk sweeps carry the event date
const whenOf = (s) => String(s.foundAt || s.createdAt || s.date || s.decidedAt || "").slice(0, 10);
// Only catalogue sources have a name worth showing; desk sweeps record a publication or a tool instead
const sourceOf = (s) => String(s.sourceName || "").trim() || "Desk sweep";
// Towns only: drop regions, provinces and notes like "Toronto (Etobicoke), with offices in..."
const REGIONS = /^(ontario|southern ontario|northern ontario|gta|greater toronto( area)?|canada|quebec|québec|bc|british columbia|alberta|on|qc|remote|online|various|multiple)$/i;
const townOf = (s) => { const t = String(s.city || s.area || "").split(",")[0].split("(")[0].trim(); return REGIONS.test(t) ? "" : t; };
const typeOf = (s) => String(s.type || "").trim();
const tally = (list, key) => {
  const m = new Map();
  for (const x of list) { const k = key(x); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};

// ---------- data ----------
async function load(year, onlyDesk) {
  // one desk (opened from its own page) or every desk (the team's builder)
  const sp = onlyDesk ? "space = $1" : "space LIKE 'desk:%'", args = onlyDesk ? [`desk:${onlyDesk}`] : [];
  const r = await pool.query(
    `SELECT space, coll, id, data FROM docs WHERE ${sp} AND coll IN ('signals','leads','runs')
     UNION ALL SELECT space, coll, id, data FROM docs WHERE ${sp} AND coll = 'workspace' AND id = 'profile'
     UNION ALL SELECT space, coll, id, data FROM docs WHERE space = 'hq' AND coll = 'desks'${onlyDesk ? ` AND id = $${args.length + 1}` : ""}`,
    onlyDesk ? [...args, onlyDesk] : []);
  const desks = {};
  const desk = (id) => (desks[id] ||= { id, name: id, type: "", status: "", signals: [], leads: [], runs: [], digestTo: [] });
  for (const row of r.rows) {
    if (row.space === "hq") { const d = desk(row.id); d.name = row.data.name || row.id; d.type = row.data.type || ""; d.status = row.data.status || ""; d.known = true; continue; }
    const d = desk(row.space.slice(5));
    if (row.coll === "workspace") { d.digestTo = (row.data.digestTo || []).filter((e) => EMAIL_RE.test(e)); continue; }
    if (row.coll === "runs") { d.runs.push(row.data); continue; }
    const x = { ...row.data, _id: row.id };
    if (x.hqOnly) continue; // still being tested by the Signals HQ team: never counted for a client
    const w = whenOf(x);
    if (w && w.slice(0, 4) !== String(year)) continue;
    (row.coll === "signals" ? d.signals : d.leads).push(x);
  }
  return Object.values(desks).filter((d) => d.known && !GONE.includes(d.status));
}

function stats(signals, leads) {
  const accepted = signals.filter((s) => s.status === "Accepted");
  const dismissed = signals.filter((s) => s.status === "Dismissed");
  const open = signals.filter((s) => (s.status || "New") === "New" && s.triage !== "Dismiss");
  const worth = signals.filter((s) => s.triage !== "Dismiss");
  const promote = signals.filter((s) => s.triage === "Promote");
  const leadIds = new Set([...leads.map((l) => l._id), ...accepted.map((s) => s._id)]);
  const dates = signals.map(whenOf).filter(Boolean).sort();
  const bySource = tally(signals, sourceOf).map(([name, n]) => {
    const acc = accepted.filter((s) => sourceOf(s) === name).length;
    return { name, n, acc, rate: pct(acc, n) };
  });
  const reasons = tally(dismissed, (s) => s.dismissReason || "Other");
  const stages = tally(leads, (l) => l.stage || "New");
  const months = Array(12).fill(0);
  for (const s of signals) { const w = whenOf(s); if (w) months[+w.slice(5, 7) - 1]++; }
  return {
    found: signals.length, worth: worth.length, promote: promote.length, accepted: accepted.length,
    leads: leadIds.size, dismissed: dismissed.length, open: open.length,
    first: dates[0] || "", firstSignal: signals.find((s) => whenOf(s) === dates[0]) || null,
    bySource, reasons, stages, months,
    towns: tally(signals, townOf), types: tally(signals, typeOf),
    won: leads.filter((l) => l.stage === "Won").length,
    meetings: leads.filter((l) => ["Meeting", "Won"].includes(l.stage)).length,
    working: leads.filter((l) => ["Working", "Engaged", "Meeting"].includes(l.stage)).length,
    contacts: signals.slice(0, 90).map((s) => (s.status === "Accepted" ? 2 : s.status === "Dismissed" || s.triage === "Dismiss" ? 0 : 1)),
  };
}

// ---------- what to do next: plain rules over the numbers, strongest first ----------
const REASON_TIPS = {
  "Outside territory": ["Tighten the territory", "is the top reason for passing. Narrow the desk's towns and radius so sweeps stop reaching past where you work."],
  "Too small": ["Raise the size floor", "comes up most. Lift the minimum company size in the audience so small shops stop reaching the desk."],
  "Too big": ["Lower the size ceiling", "comes up most. Cap company size in the audience so the desk favours firms you can actually win."],
  "Wrong industry": ["Sharpen the industries", "leads the list. Trim the audience's industries to the ones that buy from you."],
  "Already a client or lead": ["Share your client list", "is the top reason. Upload current clients and open deals so the desk skips them."],
  "Competitor, not a buyer": ["Fill in your competitors", "keeps coming up. Add them under Who we never prospect and they're filtered out before you see them."],
  "Not a real trigger": ["Ask for stronger triggers", "is the most common reason. Tell us which signal types earned a call, and we'll weight the sweeps toward them."],
};
function recommend(st, { desks = 1, hasAlerts = true } = {}) {
  const out = [];
  const [topReason, topN] = st.reasons[0] || [];
  if (topReason && REASON_TIPS[topReason] && st.dismissed >= 3 && topN / st.dismissed >= 0.25) {
    const [t, d] = REASON_TIPS[topReason];
    out.push({ t, d: `"${topReason}" ${d}`, why: `${plural(topN, "dismissal")} of ${num(st.dismissed)}` });
  }
  if (st.open >= 5 && st.open >= st.found * 0.2)
    out.push({ t: "Clear the waiting signals", d: `${plural(st.open, "signal is", "signals are")} still waiting for a decision. Ten minutes a week to accept or dismiss keeps the desk learning, and keeps the good ones warm.`, why: `${pct(st.open, st.found)}% still undecided` });
  const named = st.bySource.filter((s) => s.name !== "Desk sweep");
  const best = named.length < 2 ? null : named.filter((s) => s.n >= 3 && s.acc > 0).sort((a, b) => b.rate - a.rate)[0];
  if (best) out.push({ t: `Lean on ${best.name}`, d: `It turned ${best.rate}% of what it found into leads, your best hit rate. We can widen it in ${new Date().getFullYear() + 1}.`, why: `${num(best.acc)} of ${num(best.n)} accepted` });
  const noisy = named.filter((s) => s.n >= 5 && s.acc === 0).sort((a, b) => b.n - a.n)[0];
  if (noisy) out.push({ t: `Retune ${noisy.name}`, d: `It found ${num(noisy.n)} signals and none became a lead. We'll tighten its keep rule or swap it for a source that fits better.`, why: "0 accepted" });
  const stuck = st.stages.filter(([s]) => ["New", "Delivered"].includes(s)).reduce((a, [, n]) => a + n, 0);
  if (st.leads >= 3 && stuck >= st.leads * 0.5)
    out.push({ t: "Log what happened next", d: `${plural(stuck, "lead hasn't", "leads haven't")} moved past New. Marking Working, Meeting or Won shows which signals pay off, and the sweeps follow.`, why: `${pct(stuck, st.leads)}% not yet worked` });
  if (!hasAlerts) out.push({ t: "Turn on lead alerts", d: "Nobody is on this desk's alert list yet. Add an email in Setup and new opportunities arrive the morning they're found.", why: "No alert recipients" });
  if (st.found < 25 * desks)
    out.push({ t: "Add a source pack", d: "It's early, and a quieter desk is normal in the first months. Another pack of sources for your market widens what the desk can hear.", why: `${plural(st.found, "signal")} so far` });
  out.push({ t: "Book a 15-minute tune-up", d: "We'll walk the desk together, look at what you accepted and passed on, and set it up for the year ahead.", why: "Every desk, every quarter" });
  return out.slice(0, 3);
}

// ---------- slides ----------
function build({ scope, year, deskList }) {
  const one = scope !== "all";
  const desks = one ? deskList.filter((d) => d.id === scope) : deskList;
  if (!desks.length) throw Object.assign(new Error("No desk with that id"), { code: "not_found" });
  const signals = desks.flatMap((d) => d.signals.map((s) => ({ ...s, _desk: d.name })));
  const leads = desks.flatMap((d) => d.leads);
  const st = stats(signals, leads);
  const name = one ? desks[0].name : "Signals HQ";
  const S = [];
  const since = st.first ? Math.max(1, Math.round((Date.now() - new Date(st.first)) / 864e5)) : 0;

  S.push({ kind: "intro", kicker: `${name} · ${year}`, title: one ? `Your first year. **On the desk.**` : `Year one. **Every desk.**`,
    sub: one ? "Here's what we heard for you, and what we'd do next." : `${plural(desks.length, "desk")} listening for buyers. Here's the year.` });

  if (st.found) {
    const fs = st.firstSignal;
    S.push({ kind: "stat", kicker: "Listening since", big: since, suffix: since === 1 ? "day" : "days", title: `${day(st.first)}. **The first ping.**`,
      sub: fs ? `The first signal was **${fs.company || fs.title || "a new company"}**${townOf(fs) ? ` in ${townOf(fs)}` : ""}${!one && fs._desk ? `, for ${fs._desk}` : ""}.` : "" });
    S.push({ kind: "stat", kicker: "Signals found", big: st.found, title: one ? "Buyer moments we heard for you." : "Buyer moments across every desk.",
      sub: `**${num(st.worth)}** were worth a look${st.promote ? `, and **${num(st.promote)}** were marked Promote, ready for a call` : ""}.` });
    S.push({ kind: "scope", kicker: "Every contact this year", title: "One steady sweep.", contacts: st.contacts,
      sub: `Bright dots became leads. Dim ones you passed on. ${st.contacts.length < st.found ? `Showing ${num(st.contacts.length)} of ${num(st.found)}.` : ""}`.trim() });
  } else {
    S.push({ kind: "stat", kicker: "Signals found", big: 0, title: "The desk is warming up.", sub: "No signals have landed yet this year. That's normal for a desk in setup; the first sweeps are where we tune it." });
  }

  if (!one && desks.length > 1) {
    S.push({ kind: "bars", kicker: "Desk by desk", title: "Signals found on each desk.", rows: desks.map((d) => [d.name, d.signals.length]).sort((a, b) => b[1] - a[1]).slice(0, 8),
      sub: `**${desks.filter((d) => d.signals.length).length}** of ${num(desks.length)} desks found signals this year.` });
    const lr = desks.map((d) => [d.name, stats(d.signals, d.leads).leads]).filter((r) => r[1]).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (lr.length) S.push({ kind: "bars", kicker: "Desk by desk", title: "Leads identified on each desk.", rows: lr, sub: `**${num(st.leads)}** leads in all.` });
  }

  if (st.found) {
    const rate = pct(st.accepted, st.accepted + st.dismissed);
    S.push({ kind: "vs", kicker: "Leads identified", title: "Signals that became leads.", cells: [["Signals found", num(st.found)], ["Leads", num(st.leads), true], ["Passed on", num(st.dismissed)], ["Still waiting", num(st.open)]],
      sub: st.accepted + st.dismissed ? `Of the signals decided, **${rate}%** were accepted as leads.` : "None decided yet. Accept the good ones to turn them into leads." });
  }

  if (st.reasons.length) {
    const [top, n] = st.reasons[0];
    S.push({ kind: "bars", kicker: "Why signals were passed on", title: "Top reasons for dismissing.", rows: st.reasons.slice(0, 6),
      sub: `**${top}** led with ${plural(n, "signal")}. Every reason you pick teaches the next sweep what to skip.` });
  }
  if (st.bySource.length > 1) {
    const top = st.bySource[0];
    S.push({ kind: "bars", kicker: "Where they came from", title: "Signal sources.", rows: st.bySource.slice(0, 6).map((s) => [s.name, s.n]),
      sub: `**${top.name}** found the most${top.acc ? `, and ${plural(top.acc, "became a lead", "became leads")}` : ""}.` });
  }
  if (st.towns.length > 1) S.push({ kind: "bars", kicker: "Where buyers showed up", title: "Top towns.", rows: st.towns.slice(0, 6), sub: `**${st.towns[0][0]}** came up most, with ${plural(st.towns[0][1], "signal")}.` });
  if (st.types.length > 1) S.push({ kind: "bars", kicker: "What we heard", title: "Signal types.", rows: st.types.slice(0, 6), sub: `**${st.types[0][0]}** was the most common buyer moment.` });

  if (st.leads) {
    const order = ["New", "Delivered", "Working", "Engaged", "Meeting", "Won", "Lost", "Parked"];
    const stages = order.map((s) => [s, (st.stages.find((x) => x[0] === s) || [s, 0])[1]]).filter((x) => x[1]);
    S.push({ kind: "stages", kicker: "After the signal", title: "Where your leads are now.", rows: stages,
      sub: st.won ? `**${plural(st.won, "lead")} won** from signals, ${st.meetings > st.won ? `and ${num(st.meetings - st.won)} more at the meeting stage` : "so far"}.` : st.meetings ? `**${plural(st.meetings, "meeting")}** booked from signals.` : "Log each lead's next step on the desk, and next year's review shows what paid off." });
  }

  const busy = st.months.map((v, i) => [v, i]).filter((x) => x[0]);
  if (busy.length > 1) {
    const peak = busy.sort((a, b) => b[0] - a[0])[0];
    // a new desk: start the chart at its first month instead of showing empty months
    const from = st.months.findIndex((v) => v), to = Math.max(from + 2, st.months.length - 1 - [...st.months].reverse().findIndex((v) => v));
    const series = st.months.slice(from, to + 1), labels = MON.slice(from, to + 1);
    S.push({ kind: "months", kicker: "Month by month", title: "The year on the scope.", series, labels, hi: [peak[1] - from], sub: `**${MONTHS[peak[1]]}** was the busiest month, with ${plural(peak[0], "signal")}.` });
  }

  const hasAlerts = desks.some((d) => d.digestTo.length);
  S.push({ kind: "recs", kicker: `For ${year + 1}`, title: "What we'd do next.", recs: recommend(st, { desks: desks.length, hasAlerts }) });
  S.push({ kind: "card", kicker: `${name} · ${year}`, title: one ? "Your year on the desk." : "Year one. **Every desk.**", stats: [[num(st.found), "signals found"], [num(st.leads), "leads identified"], [num(st.promote), "marked Promote"], [since ? `${num(since)}` : "–", "days listening"]],
    cta: one ? { label: "Open your desk", href: `${appUrl()}/desk/${encodeURIComponent(desks[0].id)}` } : { label: "Open Signals HQ", href: `${appUrl()}/hq` }, sign: "Let's keep listening." });

  return { name, scope, year, slides: S, facts: { ...st, contacts: undefined, desks: desks.length },
    to: one ? [...new Set(desks[0].digestTo.map((e) => e.toLowerCase()))] : [] };
}

// ---------- stored reviews ----------
async function create({ scope, year, user }) {
  const deskList = await load(year);
  const b = build({ scope, year, deskList });
  // building again replaces the unsent draft for the same desk and year; sent ones are kept as a record
  for (const r of await store.query("hq", "yearReviews", { where: [["scope", "==", scope], ["year", "==", year], ["status", "==", "draft"]] })) await store.deleteDoc("hq", `yearReviews/${r.id}`);
  const id = crypto.randomBytes(16).toString("base64url");
  const doc = { ...b, status: "draft", createdAt: new Date().toISOString(), createdBy: user.email, views: 0, maxSlide: 0 };
  await store.setDoc("hq", `yearReviews/${id}`, doc, user.email);
  return id;
}
const get = async (id) => { if (!/^[A-Za-z0-9_-]{16,40}$/.test(String(id))) return null; const d = await store.getDoc("hq", `yearReviews/${id}`); return d.exists ? { id, ...d.data } : null; };
async function list() {
  const rows = await store.query("hq", "yearReviews", { orderBy: [["createdAt", "desc"]] });
  return rows.map((r) => ({ id: r.id, ...r.data, slides: undefined }));
}
async function desksForPicker(year) {
  const ds = await load(year);
  return ds.map((d) => ({ id: d.id, name: d.name, type: d.type, status: d.status, found: d.signals.length, leads: stats(d.signals, d.leads).leads, digestTo: d.digestTo })).sort((a, b) => b.found - a.found || a.name.localeCompare(b.name));
}

async function seen(id, i, of) {
  const y = await get(id);
  if (!y || y.status !== "sent") return;
  const patch = { views: (y.views || 0) + (i <= 1 ? 1 : 0), maxSlide: Math.max(y.maxSlide || 0, Math.min(+i || 0, +of || 0)), slideCount: +of || y.slides.length, lastViewedAt: new Date().toISOString() };
  if (!y.firstViewedAt) patch.firstViewedAt = patch.lastViewedAt;
  await store.updateDoc("hq", `yearReviews/${id}`, patch, "viewer");
}

function email(y, note) {
  const link = `${appUrl()}/y/${y.id}`, e = mail.escHtml;
  const subject = y.scope === "all" ? `Signals HQ: our ${y.year} on the desks` : `${y.name}: your ${y.year} on Signals HQ`;
  const lead = note || `Your desk's first year is in. Tap through the signals we heard, the leads they became, and what we'd do in ${y.year + 1}. It takes about two minutes, sound on.`;
  const text = `${lead}\n\nOpen your Year in Review: ${link}\n\nLet's keep listening.\nSignals HQ, signalshq.ca`;
  const html = `<div style="background:#030A14;padding:24px 12px;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#0A1A2E;border-radius:16px;overflow:hidden;color:#EEF5F9">
<tr><td style="padding:22px 28px"><img src="${appUrl()}/yir/signals-hq-email-on-dark.png" width="216" height="40" alt="Signals HQ" style="display:block;border:0;width:216px;height:40px"></td></tr>
<tr><td><a href="${link}"><img src="${appUrl()}/yir/scope-poster.jpg" width="560" height="420" alt="A chameleon resting on a glowing radar scope" style="display:block;border:0;width:100%;max-width:560px;height:auto"></a></td></tr>
<tr><td style="padding:26px 28px 8px"><p style="margin:0 0 6px;font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:#3BFF8C;font-weight:700">${e(y.name)} · ${y.year}</p>
<h1 style="margin:0 0 14px;font:900 28px/1.05 Arial Black,Arial,sans-serif;text-transform:uppercase;color:#EEF5F9">Your year on the desk</h1>
<p style="margin:0 0 20px;font-size:16px;line-height:1.55;color:#9DB1C3">${e(lead)}</p>
<a href="${link}" style="display:inline-block;background:#3BFF8C;color:#030A14;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:999px">Open your Year in Review</a></td></tr>
<tr><td style="padding:22px 28px 26px;font-size:13px;color:#9DB1C3">Let's keep listening.<br>Signals HQ · signalshq.ca</td></tr></table></div>`;
  return { subject, text, html };
}

async function send(id, { to, note, user }) {
  const y = await get(id);
  if (!y) throw Object.assign(new Error("Review not found"), { code: "not_found" });
  const list = [...new Set(String(to || "").split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const bad = list.filter((x) => !EMAIL_RE.test(x));
  if (!list.length || bad.length) throw Object.assign(new Error(bad.length ? `Not an email address: ${bad.join(", ")}` : "Add at least one email address"), { code: "invalid_argument" });
  const cleanNote = String(note || "").trim().slice(0, 1200);
  const m = email(y, cleanNote);
  await mail.send({ to: list, subject: m.subject, text: m.text, html: m.html, from: "onboarding" });
  await store.updateDoc("hq", `yearReviews/${id}`, { status: "sent", sentAt: new Date().toISOString(), sentBy: user.email, sentTo: list, note: cleanNote }, user.email);
  return list;
}

// The "Your Year in Review" button shows on desks in December (this year) and January (last year).
// YEAR_IN_REVIEW=always keeps it on all year for the year so far; YEAR_IN_REVIEW=off hides it.
function deskYear(now = new Date()) {
  const mode = String(process.env.YEAR_IN_REVIEW || "season").toLowerCase();
  if (mode === "off") return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "numeric" }).formatToParts(now).map((x) => [x.type, +x.value]));
  if (p.month === 12) return p.year;
  if (p.month === 1) return p.year - 1;
  return mode === "always" ? p.year : null;
}
// Built live when someone opens it from their desk, so it always matches the desk. Not stored.
async function forDesk(deskId, year) {
  const b = build({ scope: deskId, year, deskList: await load(year, deskId) });
  return { ...b, id: null };
}
async function noteOpen(deskId, year, user) {
  const path = `yearReviewOpens/${deskId}-${year}`, cur = await store.getDoc("hq", path), at = new Date().toISOString();
  const by = [...new Set([user.email, ...((cur.exists && cur.data.by) || [])])].slice(0, 20);
  await store.setDoc("hq", path, { deskId, year, opens: ((cur.exists && cur.data.opens) || 0) + 1, firstAt: (cur.exists && cur.data.firstAt) || at, lastAt: at, by }, user.email);
}
async function opens() {
  const rows = await store.query("hq", "yearReviewOpens");
  return Object.fromEntries(rows.map((r) => [`${r.data.deskId}-${r.data.year}`, r.data]));
}

module.exports = { deskYear, forDesk, noteOpen, opens,  load, stats, recommend, build, create, get, list, desksForPicker, seen, send, email };
