// All Signals HQ email goes through Resend on Signals HQ's own domains. No personal mailbox is used.
// Env:
//   RESEND_API_KEY      required to send
//   MAIL_FROM           sign-in links        default "Signals HQ <signin@signalshq.ca>"
//   ALERTS_FROM         lead alerts          default "Signals HQ <alerts@signalshq.ca>"
//   ONBOARDING_FROM     questions to clients default "Signals HQ <hello@signalshq.ca>"
//   MAIL_REPLY_TO       where replies to system mail go, default "hello@signalshq.ca"
//   MAIL_REPLY_DOMAIN   receiving domain in Resend, default "reply.signalshq.ca"
const FROM = {
  signin: () => process.env.MAIL_FROM || "Signals HQ <signin@signalshq.ca>",
  alerts: () => process.env.ALERTS_FROM || "Signals HQ <alerts@signalshq.ca>",
  onboarding: () => process.env.ONBOARDING_FROM || "Signals HQ <hello@signalshq.ca>",
};
const replyTo = () => process.env.MAIL_REPLY_TO || "hello@signalshq.ca";
const replyDomain = () => (process.env.MAIL_REPLY_DOMAIN || "reply.signalshq.ca").toLowerCase();

const configured = () => !!process.env.RESEND_API_KEY;

const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Plain text to simple HTML: paragraphs and line breaks, bare links made clickable
const textToHtml = (t) => String(t || "").split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${escHtml(p).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').replace(/\n/g, "<br>")}</p>`).join("");

async function send({ to, subject, text, html, from = "signin", reply_to, headers, tags }) {
  const sender = FROM[from] ? FROM[from]() : from;
  if (!configured()) {
    console.log(`[mail] RESEND_API_KEY isn't set. Not sent. From: ${sender} | To: ${[].concat(to).join(", ")} | ${subject}\n${text}`);
    return { id: null, logged: true };
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: sender, to: [].concat(to), subject, text, html: html || textToHtml(text),
      reply_to: reply_to || replyTo(),
      ...(headers && Object.keys(headers).length ? { headers } : {}),
      ...(tags ? { tags } : {}),
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`Resend ${r.status}: ${j.message || j.name || "send failed"}`), { code: r.status === 429 ? "rate_limited" : "unavailable" });
  return j;
}

module.exports = { configured, send, replyDomain, textToHtml, escHtml };
