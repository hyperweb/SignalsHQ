// Signals HQ server: sign-in, the HQ and desk pages, their data API, and the runner API.
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const { pool, migrate } = require("./lib/db");
const store = require("./lib/store");
const auth = require("./lib/auth");
const connectors = require("./lib/connectors");
const views = require("./lib/views");
const sources = require("./lib/sources");
const plans = require("./lib/plans");
const billing = require("./lib/billing");
const inbox = require("./lib/inbox");
const notify = require("./lib/notify");
const yearReview = require("./lib/yearreview");
const yearViews = require("./lib/yearreview-views");

const app = express();
app.set("trust proxy", 1);

// Signals HQ moved from signals.hyperweb.ca to app.signalshq.ca. Pages on an old host get a
// permanent redirect to APP_URL. The API, the Stripe webhook, the runner helper (shq.py) and the
// health check keep answering on the old host, so scheduled tasks and webhooks don't break
// before they are pointed at the new address. Set OLD_HOSTS="" to turn this off.
const OLD_HOSTS = (process.env.OLD_HOSTS ?? "signals.hyperweb.ca").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
app.use((req, res, next) => {
  const host = String(req.hostname || "").toLowerCase();
  const appHost = (() => { try { return new URL(process.env.APP_URL).hostname.toLowerCase(); } catch { return ""; } })();
  if (!appHost || host === appHost || !OLD_HOSTS.includes(host)) return next();
  if (req.path.startsWith("/api/") || req.path === "/shq.py" || req.path === "/healthz") return next();
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  res.redirect(301, process.env.APP_URL.replace(/\/$/, "") + req.originalUrl);
});
app.disable("x-powered-by");
// Stripe webhook needs the raw body to check its signature, so it sits before the JSON parser
app.post("/api/stripe/webhook", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
  try { res.json(await billing.webhook(req.body, req.get("stripe-signature"))); }
  catch (e) { console.error("[stripe]", e.message); res.status(e.code === "invalid_argument" ? 400 : 500).json({ code: e.code || "unavailable", message: e.message }); }
});
// Resend inbound email (email.received). Raw body for the Svix signature check.
app.post("/api/inbound/resend", express.raw({ type: "*/*", limit: "2mb" }), async (req, res) => {
  try {
    inbox.verify(req.body, req.headers);
    res.json(await inbox.receive(JSON.parse(req.body.toString("utf8"))));
  } catch (e) {
    console.error("[inbound]", e.message);
    res.status(e.code === "invalid_argument" ? 400 : e.code === "not_granted" ? 401 : 500).json({ code: e.code || "unavailable", message: e.message });
  }
});
app.use(express.json({ limit: "2mb" }));

const baseUrl = (req) => (process.env.APP_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const sendErr = (res, e) => {
  const code = e.code || "unavailable";
  const status = { out_of_leads: 402, invalid_argument: 400, not_granted: 403, permission_denied: 403, not_found: 404, stale: 409, rate_limited: 429, resource_exhausted: 413, server_not_connected: 501, tool_not_found: 501 }[code] || 500;
  if (status === 500) console.error(e);
  res.status(status).json({ code, message: e.message || "Something went wrong" });
};

// security headers
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});
// moved from signals.hyperweb.ca to app.signalshq.ca: people on an old address are sent to the new one,
// while APIs on the old address (runner scripts, Stripe webhook) keep working
const LEGACY_HOSTS = (process.env.LEGACY_HOSTS || "signals.hyperweb.ca").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
app.use((req, res, next) => {
  if (!process.env.APP_URL || req.method !== "GET" || !LEGACY_HOSTS.includes(String(req.hostname).toLowerCase())) return next();
  if (req.path.startsWith("/api/") || req.path === "/healthz" || req.path === "/shq.py") return next();
  res.redirect(301, baseUrl(req) + req.originalUrl);
});
// state-changing API calls must come from this site
app.use("/api", (req, res, next) => {
  if (req.method === "GET" || req.path.startsWith("/runner/")) return next();
  const origin = req.get("origin");
  const allowed = [baseUrl(req), `${req.protocol}://${req.get("host")}`];
  if (origin && !allowed.includes(origin.replace(/\/$/, ""))) return res.status(403).json({ code: "permission_denied", message: "Cross-site request refused" });
  next();
});

app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));
app.get("/healthz", wrap(async (req, res) => { await pool.query("SELECT 1"); res.send("ok"); }));

