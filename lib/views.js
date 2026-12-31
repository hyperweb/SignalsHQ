// HTML for sign-in, the desk chooser, admin, and the wrapper around the HQ and desk pages.
const fs = require("fs");
const path = require("path");
const { escapeHtml: esc } = require("./auth");

const PAGES = {};
function pageSource(kind) {
  if (!PAGES[kind] || process.env.NODE_ENV !== "production") {
    let html = fs.readFileSync(path.join(__dirname, "..", "pages", `${kind}.html`), "utf8");
    for (const [a, b] of REPLACE) html = html.split(a).join(b);
    PAGES[kind] = html;
  }
  return PAGES[kind];
}
// Wording that only made sense inside claude.ai
const REPLACE = [
  ["Add it in claude.ai Settings, Connectors.", "Ask the Signals HQ team to set it up."],
  ["Reconnect ${server} in claude.ai Settings, Connectors.", "Ask the Signals HQ team to reconnect ${server}."],
  ["Reconnect Crunchbase in claude.ai Settings, Connectors, then", "Ask the Signals HQ team to reconnect Crunchbase, then"],
  ["Open Signals HQ in claude.ai while signed in.", "Couldn't connect to Signals HQ. Reload the page."],
  ["Open this desk in claude.ai while signed in to see its signals and leads.", "Couldn't connect. Reload the page to see its signals and leads."],
  ["Share the new desk with the customer from its Share menu.", "Give the customer access from Admin."],
];

const LOGO = `<img src="/brand/signals-hq-horizontal-on-light.svg" alt="Signals HQ" class="shq-logo shq-brand on-light"><img src="/brand/signals-hq-horizontal-on-dark.svg" alt="Signals HQ" class="shq-logo shq-brand on-dark">`;
const LOGO_STACKED = `<img src="/brand/signals-hq-stacked-on-light.svg" alt="Signals HQ" class="shq-stack shq-brand on-light"><img src="/brand/signals-hq-stacked-on-dark.svg" alt="Signals HQ" class="shq-stack shq-brand on-dark">`;
// Look: "brand" (the Signals HQ look, default) or "classic". Chosen in the header, remembered per browser.
const LOOK = `<script>(function(){var c=null;try{c=localStorage.getItem("shq-look")}catch(e){}if(c!=="classic")document.documentElement.classList.add("brand")})();</script>`;
const HEAD = `<link rel="icon" href="/favicon.svg" type="image/svg+xml">`;
const THEME = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,600..900&family=Figtree:wght@400;500;600;700&display=swap"><link rel="stylesheet" href="/brand/signals-theme.css">`;
const LOGO_CSS = `.shq-brand.on-dark{display:none}@media (prefers-color-scheme:dark){.shq-brand.on-light{display:none}.shq-brand.on-dark{display:block}}.shq-stack{height:120px;width:auto;margin:0 auto 4px}`;
const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@500;600;700&family=Public+Sans:wght@400;500;600&display=swap">`;
const BASE_CSS = `
:root{--bg:#f2f4f7;--surface:#fff;--sunk:#e6eaf0;--line:#d3d9e2;--fg:#141b26;--muted:#5a6475;--accent:#1d4ed8;--accent-fg:#fff;--good:#17733a;--good-soft:#d9efe0;--bad:#b0321e;--bad-soft:#f7ddd7;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0f141c;--surface:#161d28;--sunk:#1e2735;--line:#2c3746;--fg:#e3e9f2;--muted:#93a0b4;--accent:#7aa2ff;--accent-fg:#0b1220;--good:#6fd08a;--good-soft:#153222;--bad:#f08a78;--bad-soft:#3d1c16;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 "Public Sans",system-ui,sans-serif}
h1,h2{font-family:"Familjen Grotesk",system-ui,sans-serif;margin:0}
.shq-logo{height:30px;width:auto;display:block}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:28px}
.btn{border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:6px;padding:9px 14px;font:inherit;cursor:pointer;text-decoration:none;display:inline-block}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-fg);font-weight:600}
input,select{font:inherit;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:9px 10px;width:100%}
label{display:flex;flex-direction:column;gap:5px;font-size:13px;color:var(--muted);font-weight:500}
.muted{color:var(--muted)}.ok{background:var(--good-soft);color:var(--good);padding:10px 12px;border-radius:6px;margin:0}.err{background:var(--bad-soft);color:var(--bad);padding:10px 12px;border-radius:6px;margin:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}`;

