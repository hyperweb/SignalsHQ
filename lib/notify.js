// Lead alerts: email a desk's people when new opportunities land on their desk.
//
// Who gets them: the desk's "Weekly digest to" list (workspace/profile.digestTo, set in the desk's Setup).
// How often:     workspace/profile.alerts.frequency, "instant" | "daily" | "weekly" | "off" (default "daily").
//                Daily goes out after 8:00 am Eastern, weekly on Monday after 8:00 am Eastern.
// What counts:   signals marked Promote or Review, still New, not held for the Signals HQ team.
// State:         notify/state in the desk's space (ids already announced, ids waiting for the next send).
//                The first pass on a desk only records what's there, so nobody gets a backlog.
//
// LEAD_ALERTS=on sends. Anything else (the default) writes what would have gone out to the log.
// From ALERTS_FROM (alerts@signalshq.ca), replies go to MAIL_REPLY_TO (hello@signalshq.ca).
// Every email has a one-click stop link (/alerts/stop), signed with ALERTS_SECRET or RUNNER_TOKEN.
const crypto = require("crypto");
const store = require("./store");
const mail = require("./mail");

const FREQS = ["instant", "daily", "weekly", "off"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const live = () => process.env.LEAD_ALERTS === "on";
const secret = () => process.env.ALERTS_SECRET || process.env.RUNNER_TOKEN || "";
const appUrl = () => (process.env.APP_URL || "https://app.signalshq.ca").replace(/\/$/, "");

function stopToken(deskId, email) {
  return crypto.createHmac("sha256", secret()).update(`stop|${deskId}|${String(email).toLowerCase()}`).digest("base64url").slice(0, 32);
}
function checkStop(deskId, email, token) {
  if (!secret() || !token) return false;
  const want = Buffer.from(stopToken(deskId, email)), got = Buffer.from(String(token));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
const stopUrl = (deskId, email) => `${appUrl()}/alerts/stop?d=${encodeURIComponent(deskId)}&e=${encodeURIComponent(email)}&t=${stopToken(deskId, email)}`;

// Eastern time parts for the daily and weekly schedule
function eastern(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, weekday: p.weekday };
}
function due(freq, lastSentAt, now = new Date()) {
  if (freq === "instant") return true;
  const e = eastern(now), last = lastSentAt ? eastern(new Date(lastSentAt)) : null;
  if (e.hour < 8) return false;
  if (freq === "daily") return !last || last.date !== e.date;
  if (freq === "weekly") return e.weekday === "Mon" && (!lastSentAt || now - new Date(lastSentAt) > 6 * 864e5);
  return false;
}

const eligible = (s) => s && !s.hqOnly && ["Promote", "Review"].includes(s.triage || "Review") && (s.status || "New") === "New";
const brief = (id, s) => ({
  id, company: String(s.company || s.title || "A company").slice(0, 140), triage: s.triage || "Review",
  detail: String(s.detail || s.triageNote || "").replace(/\s+/g, " ").slice(0, 240), city: String(s.city || "").slice(0, 80), date: String(s.date || "").slice(0, 10),
});

function compose(deskName, deskId, items, to) {
  const n = items.length, promote = items.filter((x) => x.triage === "Promote").length;
  const subject = `${n} new ${n === 1 ? "opportunity" : "opportunities"} on your Signals HQ desk${promote ? `, ${promote} marked Promote` : ""}`;
  const link = `${appUrl()}/desk/${encodeURIComponent(deskId)}`;
  const shown = items.slice(0, 15), more = n - shown.length;
  const text = `New opportunities for ${deskName}:\n\n${shown.map((x) => `${x.triage === "Promote" ? "[Promote] " : ""}${x.company}${x.city ? ", " + x.city : ""}\n${x.detail}`).join("\n\n")}${more > 0 ? `\n\nAnd ${more} more.` : ""}\n\nOpen your desk to review them: ${link}\n\nYou get these because you're on the ${deskName} desk's alert list. Stop them: ${stopUrl(deskId, to)}\nSignals HQ, signalshq.ca`;
  const e = mail.escHtml;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0f172a;line-height:1.5">
<img src="${appUrl()}/brand/signals-hq-email.png" alt="Signals HQ" width="180" height="33" style="display:block;margin:0 0 20px">
<p style="margin:0 0 16px">New opportunities for <b>${e(deskName)}</b>:</p>
${shown.map((x) => `<div style="border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin:0 0 10px"><div style="font-weight:700">${e(x.company)}${x.city ? `<span style="font-weight:400;color:#5a6475">, ${e(x.city)}</span>` : ""}${x.triage === "Promote" ? ` <span style="background:#dcfce7;color:#166534;font-size:12px;border-radius:99px;padding:2px 8px;margin-left:4px">Promote</span>` : ""}</div>${x.detail ? `<div style="color:#334155;font-size:14px;margin-top:4px">${e(x.detail)}</div>` : ""}</div>`).join("")}
${more > 0 ? `<p style="margin:0 0 10px;color:#5a6475">And ${more} more.</p>` : ""}
<p style="margin:18px 0"><a href="${e(link)}" style="background:#0f172a;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;display:inline-block">Review them on your desk</a></p>
<p style="color:#5a6475;font-size:12px;margin-top:24px">You get these because you're on the ${e(deskName)} desk's alert list. <a href="${e(stopUrl(deskId, to))}" style="color:#5a6475">Stop these emails</a>. Signals HQ, signalshq.ca</p></div>`;
  return { subject, text, html };
}

async function deskPass(desk) {
  const space = `desk:${desk.id}`;
  const ws = (await store.getDoc(space, "workspace/profile")).data || {};
  if (ws.status === "Paused") return;
  const freq = FREQS.includes(ws.alerts?.frequency) ? ws.alerts.frequency : "daily";
  const recipients = [...new Set((ws.digestTo || []).map((x) => String(x).trim().toLowerCase()).filter((x) => EMAIL_RE.test(x)))];
  const stDoc = await store.getDoc(space, "notify/state");
  const st = stDoc.data || {};
  const sigs = (await store.query(space, "signals")).filter((r) => eligible(r.data));
  if (!stDoc.exists) {
    await store.setDoc(space, "notify/state", { seen: sigs.map((r) => r.id).slice(-5000), pending: [], lastSentAt: null, seededAt: new Date().toISOString() }, "alerts");
    return;
  }
  const seen = new Set(st.seen || []);
  const fresh = sigs.filter((r) => !seen.has(r.id));
  const stillNew = new Set(sigs.map((r) => r.id));
  let pending = (st.pending || []).filter((p) => stillNew.has(p.id)); // drop ones already accepted or dismissed
  if (fresh.length) pending = [...pending, ...fresh.map((r) => brief(r.id, r.data))].slice(-100);
  const changed = fresh.length || pending.length !== (st.pending || []).length;
  let lastSentAt = st.lastSentAt || null, log = st.log || [];
  if (pending.length && freq !== "off" && recipients.length && due(freq, lastSentAt)) {
    for (const to of recipients) {
      const m = compose(desk.name || ws.name || "your", desk.id, pending, to);
      if (live()) await mail.send({ from: "alerts", to, subject: m.subject, text: m.text, html: m.html, headers: { "List-Unsubscribe": `<${stopUrl(desk.id, to)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
      else console.log(`[alerts] LEAD_ALERTS isn't on. Would send to ${to}: ${m.subject}`);
    }
    lastSentAt = new Date().toISOString();
    log = [...log, { at: lastSentAt, to: recipients, n: pending.length, live: live() }].slice(-30);
    pending = [];
  }
  if (changed || lastSentAt !== (st.lastSentAt || null)) {
    await store.setDoc(space, "notify/state", { ...st, seen: [...seen, ...fresh.map((r) => r.id)].slice(-5000), pending, lastSentAt, log }, "alerts");
  }
}