// ---------- sign-in ----------
app.get("/login", (req, res) => res.send(views.login({ next: auth.safeNext(req.query.next), sent: false })));
const loginHits = new Map();
app.post("/login", express.urlencoded({ extended: false }), wrap(async (req, res) => {
  const email = auth.normEmail(req.body.email);
  const key = `${req.ip}|${email}`, now = Date.now();
  const hits = (loginHits.get(key) || []).filter((t) => now - t < 15 * 60e3);
  if (hits.length < 5) { hits.push(now); loginHits.set(key, hits); await auth.sendLoginLink(email, req.body.next, baseUrl(req)).catch((e) => console.error("[login]", e.message)); }
  res.send(views.login({ next: auth.safeNext(req.body.next), sent: true, email }));
}));
// The email link only shows a confirm button. Email security scanners open links
// before people do; only the button's POST uses the one-time link.
const linkGone = "That link has expired or was already used. Ask for a new one.";
app.get("/auth/verify", wrap(async (req, res) => {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  if (!(await auth.checkLoginToken(req.query.t))) return res.status(400).send(views.login({ next: "/", sent: false, error: linkGone }));
  res.send(views.confirmSignIn({ t: String(req.query.t) }));
}));
app.post("/auth/verify", express.urlencoded({ extended: false }), wrap(async (req, res) => {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  const r = await auth.verifyLoginToken(req.body.t);
  if (!r) return res.status(400).send(views.login({ next: "/", sent: false, error: linkGone }));
  auth.setSessionCookie(res, r.session);
  res.redirect(303, r.next || "/");
}));
app.post("/logout", wrap(async (req, res) => { await auth.logout(req); auth.clearSessionCookie(res); res.redirect("/login"); }));

// ---------- lead alert opt-out (link in every alert email; the POST also serves one-click unsubscribe) ----------
app.get("/alerts/stop", (req, res) => {
  const { d, e, t } = req.query;
  if (!notify.checkStop(String(d || ""), String(e || ""), String(t || ""))) return res.status(400).send(views.message("Link not valid", "This stop link isn't valid. Reply to any alert email and we'll take you off the list."));
  const esc = auth.escapeHtml;
  res.send(views.message("Stop lead alerts?", `Stop lead alert emails to ${e} for this desk?`).replace('<a class="btn" href="/">Back</a>', () =>
    `<form method="post" action="/alerts/stop"><input type="hidden" name="d" value="${esc(d)}"><input type="hidden" name="e" value="${esc(e)}"><input type="hidden" name="t" value="${esc(t)}"><button class="btn primary" type="submit">Stop these emails</button></form>`));
});
app.post("/alerts/stop", express.urlencoded({ extended: false }), wrap(async (req, res) => {
  const d = String(req.body.d || req.query.d || ""), e = String(req.body.e || req.query.e || ""), t = String(req.body.t || req.query.t || "");
  if (!notify.checkStop(d, e, t)) return res.status(400).send(views.message("Link not valid", "This stop link isn't valid. Reply to any alert email and we'll take you off the list."));
  await notify.stop(d, e);
  res.send(views.message("Lead alerts stopped", `We won't send lead alerts for this desk to ${e} any more. You can turn them back on in the desk's Setup.`));
}));

// ---------- session middleware ----------
const needUser = wrap(async (req, res, next) => {
  req.user = await auth.sessionUser(req);
  if (req.user) return next();
  if (req.path.startsWith("/api/")) return res.status(401).json({ code: "not_granted", message: "Sign in first" });
  res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
});
const needSpace = (req, res, next) => {
  const space = req.params.space;
  const a = auth.access(req.user, space);
  if (!a.read) return res.status(403).json({ code: "not_granted", message: "You don't have access to this desk" });
  req.space = space; req.acc = a; next();
};
const needWrite = (req, res, next) => (req.acc.write ? next() : res.status(403).json({ code: "permission_denied", message: "Your access lets you view this but not change it" }));