function shell(title, body, extraCss = "") {
  return `<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${HEAD}${LOOK}${FONTS}<style>${BASE_CSS}${LOGO_CSS}${extraCss}</style></head><body>${body}${THEME}</body></html>`;
}

function login({ next, sent, email = "", error = "" }) {
  return shell("Sign in · Signals HQ", `
<main style="min-height:100vh;display:grid;place-items:center;padding:24px 16px">
  <div class="card" style="width:100%;max-width:420px;display:flex;flex-direction:column;gap:18px">
    ${LOGO_STACKED}
    <div style="text-align:center"><h1 style="font-size:24px">Sign in</h1><p class="muted" style="margin:4px 0 0">Hear the moment a buyer is ready.</p></div>
    ${error ? `<p class="err">${esc(error)}</p>` : ""}
    ${sent ? `<p class="ok">If ${esc(email)} has access, a sign-in link is on its way. It expires in 20 minutes.</p><a class="btn" href="/login?next=${encodeURIComponent(next)}">Use a different email</a>` : `
    <form method="post" action="/login" style="display:flex;flex-direction:column;gap:14px">
      <input type="hidden" name="next" value="${esc(next)}">
      <label>Work email<input type="email" name="email" required autocomplete="email" autofocus></label>
      <button class="btn primary" type="submit">Email me a sign-in link</button>
    </form>
    <p class="muted" style="margin:0;font-size:13px">No password needed. We email you a one-time link.</p>`}
  </div>
</main>`);
}

function confirmSignIn({ t }) {
  return shell("Sign in · Signals HQ", `
<main style="min-height:100vh;display:grid;place-items:center;padding:24px 16px">
  <div class="card" style="width:100%;max-width:420px;display:flex;flex-direction:column;gap:18px">
    ${LOGO_STACKED}
    <div style="text-align:center"><h1 style="font-size:24px">Sign in</h1><p class="muted" style="margin:4px 0 0">One click and you're in.</p></div>
    <form method="post" action="/auth/verify" style="display:flex;flex-direction:column;gap:14px">
      <input type="hidden" name="t" value="${esc(t)}">
      <button class="btn primary" type="submit" autofocus>Sign in to Signals HQ</button>
    </form>
    <p class="muted" style="margin:0;font-size:13px">This link works once and expires 20 minutes after it was sent.</p>
  </div>
</main>`);
}

function message(title, text) {
  return shell(title, `<main style="min-height:100vh;display:grid;place-items:center;padding:24px 16px"><div class="card" style="max-width:440px;display:flex;flex-direction:column;gap:14px">${LOGO}<h1 style="font-size:22px">${esc(title)}</h1><p class="muted" style="margin:0">${esc(text)}</p><a class="btn" href="/">Back</a></div></main>`);
}

function bar(user, here) {
  const staff = user.role === "staff";
  return `<style>
.shq-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 18px;padding:10px max(16px,env(safe-area-inset-left,0px));border-bottom:1px solid var(--line,#d3d9e2);background:var(--surface,#fff);font:14px/1.4 "Public Sans",system-ui,sans-serif;color:var(--fg,#141b26);margin:-18px calc(-1 * max(16px,env(safe-area-inset-left,0px))) 18px}
.shq-bar .shq-logo{height:26px;width:auto;display:block}.shq-bar nav{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center}
.shq-bar a{color:inherit;text-decoration:none;padding:4px 2px;border-bottom:2px solid transparent}.shq-bar a[aria-current]{border-bottom-color:var(--accent,#1d4ed8);font-weight:600}
.shq-bar form{margin:0}.shq-bar button{font:inherit;background:none;border:1px solid var(--line,#d3d9e2);border-radius:6px;padding:4px 10px;color:inherit;cursor:pointer}
.shq-bar .who{color:var(--muted,#5a6475);font-size:13px}${LOGO_CSS}</style>
<header class="shq-bar"><a href="/" aria-label="Signals HQ home">${LOGO}</a><nav>
${staff ? `<a href="/hq" ${here === "hq" ? 'aria-current="page"' : ""}>HQ</a><a href="/sources" ${here === "sources" ? 'aria-current="page"' : ""}>Signal sources</a><a href="/admin" ${here === "admin" ? 'aria-current="page"' : ""}>People and access</a><a href="/year-review" ${here === "year" ? 'aria-current="page"' : ""}>Year in Review</a>` : ""}
<button type="button" id="shqLook" title="Switch between the new Signals HQ look and the classic look"></button><span class="who">${esc(user.name || user.email)}</span><form method="post" action="/logout"><button type="submit">Sign out</button></form></nav></header>
<script>(function(){var b=document.getElementById("shqLook"),h=document.documentElement;function t(){b.textContent=h.classList.contains("brand")?"Classic look":"New look";}t();b.onclick=function(){var on=!h.classList.contains("brand");h.classList.toggle("brand",on);try{localStorage.setItem("shq-look",on?"brand":"classic")}catch(e){}t();};})();</script>`;
}

