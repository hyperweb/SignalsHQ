// Server-side stand-ins for the claude.ai connectors and Claude calls the pages make.
// Each tool returns the same envelope the pages read: { payload }.
// Tools not wired yet reject with a code the pages already handle, so the feature
// shows as unavailable instead of breaking the page.

class ToolError extends Error {
  constructor(code, message, retryable = false) { super(message); this.code = code; this.retryable = retryable; }
}

async function jsonFetch(url, opts, label) {
  let r;
  try { r = await fetch(url, opts); } catch (e) { throw new ToolError("unavailable", `${label} could not be reached`, true); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 429) throw new ToolError("rate_limited", `${label} is rate limiting requests`, true);
  if (!r.ok) throw new ToolError("tool_error", j.error || j.message || `${label} returned ${r.status}`);
  return j;
}

// ---------- Firecrawl ----------
const fcHeaders = () => {
  if (!process.env.FIRECRAWL_API_KEY) throw new ToolError("server_not_connected", "Firecrawl isn't set up on this server yet");
  return { authorization: `Bearer ${process.env.FIRECRAWL_API_KEY}`, "content-type": "application/json" };
};
const firecrawl = {
  async firecrawl_scrape(a) {
    const body = { url: a.url, formats: a.formats || ["markdown"], onlyMainContent: a.onlyMainContent !== false };
    const j = await jsonFetch("https://api.firecrawl.dev/v1/scrape", { method: "POST", headers: fcHeaders(), body: JSON.stringify(body) }, "Firecrawl");
    return j.data || j;
  },
  async firecrawl_search(a) {
    const body = { query: a.query, limit: Math.min(+a.limit || 5, 20) };
    const j = await jsonFetch("https://api.firecrawl.dev/v1/search", { method: "POST", headers: fcHeaders(), body: JSON.stringify(body) }, "Firecrawl");
    return { web: j.data || [] };
  },
};