// ---------- pages ----------
async function deskList(user) {
  const rows = await store.query("hq", "desks");
  return rows.filter((d) => user.role === "staff" || user.desks.includes(d.id))
    .filter((d) => !["Archived", "Delete requested"].includes(d.data.status) || user.role === "staff")
    .map((d) => ({ id: d.id, name: d.data.name, type: d.data.type, status: d.data.status }));
}
app.get("/", needUser, wrap(async (req, res) => {
  if (req.user.role === "staff") return res.redirect("/hq");
  const desks = await deskList(req.user);
  if (desks.length === 1) return res.redirect(`/desk/${encodeURIComponent(desks[0].id)}`);
  res.send(views.chooser({ user: req.user, desks }));
}));
app.get("/hq", needUser, (req, res) => {
  if (req.user.role !== "staff") return res.redirect("/");
  res.send(views.page("hq", "hq", req.user));
});
app.get("/desk/:id", needUser, wrap(async (req, res) => {
  const space = `desk:${req.params.id}`;
  if (!auth.access(req.user, space).read) return res.status(403).send(views.message("No access", "Your account doesn't have this desk. Ask the Signals HQ team to add it."));
  const desk = await store.getDoc("hq", `desks/${req.params.id}`);
  if (!desk.exists) return res.status(404).send(views.message("Desk not found", "There's no desk at this address."));
  res.send(views.page("desk", space, req.user, { deskName: desk.data.name, yirYear: yearReview.deskYear() }));
}));
app.get("/sources", needUser, (req, res) => (req.user.role === "staff" ? res.send(views.sources(req.user)) : res.redirect("/")));
app.get("/admin", needUser, (req, res) => (req.user.role === "staff" ? res.send(views.admin(req.user)) : res.redirect("/")));


// Accepting a signal creates leads/<signalId>. On a desk with a plan that uses one lead (once per signal),
// and is refused with out_of_leads when the balance is empty. Desks without a plan are not metered.
async function leadGate(space, path, actor) {
  const deskId = plans.deskOf(space);
  if (!deskId) return;
  let d; try { d = store.docPath(path); } catch (e) { return; }
  if (d.coll !== "leads") return;
  if ((await store.getDoc(space, path)).exists) return;
  const sig = await store.getDoc(space, `signals/${d.id}`).catch(() => ({ exists: false }));
  await plans.accept(deskId, { signalId: d.id, company: sig.exists ? String(sig.data.company || "") : "", user: actor });
}
const actorOf = (u) => ({ id: u.id, name: u.name || u.email });

// ---------- Year in Review ----------
// Team builds and sends at /year-review. The story itself is public at /y/<random id>, so clients can open it
// from the email without signing in. It's a snapshot: numbers are as they stood when it was built.
const reviewYear = (req) => { const y = +req.query.year || +req.body?.year; return y >= 2025 && y <= 2100 ? y : +new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric" }).format(new Date()); };
const sameSite = (req) => { const o = req.get("origin"); return !o || [baseUrl(req), `${req.protocol}://${req.get("host")}`].includes(o.replace(/\/$/, "")); };
const flashes = new Map();
app.get("/year-review", needUser, wrap(async (req, res) => {
  if (req.user.role !== "staff") return res.redirect("/");
  const year = reviewYear(req), flash = flashes.get(req.user.id); flashes.delete(req.user.id);
  res.send(yearViews.builder({ user: req.user, desks: await yearReview.desksForPicker(year), reviews: await yearReview.list(), year, flash, opens: await yearReview.opens() }));
}));
app.post("/year-review/build", needUser, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  if (req.user.role !== "staff" || !sameSite(req)) return res.status(403).send(views.message("Not allowed", "Only the Signals HQ team can build a Year in Review."));
  try { await yearReview.create({ scope: String(req.body.scope || "all"), year: reviewYear(req), user: req.user }); flashes.set(req.user.id, { ok: true, text: "Built. Preview it below, then send." }); }
  catch (e) { flashes.set(req.user.id, { ok: false, text: e.message }); }
  res.redirect(303, "/year-review");
}));
app.post("/year-review/:id/send", needUser, express.urlencoded({ extended: false }), wrap(async (req, res) => {
  if (req.user.role !== "staff" || !sameSite(req)) return res.status(403).send(views.message("Not allowed", "Only the Signals HQ team can send a Year in Review."));
  try { const to = await yearReview.send(req.params.id, { to: req.body.to, note: req.body.note, user: req.user }); flashes.set(req.user.id, { ok: true, text: `Sent to ${to.join(", ")}.` }); }
  catch (e) { flashes.set(req.user.id, { ok: false, text: e.message }); }
  res.redirect(303, "/year-review");
}));
// From the button on a desk: anyone with access to the desk sees its story, built live
app.get("/desk/:id/year-in-review", needUser, wrap(async (req, res) => {
  const deskId = req.params.id;
  if (!auth.access(req.user, `desk:${deskId}`).read) return res.status(403).send(views.message("No access", "Your account doesn't have this desk. Ask the Signals HQ team to add it."));
  const year = +req.query.year >= 2025 ? +req.query.year : yearReview.deskYear() || reviewYear(req);
  let y; try { y = await yearReview.forDesk(deskId, year); } catch (e) { if (e.code === "not_found") return res.status(404).send(views.message("Desk not found", "There's no desk at this address.")); throw e; }
  const staff = req.user.role === "staff";
  if (!staff) yearReview.noteOpen(deskId, year, req.user).catch((e) => console.error("[year-review]", e.message));
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.send(yearViews.story({ y, preview: true, banner: staff ? "Team view. Opens here are not counted." : "" }));
}));
app.get("/y/:id", wrap(async (req, res) => {
  const y = await yearReview.get(req.params.id);
  if (!y) return res.status(404).send(views.message("Not found", "This Year in Review link isn't valid. Reply to the email and we'll send a fresh one."));
  const me = await auth.sessionUser(req).catch(() => null);
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.send(yearViews.story({ y, preview: (me && me.role === "staff") || y.status !== "sent" }));
}));
app.post("/y/:id/seen", express.urlencoded({ extended: false }), wrap(async (req, res) => {
  const me = await auth.sessionUser(req).catch(() => null);
  if (!(me && me.role === "staff")) await yearReview.seen(req.params.id, +req.body.i || 0, +req.body.of || 0).catch(() => {});
  res.status(204).end();
}));