// Year in Review: a big call to action at the top of a desk. A dark "screen" panel in both looks,
// with the scope mark sweeping (still for reduced motion).
function yirCta(deskId, year) {
  return `<style>
.yir-cta{display:flex;align-items:center;gap:18px;max-width:1280px;margin:0 auto 16px;padding:18px 22px;border-radius:18px;text-decoration:none;color:#EEF5F9;position:relative;overflow:hidden;
  background:conic-gradient(from 200deg at 100% 0,transparent 0deg,rgba(59,255,140,.20) 46deg,rgba(59,255,140,.05) 72deg,transparent 88deg),radial-gradient(120% 90% at 100% 0,rgba(59,255,140,.14),transparent 60%),#0A1A2E;
  border:1px solid rgba(59,255,140,.42);box-shadow:0 14px 30px -18px rgba(3,10,20,.6);font-family:"Figtree","Avenir Next","Segoe UI",system-ui,sans-serif}
.yir-cta:hover{box-shadow:0 0 32px 2px rgba(59,255,140,.28)}.yir-cta:focus-visible{outline:2px solid #3BFF8C;outline-offset:3px}
.yir-cta svg{flex:none;width:64px;height:64px}.yir-cta .sw{transform-origin:32px 32px;animation:yirspin 4s linear infinite}
.yir-cta .ping{transform-origin:45px 20px;animation:yirping 4s linear infinite;animation-delay:.6s;opacity:0}
@keyframes yirspin{to{transform:rotate(360deg)}}@keyframes yirping{0%{opacity:.9;transform:scale(.4)}25%{opacity:0;transform:scale(2.4)}100%{opacity:0}}
.yir-cta b{display:block;font:900 clamp(24px,4.2vw,40px)/1 "Archivo","Arial Black",Arial,sans-serif;text-transform:uppercase;font-stretch:104%;letter-spacing:-.012em}
.yir-cta small{display:block;margin-top:6px;font-size:15px;color:#9DB1C3}
.yir-cta .go{margin-left:auto;flex:none;background:#3BFF8C;color:#030A14;border-radius:999px;padding:12px 20px;font-weight:700;font-size:15px}
@media (max-width:560px){.yir-cta{flex-wrap:wrap;padding:16px}.yir-cta svg{width:48px;height:48px}.yir-cta .go{margin-left:0;width:100%;text-align:center}}
@media (prefers-reduced-motion:reduce){.yir-cta .sw,.yir-cta .ping{animation:none}}</style>
<a class="yir-cta" href="/desk/${encodeURIComponent(deskId)}/year-in-review" aria-label="Your Year in Review, ${year}">
<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="yirg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7DFFB5"/><stop offset=".5" stop-color="#3BFF8C"/><stop offset="1" stop-color="#12B862"/></linearGradient>
<linearGradient id="yirs" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3BFF8C" stop-opacity="0"/><stop offset="1" stop-color="#3BFF8C" stop-opacity=".5"/></linearGradient></defs>
<circle cx="32" cy="32" r="29" fill="#030A14" stroke="url(#yirg)" stroke-width="3.5"/><circle cx="32" cy="32" r="17" fill="none" stroke="#3BFF8C" stroke-opacity=".35" stroke-width="1.2"/>
<path d="M32 4v56M4 32h56" stroke="#3BFF8C" stroke-opacity=".3" stroke-width="1.2"/>
<g class="sw"><path d="M32 32 L32 3 A29 29 0 0 1 46.5 6.9 Z" fill="url(#yirs)" transform="rotate(-30 32 32)"/><path d="M32 32V3" stroke="#3BFF8C" stroke-width="1.8" stroke-linecap="round"/></g>
<circle cx="45" cy="20" r="3.4" fill="#3BFF8C"/><circle class="ping" cx="45" cy="20" r="3.4" fill="none" stroke="#3BFF8C" stroke-width="1.5"/></svg>
<span><b>Your Year in Review</b><small>Your ${year} on the desk, in about two minutes. Sound on.</small></span><span class="go">Open</span></a>`;
}