// ---------- Crunchbase (REST API v4) ----------
const cbKey = () => {
  if (!process.env.CRUNCHBASE_API_KEY) throw new ToolError("server_not_connected", "Crunchbase isn't set up on this server yet");
  return process.env.CRUNCHBASE_API_KEY;
};
const crunchbase = {
  async cb_expert_resolve_entity(a) {
    const key = cbKey();
    const q = new URLSearchParams({ query: a.name || (a.domains || [])[0] || "", collection_ids: "organizations", limit: "5" });
    const ac = await jsonFetch(`https://api.crunchbase.com/api/v4/autocompletes?${q}`, { headers: { "X-cb-user-key": key } }, "Crunchbase");
    const hit = (ac.entities || [])[0];
    if (!hit) return { found: false, candidates: [] };
    const fields = "short_description,website_url,location_identifiers,num_employees_enum,founded_on,categories,funding_total,last_funding_type,last_funding_at,linkedin";
    const ent = await jsonFetch(`https://api.crunchbase.com/api/v4/entities/organizations/${encodeURIComponent(hit.identifier.permalink)}?field_ids=${fields}`,
      { headers: { "X-cb-user-key": key } }, "Crunchbase");
    return { found: true, name: hit.identifier.value, permalink: hit.identifier.permalink, properties: ent.properties || {}, candidates: (ac.entities || []).map((e) => e.identifier.value) };
  },
  // On-demand lookup from a desk (Signals HQ team only). Strict match: the Crunchbase website has to be
  // the company's own domain. Otherwise it hands back candidates for a person to pick (by permalink).
  async cb_lookup_company(a) {
    const key = cbKey(), H = { headers: { "X-cb-user-key": key } };
    const domain = bareDomain(a.domain), name = String(a.name || "").trim().slice(0, 140);
    const permalink = String(a.permalink || "").trim();
    if (!permalink && !name && !domain) throw new ToolError("invalid_argument", "Give a company name or web address");
    const get = (p, fields, cards) => jsonFetch(`https://api.crunchbase.com/api/v4/entities/organizations/${encodeURIComponent(p)}?field_ids=${fields}${cards ? "&card_ids=" + cards : ""}`, H, "Crunchbase");
    let pick = permalink, matchedBy = permalink ? "picked" : "", candidates = [];
    if (!pick) {
      const seen = new Map();
      for (const q of [name, domain && domain.split(".")[0]].filter(Boolean)) {
        const ac = await jsonFetch(`https://api.crunchbase.com/api/v4/autocompletes?${new URLSearchParams({ query: q, collection_ids: "organizations", limit: "5" })}`, H, "Crunchbase");
        for (const e of ac.entities || []) if (!seen.has(e.identifier.permalink)) seen.set(e.identifier.permalink, e.identifier.value);
        if (seen.size >= 5) break;
      }
      for (const [p, v] of [...seen].slice(0, 5)) {
        const ent = await get(p, "website_url,location_identifiers,short_description").catch(() => null);
        const pr = ent?.properties || {};
        const c = { permalink: p, name: v, website: pr.website_url || "", hq: hqOf(pr.location_identifiers), description: String(pr.short_description || "").slice(0, 200) };
        candidates.push(c);
        if (!pick && domain && bareDomain(c.website) === domain) { pick = p; matchedBy = "domain"; }
      }
      if (!pick) return { found: false, note: candidates.length ? "No Crunchbase profile has this company's web address. If one of these is the same business, pick it." : "Crunchbase has no profile under this name or web address.", candidates };
    }
    const fields = "identifier,short_description,website_url,location_identifiers,num_employees_enum,founded_on,categories,revenue_range,funding_total,last_funding_type,last_funding_at,operating_status,linkedin";
    let ent;
    try { ent = await get(pick, fields, "press_references"); } catch (e) { ent = await get(pick, fields); }
    const pr = ent.properties || {}, id = pr.identifier || {};
    const raised = pr.funding_total && +pr.funding_total.value_usd > 0;
    return {
      found: true, matchedBy, permalink: id.permalink || pick, name: id.value || "",
      url: `https://www.crunchbase.com/organization/${id.permalink || pick}`,
      website: pr.website_url || "", description: pr.short_description || "",
      employees: EMP[pr.num_employees_enum] || "", founded: String(pr.founded_on?.value || "").slice(0, 4),
      hq: hqOf(pr.location_identifiers), industries: (pr.categories || []).map((c) => c.value).slice(0, 8),
      revenue: REV[pr.revenue_range] || "", status: pr.operating_status || "",
      funding: raised ? { totalUsd: Math.round(+pr.funding_total.value_usd), lastType: pr.last_funding_type || "", lastAt: pr.last_funding_at || "" } : null,
      linkedin: pr.linkedin?.value || "",
      press: ((ent.cards || {}).press_references || []).slice(0, 3).map((n) => ({ title: n.title || "", url: n.url?.value || "", date: n.posted_on || "", publisher: n.publisher || "" })),
      candidates: candidates.filter((c) => c.permalink !== pick),
    };
  },
};
const bareDomain = (v) => String(v || "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0].replace(/\.$/, "");
const hqOf = (locs) => { const l = locs || [], by = (t) => (l.find((x) => x.location_type === t) || {}).value; return [by("city"), by("region"), by("country")].filter(Boolean).join(", "); };
const EMP = { c_00001_00010: "1-10", c_00011_00050: "11-50", c_00051_00100: "51-100", c_00101_00250: "101-250", c_00251_00500: "251-500", c_00501_01000: "501-1,000", c_01001_05000: "1,001-5,000", c_05001_10000: "5,001-10,000", c_10001_max: "10,001+" };
const REV = { r_00000000: "Under $1M", r_00001000: "$1M to $10M", r_00010000: "$10M to $50M", r_00050000: "$50M to $100M", r_00100000: "$100M to $500M", r_00500000: "$500M to $1B", r_01000000: "$1B to $10B", r_10000000: "$10B+" };

// ---------- Mail (Signals HQ's own sending and receiving domains, through Resend) ----------
// Required lazily: inbox.js loads the store, which this module doesn't otherwise need.

// ---------- registry ----------
const SERVERS = {
  Firecrawl: { tools: firecrawl, staffOnly: false },
  Crunchbase: { tools: crunchbase, staffOnly: true },
  Mail: { get tools() { return require("./inbox").tools; }, staffOnly: true },
};

async function callTool(server, tool, args, access) {
  const s = SERVERS[server];
  if (!s) throw new ToolError("server_not_connected", `${server} isn't connected to Signals HQ yet`);
  if (s.staffOnly && !access.team) throw new ToolError("not_granted", `${server} is only available to the Signals HQ team`);
  const fn = s.tools[tool];
  if (!fn) throw new ToolError("tool_not_found", `${server} ${tool} isn't available on Signals HQ yet`);
  try { return { payload: await fn(args || {}) }; }
  catch (e) { if (e instanceof ToolError) throw e; throw new ToolError(e.code || "tool_error", e.message); }
}
function listTools() {
  return Object.entries(SERVERS).flatMap(([server, s]) => Object.keys(s.tools).map((name) => ({ server, name })));
}

// ---------- Claude (sample) ----------
const MODELS = {
  quick: process.env.ANTHROPIC_MODEL_QUICK || "claude-haiku-5-5",
  default: process.env.ANTHROPIC_MODEL_DEFAULT || "claude-sonnet-5-5",
  complex: process.env.ANTHROPIC_MODEL_COMPLEX || "claude-opus-5-5",
};
async function sample(input, { modelTier = "default", json = false, maxTokens = 8000 } = {}) {
  if (!process.env.ANTHROPIC_API_KEY) throw new ToolError("not_granted", "Claude isn't set up on this server yet");
  const messages = typeof input === "string" ? [{ role: "user", content: input }] : (input || []).map((m) => ({ role: m.role, content: String(m.content) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") throw new ToolError("invalid_argument", "Input must end with a user message");
  const body = {
    model: MODELS[modelTier] || MODELS.default, max_tokens: maxTokens, messages,
    ...(json ? { system: "Reply with valid JSON only. No prose, no code fences." } : {}),
  };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 429 || r.status === 529) throw new ToolError("rate_limited", "Claude is busy", true);
  if (!r.ok) throw new ToolError("unavailable", j.error?.message || `Claude returned ${r.status}`);
  const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
  const out = { text, truncated: j.stop_reason === "max_tokens", modelApplied: j.model };
  if (json) out.value = parseJson(text);
  return out;
}
function parseJson(text) {
  const t = String(text).replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  try { return JSON.parse(t); } catch {}
  const s = t.search(/[[{]/);
  if (s >= 0) {
    const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    try { return JSON.parse(t.slice(s, end + 1)); } catch {}
  }
  throw new ToolError("transform_error", "Claude's answer wasn't valid JSON");
}

module.exports = { callTool, listTools, sample, ToolError };