// ---------- page data API ----------
const S = "/api/s/:space";
// Items a signal source is still testing (hqOnly) are for the Signals HQ team only: clients never receive them.
const hidden = (req, data) => !req.acc.team && data && data.hqOnly === true;
// Whole collections only the Signals HQ team can read or write. cbLookups holds Crunchbase records
// (licence: raw Crunchbase data never goes to partners or clients, only insight we write from it).
const TEAM_COLLS = new Set(["cbLookups"]);
const collOf = (path) => String(path || "").split("/").filter(Boolean)[0] || "";
const teamColl = (req, collOrPath) => !req.acc.team && TEAM_COLLS.has(collOf(collOrPath));
const guardHidden = wrap(async (req, res, next) => {
  if (req.acc.team) return next();
  const p = req.body?.path || req.query.path;
  if (teamColl(req, p)) return sendErr(res, { code: "not_granted", message: "Signals HQ team only" });
  try { const d = await store.getDoc(req.space, p); if (d.exists && hidden(req, d.data)) return sendErr(res, { code: "not_found", message: "Not found" }); } catch (e) { return sendErr(res, e); }
  next();
});
app.get(`${S}/doc`, needUser, needSpace, wrap(async (req, res) => {
  if (teamColl(req, req.query.path)) return res.json({ exists: false, data: null });
  try { const d = await store.getDoc(req.space, req.query.path); const h = hidden(req, d.data); res.json({ exists: d.exists && !h, data: h ? null : d.data || null }); } catch (e) { sendErr(res, e); }
}));
app.put(`${S}/doc`, needUser, needSpace, needWrite, guardHidden, wrap(async (req, res) => {
  try { await leadGate(req.space, req.body.path, actorOf(req.user)); await store.setDoc(req.space, req.body.path, req.body.data, req.user.id); res.json({ ok: true }); } catch (e) { sendErr(res, e); }
}));
app.patch(`${S}/doc`, needUser, needSpace, needWrite, guardHidden, wrap(async (req, res) => {
  try { await store.updateDoc(req.space, req.body.path, req.body.data, req.user.id); res.json({ ok: true }); } catch (e) { sendErr(res, e); }
}));
app.delete(`${S}/doc`, needUser, needSpace, needWrite, guardHidden, wrap(async (req, res) => {
  try { await store.deleteDoc(req.space, req.query.path); res.json({ ok: true }); } catch (e) { sendErr(res, e); }
}));
app.post(`${S}/add`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  if (teamColl(req, req.body?.coll)) return sendErr(res, { code: "not_granted", message: "Signals HQ team only" });
  try { if (String(req.body.coll) === "leads" && plans.deskOf(req.space)) await plans.accept(plans.deskOf(req.space), { company: String(req.body.data?.company || ""), user: actorOf(req.user) });
    res.json({ id: await store.addDoc(req.space, req.body.coll, req.body.data, req.user.id) }); } catch (e) { sendErr(res, e); }
}));
app.post(`${S}/query`, needUser, needSpace, wrap(async (req, res) => {
  try {
    const q = req.body || {};
    if (teamColl(req, q.coll)) return res.json({ docs: [] });
    const rows = await store.query(req.space, q.coll, { where: q.where, orderBy: q.orderBy, limit: q.limit });
    res.json({ docs: rows.filter((r) => !hidden(req, r.data)).map((r) => ({ id: r.id, data: r.data })) });
  } catch (e) { sendErr(res, e); }
}));
app.get(`${S}/events`, needUser, needSpace, (req, res) => {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
  res.write(": connected\n\n");
  const on = (c) => { if (c.space === req.space) res.write(`event: change\ndata: ${JSON.stringify({ coll: c.coll })}\n\n`); };
  store.changes.on("change", on);
  const beat = setInterval(() => res.write(": ping\n\n"), 25e3);
  req.on("close", () => { clearInterval(beat); store.changes.off("change", on); });
});
app.post(`${S}/mcp`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  try { res.json(await connectors.callTool(req.body.server, req.body.tool, req.body.input, req.acc)); } catch (e) { sendErr(res, e); }
}));
app.get(`${S}/mcp/tools`, needUser, needSpace, (req, res) => res.json({ tools: connectors.listTools() }));
const sampleHits = new Map();
app.post(`${S}/sample`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  const now = Date.now(), hits = (sampleHits.get(req.user.id) || []).filter((t) => now - t < 60e3);
  if (hits.length >= 20) return sendErr(res, { code: "rate_limited", message: "Too many Claude requests, wait a minute" });
  hits.push(now); sampleHits.set(req.user.id, hits);
  try { res.json(await connectors.sample(req.body.input, { modelTier: req.body.modelTier, json: !!req.body.json })); } catch (e) { sendErr(res, e); }
}));