// The desk walkthrough: engine, this desk's steps, and what the person has already seen (kept on the server)
const walkSrc = (f) => `/walkthrough/${f}?v=${require("crypto").createHash("sha1").update(fs.readFileSync(path.join(__dirname, "..", "public", "walkthrough", f))).digest("hex").slice(0, 8)}`;
const WALK = `<link rel="stylesheet" href="${walkSrc("walkthrough.css")}"><script src="${walkSrc("walkthrough.js")}"></script><script src="${walkSrc("desk.tour.js")}"></script>
<script>(function(){var u=(window.__SHQ||{}).user||{},url="/api/tours/desk";
window.deskWalkthrough=Walkthrough.start({tour:window.DESK_TOUR,mount:".shq-bar nav",ctx:{name:u.name,team:!!u.team,canWrite:!!u.canWrite},
store:{load:function(){return fetch(url,{credentials:"same-origin"}).then(function(r){if(!r.ok)throw r.status;return r.json()})},
save:function(p){return fetch(url,{method:"POST",credentials:"same-origin",keepalive:true,headers:{"content-type":"application/json"},body:JSON.stringify(p)}).then(function(r){if(!r.ok)throw r.status})}}})})();</script>`;

function page(kind, space, user, extra = {}) {
  const cfg = { space, user: { id: user.id, name: user.name, email: user.email, team: user.role === "staff", canWrite: user.can_write }, capabilities: ["db", "user", "mcp", "sample"] };
  const inject = `${LOOK}${bar(user, kind)}${extra.yirYear ? yirCta(space.slice(5), extra.yirYear) : ""}<script>window.__SHQ=${JSON.stringify(cfg).replace(/</g, "\\u003c")};</script><script src="/claude-shim.js"></script>`;
  let html = pageSource(kind).replace("<body>", "<body>" + inject);
  if (kind === "desk" && extra.deskName) html = html.replace("<title>Signals Desk</title>", `<title>${esc(extra.deskName)}: Signals Desk</title>`);
  html = html.replace("<html>", '<html lang="en-CA">').replace("</head>", HEAD + "</head>");
  html = html.includes("</body>") ? html.replace(/<\/body>(?![\s\S]*<\/body>)/, THEME + (kind === "desk" ? WALK : "") + "</body>") : html + THEME;
  return html;
}

function chooser({ user, desks }) {
  return shell("Your desks · Signals HQ", `<div style="padding:18px 16px 0">${bar(user, "")}</div>
<main style="max-width:720px;margin:0 auto;padding:8px 16px 48px;display:flex;flex-direction:column;gap:14px">
<h1 style="font-size:26px">Your Signals desks</h1>
${desks.length ? desks.map((d) => `<a class="card" style="padding:16px 18px;color:inherit;text-decoration:none;display:block" href="/desk/${encodeURIComponent(d.id)}"><b>${esc(d.name)}</b><br><span class="muted" style="font-size:13px">${esc(d.type || "")}</span></a>`).join("") : `<p class="muted">No desks are set up for your account yet. Ask the Signals HQ team to add yours.</p>`}
</main>`);
}

