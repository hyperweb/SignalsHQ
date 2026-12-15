// Pages for Year in Review: the team's builder (/year-review) and the client's story (/y/:id).
const { escapeHtml: esc } = require("./auth");
const views = require("./views");

const ASSET_V = "1";
const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");
const when = (v) => (v ? new Date(v).toLocaleString("en-CA", { timeZone: "America/Toronto", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

const CSS = `
main.yr{max-width:960px;margin:0 auto;padding:8px 16px 56px;display:flex;flex-direction:column;gap:18px}
.yr h1{font-size:28px}.yr h2{font-size:19px;margin:0 0 4px}
.yr table{width:100%;border-collapse:collapse;font-size:14px}.yr th,.yr td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.yr th{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}.yr td.n{text-align:right;font-variant-numeric:tabular-nums}
.yr form.inline{display:inline}.yr .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.yr textarea{font:inherit;width:100%;min-height:70px;border:1px solid var(--line);border-radius:6px;padding:9px 10px;background:var(--bg);color:var(--fg)}
.yr .pill{display:inline-block;font-size:12px;border-radius:999px;padding:2px 9px;background:var(--sunk);color:var(--muted)}.yr .pill.sent{background:var(--good-soft);color:var(--good)}
.yr details{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--bg)}.yr summary{cursor:pointer;font-weight:600}
.yr .flash{padding:10px 12px;border-radius:6px}`;

function builder({ user, desks, reviews, year, flash, opens = {} }) {
  const name = (id) => (id === "all" ? "All desks (team view)" : (desks.find((d) => d.id === id) || {}).name || id);
  const body = `<div style="padding:18px 16px 0">${views.bar(user, "year")}</div>
<main class="yr">
<div><h1>Year in Review</h1><p class="muted" style="margin:4px 0 0">A tap-through story of each desk's ${year}: signals found, leads identified, why signals were passed on, and what we'd do next. Partners and clients also get a <b>Your Year in Review</b> button at the top of their desk in December and January, which builds their story live from the desk. Here you can build one to preview or email. Every number comes from the desk's own data.</p></div>
${flash ? `<p class="flash ${flash.ok ? "ok" : "err"}">${esc(flash.text)}</p>` : ""}
<section class="card"><h2>Build a review</h2>
<table><thead><tr><th>Desk</th><th class="n">Signals in ${year}</th><th class="n">Leads</th><th>Alert list</th><th>Opened from desk</th><th></th></tr></thead><tbody>
<tr><td><b>All desks</b><br><small class="muted">Signals HQ's own year, desk by desk. For the team and partners.</small></td><td class="n">${desks.reduce((a, d) => a + d.found, 0)}</td><td class="n">${desks.reduce((a, d) => a + d.leads, 0)}</td><td></td><td></td>
<td><form class="inline" method="post" action="/year-review/build"><input type="hidden" name="scope" value="all"><button class="btn primary">Build</button></form></td></tr>
${desks.map((d) => `<tr><td><b>${esc(d.name)}</b><br><small class="muted">${esc([d.type, d.status].filter(Boolean).join(" · "))}</small></td><td class="n">${d.found}</td><td class="n">${d.leads}</td><td><small>${d.digestTo.length ? esc(d.digestTo.join(", ")) : '<span class="muted">Nobody yet</span>'}</small></td>
<td><small>${(() => { const o = opens[`${d.id}-${year}`]; return o ? `${o.opens} open${o.opens === 1 ? "" : "s"}, last ${esc(when(o.lastAt))}<br>${esc(o.by.join(", "))}` : '<span class="muted">Not yet</span>'; })()}</small></td>
<td><form class="inline" method="post" action="/year-review/build"><input type="hidden" name="scope" value="${esc(d.id)}"><button class="btn primary">Build</button></form></td></tr>`).join("")}
</tbody></table></section>
<section class="card"><h2>Built reviews</h2>
${reviews.length ? reviews.map((r) => `<details ${r === reviews[0] && r.status !== "sent" ? "open" : ""}><summary>${esc(name(r.scope))} · ${r.year} <span class="pill ${r.status === "sent" ? "sent" : ""}">${r.status === "sent" ? "Sent " + esc(when(r.sentAt)) : "Draft"}</span> <small class="muted">built ${esc(when(r.createdAt))}</small></summary>
<div style="display:grid;gap:12px;margin-top:12px">
<p style="margin:0">${r.facts ? `${r.facts.found} signals, ${r.facts.leads} leads, ${r.facts.dismissed} passed on, ${r.facts.open} waiting.` : ""} ${r.status === "sent" ? `Sent to ${esc((r.sentTo || []).join(", "))}. ${r.views ? `Opened ${r.views} time${r.views === 1 ? "" : "s"}, furthest slide ${r.maxSlide} of ${r.slideCount}.` : "Not opened yet."}` : ""}</p>
<div class="row"><a class="btn" href="/y/${r.id}" target="_blank" rel="noopener">Preview</a><span class="muted" style="font-size:13px">Link: /y/${r.id}</span></div>
<form method="post" action="/year-review/${r.id}/send" style="display:grid;gap:8px" onsubmit="return confirm('Email this Year in Review now?')">
<label>Send to <small>emails, separated by commas or lines</small><textarea name="to">${esc((r.sentTo || r.to || []).join(", "))}</textarea></label>
<label>Note at the top of the email <small>optional, replaces the standard opening line</small><textarea name="note">${esc(r.note || "")}</textarea></label>
<div><button class="btn primary">${r.status === "sent" ? "Send again" : "Send"}</button></div></form></div></details>`).join("") : '<p class="muted" style="margin:0">None yet. Build one above.</p>'}
</section></main>`;
  return views.shell("Year in Review · Signals HQ", body, CSS);
}

function story({ y, preview, banner }) {
  // preview: no view tracking. banner: the strip at the top, for the team
  if (banner === undefined) banner = preview ? "Team preview. Views here are not counted." : "";
  const data = { id: y.id, year: y.year, name: y.name, slides: y.slides, preview: !!preview || !y.id };
  const title = y.scope === "all" ? `Signals HQ: ${y.year} Year in Review` : `${y.name}: ${y.year} on Signals HQ`;
  return `<!DOCTYPE html><html lang="en-CA"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title><meta name="theme-color" content="#030A14">
<meta property="og:title" content="${esc(title)}"><meta property="og:image" content="/yir/scope-poster.jpg">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,600..900&family=Figtree:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="preload" as="image" href="/yir/scope.webp">
<link rel="stylesheet" href="/yir/story.css?v=${ASSET_V}">
</head><body>
${banner ? `<div class="yir-preview">${esc(banner)}</div>` : ""}
<div class="frame" id="frame">
  <header class="top"><div class="bars" id="bars"></div>
    <div class="brand"><img class="logo" src="/brand/signals-hq-horizontal-on-dark.svg" alt="Signals HQ"><span class="cname">${esc(y.scope === "all" ? "" : y.name)}</span>
      <button class="snd on" id="snd" aria-label="Mute sound" aria-pressed="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path id="w1" d="M16.5 8.5a5 5 0 0 1 0 7"/><path id="x1" d="M17 9l5 6M22 9l-5 6" style="display:none"/></svg></button></div></header>
  <div class="track" id="track"></div>
  <footer class="bot"><button id="prev" aria-label="Previous slide">&#8249;</button><span class="count" id="count"></span><button id="next" aria-label="Next slide">&#8250;</button></footer>
  <button class="tapL" id="tapL" aria-label="Previous slide"></button><button class="tapR" id="tapR" aria-label="Next slide"></button>
</div>
<script>window.YIR=${json(data)};</script>
<script src="/yir/story.js?v=${ASSET_V}"></script>
</body></html>`;
}

module.exports = { builder, story };