// ---------- plan, lead balance, top-ups and upgrades ----------
const deskIdOf = (req) => plans.deskOf(req.space) || (() => { throw Object.assign(new Error("Plans belong to desks"), { code: "invalid_argument" }); })();
const catalog = () => ({ plans: plans.ORDER.map((k) => plans.PLANS[k]), pilots: plans.PILOTS.map((k) => plans.PLANS[k]), topupPrice: plans.TOPUP_PRICE, topupBlocks: plans.TOPUP_BLOCKS, stripe: billing.enabled() });
app.get(`${S}/plan`, needUser, needSpace, wrap(async (req, res) => {
  try { res.json({ status: await plans.status(deskIdOf(req)), catalog: catalog() }); } catch (e) { sendErr(res, e); }
}));
app.get(`${S}/plan/history`, needUser, needSpace, wrap(async (req, res) => {
  try { const d = deskIdOf(req); res.json({ ledger: await plans.history(d, req.query.limit), purchases: await plans.purchases(d) }); } catch (e) { sendErr(res, e); }
}));
// Card payments go through Stripe when it's set up (the reply carries a url to send them to);
// otherwise the leads are added now and the purchase waits in Admin as To invoice.
app.post(`${S}/plan/topup`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  try { const d = deskIdOf(req), cur = await plans.raw(d);
    if (billing.enabled() && (cur?.stripe_customer_id || !req.acc.team)) return res.json(await billing.topup(d, req.body.block, req.user, baseUrl(req)));
    res.json({ status: await plans.topup(d, req.body.block, actorOf(req.user)) }); } catch (e) { sendErr(res, e); }
}));
app.post(`${S}/plan/upgrade`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  try { const d = deskIdOf(req), cur = await plans.raw(d);
    if (billing.enabled() && cur?.stripe_subscription_id) return res.json(await billing.upgrade(d, String(req.body.to), req.user));
    res.json({ status: await plans.upgrade(d, String(req.body.to), actorOf(req.user)) }); } catch (e) { sendErr(res, e); }
}));
app.post(`${S}/plan/change`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  try { const d = deskIdOf(req); res.json({ status: billing.enabled() ? await billing.change(d, req.body.to || null, actorOf(req.user)) : await plans.scheduleChange(d, req.body.to || null, actorOf(req.user)) }); } catch (e) { sendErr(res, e); }
}));
app.post(`${S}/plan/subscribe`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  try { if (!billing.enabled()) throw Object.assign(new Error("Card payments aren't switched on yet. We'll set up your plan."), { code: "invalid_argument" });
    const setup = req.acc.team ? String(req.body.setup || "full") : "full";
    res.json(await billing.subscribe(deskIdOf(req), String(req.body.plan), req.user, baseUrl(req), setup)); } catch (e) { sendErr(res, e); }
}));
app.post(`${S}/plan/portal`, needUser, needSpace, needWrite, wrap(async (req, res) => {
  try { res.json(await billing.portal(deskIdOf(req), baseUrl(req))); } catch (e) { sendErr(res, e); }
}));
// Signals HQ team: set a plan without charging (manual billing, custom deals), and credit back or correct leads
const needTeam = (req, res, next) => (req.acc.team && req.user.can_write ? next() : res.status(403).json({ code: "not_granted", message: "Signals HQ team only" }));
app.post(`${S}/plan/set`, needUser, needSpace, needTeam, wrap(async (req, res) => {
  try { res.json({ status: await plans.setPlan(deskIdOf(req), req.body, { id: req.user.id, name: req.user.name || req.user.email, email: req.user.email }) }); } catch (e) { sendErr(res, e); }
}));
app.post(`${S}/plan/credit`, needUser, needSpace, needTeam, wrap(async (req, res) => {
  try { res.json({ status: await plans.credit(deskIdOf(req), req.body, actorOf(req.user)) }); } catch (e) { sendErr(res, e); }
}));