function admin(user) {
  return shell("People and access · Signals HQ", `<div style="padding:18px 16px 0">${bar(user, "admin")}</div>
<main style="max-width:1100px;margin:0 auto;padding:8px 16px 48px;display:flex;flex-direction:column;gap:16px">
<div><h1 style="font-size:28px">People and access</h1><p class="muted" style="margin:4px 0 0">Signals HQ team members see HQ and every desk. Partners and clients see only the desks you tick. Sign-in is by emailed link.</p></div>
<section class="card" style="display:flex;flex-direction:column;gap:14px;padding:20px">
  <h2 style="font-size:19px" id="fTitle">Add someone</h2>
  <form id="uForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
    <label>Email<input name="email" type="email" required></label>
    <label>Name<input name="name"></label>
    <label>Role<select name="role"><option value="partner">Agency partner</option><option value="client">Client</option><option value="staff">Signals HQ team</option></select></label>
    <label>Access<select name="canWrite"><option value="1">Can work the desk</option><option value="0">View only</option></select></label>
    <fieldset id="deskBox" style="grid-column:1/-1;border:1px solid var(--line);border-radius:8px;padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px 18px"><legend class="muted" style="font-size:13px;padding:0 4px">Desks</legend></fieldset>
    <div style="grid-column:1/-1;display:flex;flex-wrap:wrap;gap:10px;align-items:center">
      <button class="btn primary" type="submit">Save</button>
      <label style="flex-direction:row;align-items:center;gap:6px;color:var(--fg)"><input type="checkbox" name="sendLink" checked style="width:auto"> Email them a sign-in link</label>
      <button class="btn" type="button" id="fReset">Clear</button><span id="fMsg" class="muted"></span>
    </div>
  </form>
</section>
<section class="card" style="padding:0;overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:760px" id="uTable"></table></section>
<section style="display:flex;flex-direction:column;gap:10px"><div><h2 style="font-size:21px">Plans and billing</h2><p class="muted" style="margin:4px 0 0" id="pNote">Each desk's plan and lead balance. Set or change a plan from the desk itself (Get more leads, Signals HQ team section).</p></div>
<div class="card" style="padding:0;overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:760px" id="pTable"></table></div>
<h3 style="font-size:16px;margin:8px 0 0">To invoice</h3><p class="muted" style="margin:0;font-size:13px">Top-ups and upgrades bought without a card. Invoice them in QuickBooks Online Canada, then mark them here.</p>
<div class="card" style="padding:0;overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:640px" id="iTable"></table></div></section>
</main>
<style>th,td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line);vertical-align:top;font-size:14px}th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);background:var(--sunk)}td small{color:var(--muted)}tr.off td{opacity:.55}</style>
<script>
const $=s=>document.querySelector(s), esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ROLE={staff:"Signals HQ team",partner:"Agency partner",client:"Client"};
let D={users:[],desks:[]};
async function api(m,u,b){const r=await fetch(u,{method:m,headers:b?{"content-type":"application/json"}:{},body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.message||"Failed");return j;}
async function load(){D=await api("GET","/api/admin/users");draw();}
function draw(){
  $("#deskBox").innerHTML='<legend class="muted" style="font-size:13px;padding:0 4px">Desks</legend>'+D.desks.map(d=>'<label style="flex-direction:row;align-items:center;gap:6px;color:var(--fg)"><input type="checkbox" name="desk" value="'+esc(d.id)+'" style="width:auto"> '+esc(d.name)+'</label>').join("");
  const dn=id=>(D.desks.find(d=>d.id===id)||{}).name||id;
  const t=v=>v?new Date(v).toLocaleString("en-CA",{timeZone:"America/Toronto",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"Never";
  $("#uTable").innerHTML="<thead><tr><th>Person</th><th>Role</th><th>Desks</th><th>Access</th><th>Last sign-in</th><th></th></tr></thead><tbody>"+D.users.map(u=>'<tr class="'+(u.active?"":"off")+'"><td><b>'+esc(u.name||"–")+'</b><br><small>'+esc(u.email)+'</small></td><td>'+ROLE[u.role]+(u.active?"":" · removed")+'</td><td>'+(u.role==="staff"?"All":u.desks.map(dn).map(esc).join("<br>")||"None")+'</td><td>'+(u.can_write?"Can work":"View only")+'</td><td>'+t(u.last_login)+'</td><td style="white-space:nowrap"><button class="btn" data-edit="'+esc(u.email)+'">Edit</button> <button class="btn" data-link="'+esc(u.email)+'" '+(u.active?"":"disabled")+'>Send link</button> <button class="btn" data-off="'+esc(u.email)+'">'+(u.active?"Remove":"Restore")+'</button></td></tr>').join("")+"</tbody>";
  document.querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>edit(D.users.find(u=>u.email===b.dataset.edit)));
  document.querySelectorAll("[data-link]").forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api("POST","/api/admin/users/link",{email:b.dataset.link});b.textContent="Sent";}catch(e){b.textContent=e.message;}});
  document.querySelectorAll("[data-off]").forEach(b=>b.onclick=async()=>{const u=D.users.find(x=>x.email===b.dataset.off);try{await api("POST","/api/admin/users",{email:u.email,name:u.name,role:u.role,desks:u.desks,canWrite:u.can_write,active:!u.active});load();}catch(e){$("#fMsg").textContent=e.message;}});
}
function edit(u){const f=$("#uForm");f.email.value=u.email;f.name.value=u.name;f.role.value=u.role;f.canWrite.value=u.can_write?"1":"0";f.sendLink.checked=false;
  f.querySelectorAll("[name=desk]").forEach(c=>c.checked=u.desks.includes(c.value));$("#fTitle").textContent="Edit "+(u.name||u.email);f.scrollIntoView({block:"nearest"});}
$("#fReset").onclick=()=>{$("#uForm").reset();$("#fTitle").textContent="Add someone";$("#fMsg").textContent="";};
$("#uForm").onsubmit=async e=>{e.preventDefault();const f=e.target,m=$("#fMsg");m.textContent="Saving…";
  try{await api("POST","/api/admin/users",{email:f.email.value,name:f.name.value.trim(),role:f.role.value,canWrite:f.canWrite.value==="1",desks:[...f.querySelectorAll("[name=desk]:checked")].map(c=>c.value)});
    if(f.sendLink.checked)await api("POST","/api/admin/users/link",{email:f.email.value});
    m.textContent=f.sendLink.checked?"Saved, sign-in link sent.":"Saved.";f.reset();$("#fTitle").textContent="Add someone";load();}catch(x){m.textContent=x.message;}};
load();
async function loadPlans(){let P;try{P=await api("GET","/api/admin/plans");}catch(e){$("#pTable").innerHTML="<tbody><tr><td>"+esc(e.message)+"</td></tr></tbody>";return;}
  const nm=id=>P.names[id]||id, m=n=>"$"+Number(n||0).toLocaleString("en-CA"), dd=d=>d?new Date(d+"T12:00:00").toLocaleDateString("en-CA",{month:"short",day:"numeric",year:"numeric"}):"";
  $("#pNote").textContent=(P.stripe?"Card payments are on (Stripe). ":"Card payments are off: purchases are invoiced by the Signals HQ team. ")+"Set or change a plan from the desk itself (Get more leads, Signals HQ team section).";
  $("#pTable").innerHTML="<thead><tr><th>Desk</th><th>Plan</th><th>Leads left</th><th>Used this cycle</th><th>Renews</th><th>Billing</th></tr></thead><tbody>"+(P.plans.length?P.plans.map(p=>'<tr><td><a href="/desk/'+encodeURIComponent(p.deskId)+'">'+esc(nm(p.deskId))+'</a></td><td>'+esc(p.label||p.name)+' <small>'+m(p.monthlyPrice)+(p.term?' once, ':'/mo, ')+p.monthlyLeads+' leads'+(p.pendingName?', moving to '+esc(p.pendingName):'')+'</small></td><td><b>'+p.left+'</b>'+(p.out?' <small>out</small>':p.low?' <small>low</small>':'')+'</td><td>'+p.usedThisCycle+'</td><td>'+(p.term?(p.ended?'Ended ':'Ends '):'')+dd(p.renews)+'</td><td>'+(p.billing.stripe?"Stripe":"Invoiced")+(p.billing.status==="past_due"?" <small>payment failed</small>":"")+'</td></tr>').join(""):'<tr><td colspan="6" class="muted">No desks have a plan yet.</td></tr>')+"</tbody>";
  $("#iTable").innerHTML="<thead><tr><th>When</th><th>Desk</th><th>What</th><th>Amount</th><th>By</th><th></th></tr></thead><tbody>"+(P.toInvoice.length?P.toInvoice.map(x=>'<tr><td>'+esc(new Date(x.created_at).toLocaleString("en-CA",{timeZone:"America/Toronto",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}))+'</td><td>'+esc(nm(x.desk_id))+'</td><td>'+(x.kind==="topup"?x.leads+" extra leads":"Upgrade "+esc(x.from_plan)+" to "+esc(x.to_plan))+'</td><td>'+m(x.amount)+' <small>plus tax</small></td><td>'+esc(x.requested_by_name||"")+'</td><td style="white-space:nowrap"><button class="btn" data-inv="'+x.id+'" data-s="invoiced">Mark invoiced</button> <button class="btn" data-inv="'+x.id+'" data-s="waived">Waive</button></td></tr>').join(""):'<tr><td colspan="6" class="muted">Nothing waiting.</td></tr>')+"</tbody>";
  document.querySelectorAll("[data-inv]").forEach(b=>b.onclick=async()=>{b.disabled=true;try{await api("POST","/api/admin/purchases/"+b.dataset.inv,{invoiceStatus:b.dataset.s});loadPlans();}catch(e){b.textContent=e.message;}});}
loadPlans();
</script>`);
}

function sources(user) {
  const body = fs.readFileSync(path.join(__dirname, "..", "pages", "sources.html"), "utf8");
  return shell("Signal sources · Signals HQ", `<div style="padding:18px 16px 0">${bar(user, "sources")}</div>${body}`);
}

module.exports = { login, confirmSignIn, message, page, chooser, admin, sources, shell, bar };
