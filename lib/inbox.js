// Inbound email on Signals HQ's receiving domain (MAIL_REPLY_DOMAIN, reply.signalshq.ca by default).
// Resend receives the mail and calls POST /api/inbound/resend (event email.received). We check the
// Svix signature, fetch the full message from Resend and store it in the "mail" space:
//   mail/inbox/<emailId>     every message received, any address on the domain
//   mail/threads/<threadId>  onboarding question threads: what we sent and what came back
// Addresses:
//   q-<threadId>@reply…      replies to an onboarding question email
//   anything-else@reply…     forwarded client emails, alert subscriptions (tender alerts, Google Alerts)
// Only the Signals HQ team can read the "mail" space.
const crypto = require("crypto");
const store = require("./store");
const mail = require("./mail");

const SPACE = "mail";
class InboxError extends Error { constructor(code, message) { super(message); this.code = code; } }

// ---------- webhook signature (Svix, as used by Resend) ----------
function verify(raw, headers) {
  const secret = process.env.RESEND_WEBHOOK_SECRET || "";
  if (!secret) throw new InboxError("not_granted", "RESEND_WEBHOOK_SECRET isn't set");
  const id = headers["svix-id"], ts = headers["svix-timestamp"], sigs = String(headers["svix-signature"] || "");
  if (!id || !ts || !sigs) throw new InboxError("invalid_argument", "Missing webhook signature headers");
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) throw new InboxError("invalid_argument", "Webhook timestamp too old");
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const want = crypto.createHmac("sha256", key).update(`${id}.${ts}.${raw.toString("utf8")}`).digest();
  const ok = sigs.split(" ").some((s) => {
    const [v, b64] = s.split(",");
    if (v !== "v1" || !b64) return false;
    const got = Buffer.from(b64, "base64");
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  });
  if (!ok) throw new InboxError("invalid_argument", "Bad webhook signature");
}

// ---------- helpers ----------
const lower = (s) => String(s || "").trim().toLowerCase();
const addrOf = (s) => { const m = /<([^>]+)>/.exec(String(s || "")); return lower(m ? m[1] : s); };
const localOf = (a) => addrOf(a).split("@")[0];
const onDomain = (a) => addrOf(a).endsWith("@" + mail.replyDomain());
const stripTags = (h) => String(h || "").replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
const newThreadId = () => "q" + crypto.randomBytes(8).toString("hex");
const threadAddress = (threadId) => `q-${threadId.slice(1)}@${mail.replyDomain()}`;
const threadOfAddress = (a) => { const m = /^q-([0-9a-f]{16})$/.exec(localOf(a)); return m ? "q" + m[1] : null; };

async function fetchReceived(emailId) {
  const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, { headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new InboxError("unavailable", `Resend ${r.status}: ${j.message || "couldn't fetch the received email"}`);
  return j;
}

// ---------- receiving ----------
async function receive(event) {
  if (event?.type !== "email.received") return { ignored: event?.type || "unknown" };
  const d = event.data || {}, emailId = String(d.email_id || "");
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(emailId)) throw new InboxError("invalid_argument", "No email_id");
  if ((await store.getDoc(SPACE, `inbox/${emailId}`)).exists) return { duplicate: true };
  let full = {};
  try { full = await fetchReceived(emailId); } catch (e) { console.error("[inbox]", e.message); }
  const text = String(full.text || "").trim() || stripTags(full.html || "");
  const to = [...new Set([...(d.to || full.to || []), ...(d.received_for || []), ...(d.cc || [])].map(addrOf).filter(Boolean))];
  const msg = {
    emailId, from: String(d.from || full.from || ""), fromAddress: addrOf(d.from || full.from), to,
    subject: String(d.subject || full.subject || ""), text: text.slice(0, 60000), truncated: text.length > 60000,
    messageId: String(d.message_id || full.message_id || ""), receivedAt: d.created_at || full.created_at || new Date().toISOString(),
    attachments: (d.attachments || []).map((a) => String(a.filename || "")).filter(Boolean),
  };
  await store.setDoc(SPACE, `inbox/${emailId}`, msg, "inbound");
  for (const a of to.filter(onDomain)) {
    const t = threadOfAddress(a);
    if (!t) continue;
    const th = await store.getDoc(SPACE, `threads/${t}`);
    if (!th.exists) continue;
    const messages = [...(th.data.messages || []), { id: emailId, dir: "in", from: msg.from, at: msg.receivedAt, subject: msg.subject, text: msg.text, messageId: msg.messageId, attachments: msg.attachments }];
    await store.updateDoc(SPACE, `threads/${t}`, { messages, lastReplyAt: msg.receivedAt }, "inbound");
  }
  return { stored: emailId };
}