// people
app.post("/api/users/profiles", needUser, wrap(async (req, res) => {
  const ids = (req.body.ids || []).slice(0, 64).map(String);
  const r = await pool.query("SELECT id, name, email, role FROM users WHERE id = ANY($1)", [ids]);
  const profiles = {};
  for (const u of r.rows) profiles[u.id] = { id: u.id, name: u.name || u.email.split("@")[0], guest: u.role !== "staff" };
  res.json({ profiles });
}));
app.post("/api/users/search", needUser, wrap(async (req, res) => {
  const q = `%${String(req.body.q || "").toLowerCase()}%`;
  const r = await pool.query("SELECT id, name, email, role FROM users WHERE active AND (lower(name) LIKE $1 OR email LIKE $1) AND (role='staff' OR $2::text = ANY(ARRAY(SELECT 'desk:'||unnest(desks)))) LIMIT 20", [q, req.body.space || ""]);
  res.json({ hits: r.rows.map((u) => ({ id: u.id, name: u.name || u.email.split("@")[0], guest: u.role !== "staff" })) });
}));

// ---------- walkthroughs: what this person has seen, and whether they turned them off ----------
// Kept with the account, not the browser, and open to view-only people: it never touches desk data.
const TOUR_ID = /^[a-z0-9-]{1,40}$/;
app.get("/api/tours/:tour", needUser, wrap(async (req, res) => {
  const r = await pool.query("SELECT tour, version, status, step, off FROM user_tours WHERE user_id=$1 AND tour IN ($2,'*')", [req.user.id, req.params.tour]);
  const t = r.rows.find((x) => x.tour === req.params.tour);
  res.json({ version: t?.version || 0, status: t?.status || "", step: t?.step || "", off: !!r.rows.find((x) => x.tour === "*")?.off });
}));
app.post("/api/tours/:tour", needUser, wrap(async (req, res) => {
  const tour = req.params.tour, b = req.body || {};
  if (!TOUR_ID.test(tour)) return sendErr(res, { code: "invalid_argument", message: "Bad walkthrough name" });
  if (Number.isInteger(b.version) && b.version > 0 && b.version < 1e6)
    await pool.query(`INSERT INTO user_tours (user_id, tour, version, status, step) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (user_id, tour) DO UPDATE SET version=GREATEST(user_tours.version, EXCLUDED.version), status=EXCLUDED.status, step=EXCLUDED.step, updated_at=now()`,
    [req.user.id, tour, b.version, b.status === "done" ? "done" : "skipped", String(b.step || "").slice(0, 60)]);
  if (typeof b.off === "boolean")
    await pool.query("INSERT INTO user_tours (user_id, tour, off) VALUES ($1,'*',$2) ON CONFLICT (user_id, tour) DO UPDATE SET off=EXCLUDED.off, updated_at=now()", [req.user.id, b.off]);
  res.json({ ok: true });
}));