let busy = false, timer = null;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const desks = (await store.query("hq", "desks")).filter((d) => !["Archived", "Delete requested"].includes(d.data.status));
    for (const d of desks) {
      try { await deskPass({ id: d.id, name: d.data.name }); }
      catch (e) { console.error(`[alerts] desk ${d.id}:`, e.message); }
    }
  } finally { busy = false; }
}
function startScheduler() {
  if (timer || process.env.LEAD_ALERTS === "off-hard") return;
  timer = setInterval(() => tick().catch((e) => console.error("[alerts] tick", e.message)), 5 * 60e3);
  setTimeout(() => tick().catch((e) => console.error("[alerts] tick", e.message)), 45e3);
}

// One-click stop: remove the address from the desk's alert list
async function stop(deskId, email) {
  const space = `desk:${deskId}`, e = String(email).trim().toLowerCase();
  const ws = await store.getDoc(space, "workspace/profile");
  if (!ws.exists) return false;
  const list = (ws.data.digestTo || []).filter((x) => String(x).trim().toLowerCase() !== e);
  if (list.length !== (ws.data.digestTo || []).length) await store.updateDoc(space, "workspace/profile", { digestTo: list, updatedAt: new Date().toISOString() }, "alerts");
  return true;
}

module.exports = { startScheduler, tick, deskPass, due, eastern, compose, checkStop, stop, stopToken, FREQS };