// ---------- the Mail connector the HQ page calls (same shapes as the old Gmail tools) ----------
const asMessage = (m) => ({
  id: m.id, sender: m.from, date: m.at, subject: m.subject, plaintextBody: m.text, snippet: String(m.text || "").replace(/\s+/g, " ").slice(0, 200),
  labelIds: m.dir === "out" ? ["SENT"] : ["INBOX"], attachments: (m.attachments || []).map((filename) => ({ filename })),
});

async function sendMessage(a) {
  const to = [].concat(a.to || []).map(String).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  if (!to.length) throw new InboxError("invalid_argument", "Add the client's email address");
  if (!String(a.subject || "").trim() || !String(a.body || "").trim()) throw new InboxError("invalid_argument", "The email needs a subject and a body");
  let threadId = /^q[0-9a-f]{16}$/.test(a.replyThreadId || "") ? a.replyThreadId : null;
  const th = threadId ? await store.getDoc(SPACE, `threads/${threadId}`) : { exists: false };
  if (!th.exists) threadId = newThreadId();
  const lastIn = th.exists ? [...(th.data.messages || [])].reverse().find((m) => m.dir === "in" && m.messageId) : null;
  const text = String(a.body).trim() + (a.includeSignature !== false ? "\n\nThe Signals HQ team\nsignalshq.ca" : "");
  const sent = await mail.send({
    from: "onboarding", to, subject: String(a.subject).trim(), text, reply_to: threadAddress(threadId),
    headers: lastIn ? { "In-Reply-To": lastIn.messageId, References: lastIn.messageId } : undefined,
  });
  const at = new Date().toISOString(), out = { id: sent.id || "out-" + Date.now(), dir: "out", from: "Signals HQ", to, at, subject: String(a.subject).trim(), text };
  if (th.exists) await store.updateDoc(SPACE, `threads/${threadId}`, { messages: [...(th.data.messages || []), out] }, "mail");
  else await store.setDoc(SPACE, `threads/${threadId}`, { createdAt: at, to, subject: out.subject, messages: [out] }, "mail");
  return { threadId, id: out.id, replyTo: threadAddress(threadId) };
}

async function getThread(a) {
  const id = String(a.threadId || "");
  if (/^q[0-9a-f]{16}$/.test(id)) {
    const th = await store.getDoc(SPACE, `threads/${id}`);
    if (!th.exists) throw new InboxError("not_found", "That email thread isn't on Signals HQ");
    return { id, messages: (th.data.messages || []).map(asMessage) };
  }
  const m = await store.getDoc(SPACE, `inbox/${id}`).catch(() => ({ exists: false }));
  if (!m.exists) throw new InboxError("not_found", "That email isn't in the Signals HQ inbox");
  const x = m.data;
  return { id, messages: [asMessage({ id, dir: "in", from: x.from, at: x.receivedAt, subject: x.subject, text: x.text, attachments: x.attachments })] };
}

// Find received mail that mentions a domain: forwarded client emails and replies.
async function searchThreads(a) {
  const q = String(a.query || ""), dom = lower((/(?:from|to):\(?([a-z0-9.-]+\.[a-z]{2,})/i.exec(q) || [])[1] || a.domain || "");
  if (!dom) throw new InboxError("invalid_argument", "Search needs a domain");
  const days = +(/newer_than:(\d+)d/.exec(q) || [])[1] || 180, since = new Date(Date.now() - days * 864e5).toISOString();
  const rows = (await store.query(SPACE, "inbox", { where: [["receivedAt", ">=", since]], orderBy: [["receivedAt", "desc"]] }))
    .filter((r) => lower(r.data.fromAddress).endsWith(dom) || lower(r.data.text).includes(dom) || (r.data.to || []).some((t) => lower(t).endsWith(dom)))
    .slice(0, Math.min(+a.pageSize || 12, 50));
  return { threads: rows.map((r) => ({ id: r.id, messages: [asMessage({ id: r.id, dir: "in", from: r.data.from, at: r.data.receivedAt, subject: r.data.subject, text: r.data.text, attachments: r.data.attachments })] })) };
}

// Messages received at one address (local part), oldest first, for alert-inbox signal sources
async function receivedAt(local, { since, limit = 50 } = {}) {
  const want = lower(local).replace(/@.*$/, "");
  const rows = await store.query(SPACE, "inbox", { where: since ? [["receivedAt", ">=", since]] : [], orderBy: [["receivedAt", "asc"]] });
  return rows.filter((r) => (r.data.to || []).some((t) => onDomain(t) && localOf(t) === want)).slice(-limit).map((r) => ({ id: r.id, ...r.data }));
}

const tools = { send_message: sendMessage, get_thread: getThread, search_threads: searchThreads };

module.exports = { verify, receive, tools, receivedAt, InboxError, stripTags, address: (local) => `${local}@${mail.replyDomain()}` };