// ---------- admin (staff) ----------
const needStaff = (req, res, next) => (req.user.role === "staff" ? next() : res.status(403).json({ code: "not_granted", message: "Signals HQ team only" }));
app.get("/api/admin/users", needUser, needStaff, wrap(async (req, res) => {
  const r = await pool.query("SELECT id, email, name, role, desks, can_write, active, last_login FROM users ORDER BY role, email");
  res.json({ users: r.rows, desks: (await store.query("hq", "desks")).map((d) => ({ id: d.id, name: d.data.name, type: d.data.type, status: d.data.status })) });
}));
app.post("/api/admin/users", needUser, needStaff, wrap(async (req, res) => {
  try {
    const b = req.body;
    if (auth.normEmail(b.email) === req.user.email && (b.role !== "staff" || b.active === false)) throw Object.assign(new Error("You can't remove your own Signals HQ access"), { code: "invalid_argument" });
    const u = await auth.upsertUser({ email: b.email, name: b.name, role: b.role, desks: Array.isArray(b.desks) ? b.desks.map(String) : [], canWrite: b.canWrite !== false, active: b.active !== false });
    if (!u.active) await pool.query("DELETE FROM sessions WHERE user_id=$1", [u.id]);
    res.json({ user: u });
  } catch (e) { sendErr(res, { code: e.code || "invalid_argument", message: e.message }); }
}));
app.post("/api/admin/users/link", needUser, needStaff, wrap(async (req, res) => {
  await auth.sendLoginLink(req.body.email, "/", baseUrl(req));
  res.json({ ok: true });
}));

app.get("/api/admin/plans", needUser, needStaff, wrap(async (req, res) => {
  const o = await plans.overview(); const names = Object.fromEntries((await store.query("hq", "desks")).map((d) => [d.id, d.data.name]));
  res.json({ ...o, names, stripe: billing.enabled() });
}));
app.post("/api/admin/purchases/:id", needUser, needStaff, wrap(async (req, res) => {
  try { await plans.setInvoice(+req.params.id, String(req.body.invoiceStatus), req.user); res.json({ ok: true }); } catch (e) { sendErr(res, e); }
}));

// ---------- signal sources (staff) ----------
const SE = (res, e) => sendErr(res, e.code ? e : { code: "invalid_argument", message: e.message });
app.get("/api/sources", needUser, needStaff, wrap(async (req, res) => {
  const [list, packs, score] = await Promise.all([sources.listSources(), sources.listPacks(), sources.scorecard()]);
  res.json({ sources: list, packs, score, meta: { methods: sources.METHODS, statuses: sources.STATUSES, kinds: sources.KINDS, subjects: sources.SUBJECTS, schedules: sources.SCHEDULES, access: sources.ACCESS } });
}));
app.post("/api/sources", needUser, needStaff, wrap(async (req, res) => { try { res.json({ source: await sources.saveSource(req.body, req.user.email) }); } catch (e) { SE(res, e); } }));
app.post("/api/sources/:id/status", needUser, needStaff, wrap(async (req, res) => { try { res.json({ source: await sources.setStatus(req.params.id, req.body.status, req.user.email) }); } catch (e) { SE(res, e); } }));
app.post("/api/sources/:id/run", needUser, needStaff, wrap(async (req, res) => { try { res.json({ results: await sources.runSource(req.params.id, "manual") }); } catch (e) { SE(res, e); } }));
app.post("/api/sources/:id/paste", needUser, needStaff, wrap(async (req, res) => {
  try { const s = await sources.getSource(req.params.id); if (!s) throw Object.assign(new Error("No such source"), { code: "not_found" });
    res.json(await sources.push(req.params.id, { scope: s.mode === "per_desk" ? String(req.body.desk || "") : "", items: sources.parsePasted(req.body.text, s.config), note: `Pasted by ${req.user.name || req.user.email}`, trigger: "manual" })); } catch (e) { SE(res, e); }
}));
app.get("/api/sources/:id/runs", needUser, needStaff, wrap(async (req, res) => res.json({ runs: await sources.runsFor(req.params.id === "all" ? null : req.params.id, 50) })));
app.get("/api/sources/:id/pool", needUser, needStaff, wrap(async (req, res) => res.json({ items: await sources.poolFor(req.params.id === "all" ? null : req.params.id, 80) })));
app.post("/api/packs", needUser, needStaff, wrap(async (req, res) => { try { res.json({ id: await sources.savePack(req.body) }); } catch (e) { SE(res, e); } }));
app.delete("/api/packs/:id", needUser, needStaff, wrap(async (req, res) => { await sources.deletePack(req.params.id); res.json({ ok: true }); }));
app.get("/api/access", needUser, needStaff, wrap(async (req, res) => res.json(await sources.matrix())));
app.post("/api/access/desk/:desk", needUser, needStaff, wrap(async (req, res) => {
  try { if (req.body.settings) await sources.setDeskSettings(req.params.desk, req.body.settings, req.user.email); if (Array.isArray(req.body.packs)) await sources.setDeskPacks(req.params.desk, req.body.packs); res.json({ ok: true }); } catch (e) { SE(res, e); }
}));
app.post("/api/access/cell", needUser, needStaff, wrap(async (req, res) => {
  try { await sources.setDeskSource(String(req.body.desk), String(req.body.source), req.body, req.user.email); res.json({ ok: true }); } catch (e) { SE(res, e); }
}));

// ---------- runner API (bearer token) ----------
const needRunner = (req, res, next) => {
  const want = process.env.RUNNER_TOKEN || "";
  const got = String(req.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (want.length >= 32 && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return next();
  res.status(401).json({ code: "not_granted", message: "Bad runner token" });
};
const R = "/api/runner";
app.get(`${R}/spaces`, needRunner, wrap(async (req, res) => res.json({ spaces: await store.listSpaces() })));
app.post(`${R}/query`, needRunner, wrap(async (req, res) => {
  try { const q = req.body; res.json({ docs: await store.query(q.space, q.coll, { where: q.where, orderBy: q.orderBy, limit: q.limit }) }); } catch (e) { sendErr(res, e); }
}));
app.get(`${R}/doc`, needRunner, wrap(async (req, res) => {
  try { res.json(await store.getDoc(req.query.space, req.query.path)); } catch (e) { sendErr(res, e); }
}));
app.put(`${R}/doc`, needRunner, wrap(async (req, res) => {
  try { const b = req.body; await leadGate(b.space, b.path, { name: "Signals runner (automated)" }); res.json({ version: await store.setDoc(b.space, b.path, b.data, "runner", b.ifVersion) }); } catch (e) { sendErr(res, e); }
}));
app.patch(`${R}/doc`, needRunner, wrap(async (req, res) => {
  try { const b = req.body; res.json({ version: await store.updateDoc(b.space, b.path, b.data, "runner", b.ifVersion) }); } catch (e) { sendErr(res, e); }
}));
app.delete(`${R}/doc`, needRunner, wrap(async (req, res) => {
  try { await store.deleteDoc(req.query.space, req.query.path, req.query.ifVersion ? +req.query.ifVersion : undefined); res.json({ ok: true }); } catch (e) { sendErr(res, e); }
}));
// Signal sources for the Claude runner: what's due, and a place to push what it found
app.get(`${R}/sources`, needRunner, wrap(async (req, res) => res.json({ sources: await sources.listSources() })));
app.get(`${R}/sources/due`, needRunner, wrap(async (req, res) => res.json({ due: await sources.dueForRunner({ all: req.query.all === "1" }) })));
app.post(`${R}/sources/:id/items`, needRunner, wrap(async (req, res) => {
  try { res.json(await sources.push(req.params.id, { scope: String(req.body.desk || req.body.scope || ""), items: req.body.items, note: req.body.note })); } catch (e) { SE(res, e); }
}));
// Email from the runner (first looks, onboarding questions) goes out through Signals HQ's own domain, never a personal mailbox.
// Body: { to, subject, body, replyThreadId? }. Replies come back to the thread and show in HQ onboarding.
app.post(`${R}/mail/send`, needRunner, wrap(async (req, res) => {
  try { res.json(await inbox.tools.send_message(req.body || {})); } catch (e) { sendErr(res, e); }
}));
// Remove every document in one desk's space (used when HQ deletes a desk). HQ itself can't be removed this way.
app.post(`${R}/delete-space`, needRunner, wrap(async (req, res) => {
  const space = String(req.body.space || "");
  if (!/^desk:[A-Za-z0-9_\-.~:@+]{1,200}$/.test(space) || req.body.confirm !== space) return sendErr(res, { code: "invalid_argument", message: "Pass {space: \"desk:<id>\", confirm: \"desk:<id>\"}" });
  const r = await pool.query("DELETE FROM docs WHERE space=$1", [space]);
  await pool.query("UPDATE users SET desks = array_remove(desks, $1)", [space.slice(5)]);
  res.json({ ok: true, deleted: r.rowCount });
}));

app.use((err, req, res, next) => { console.error(err); res.status(500).json({ code: "unavailable", message: "Server error" }); });

const port = +process.env.PORT || 8080;
migrate().then(() => app.listen(port, () => { console.log(`Signals HQ on :${port}`); sources.startScheduler(); notify.startScheduler(); })).catch((e) => { console.error("Startup failed:", e); process.exit(1); });
