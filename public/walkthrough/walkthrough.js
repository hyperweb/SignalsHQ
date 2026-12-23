/* Guided walkthrough engine. No dependencies, one global: Walkthrough.
   Same file in every product: put product wording and steps in a tour file, never in here.
   Walkthrough.start({ tour, store, ctx, mount })  see references/tour-format.md */
(function () {
  "use strict";
  const ENGINE = "1.0.0";
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (el) => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  // First visible match, so a hidden copy of an element is never highlighted
  const find = (sel) => { if (!sel) return null; for (const s of [].concat(sel)) for (const el of document.querySelectorAll(s)) if (shown(el)) return el; return null; };
  async function until(fn, ms) { const end = performance.now() + ms; for (;;) { const v = fn(); if (v) return v; if (performance.now() > end) return null; await wait(60); } }
  // Resolves once the page has stopped redrawing (or after max ms)
  function settled(quiet, max) {
    return new Promise((res) => {
      let t; const done = () => { mo.disconnect(); clearTimeout(t); clearTimeout(cap); res(); };
      const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, quiet); });
      mo.observe(document.body, { childList: true, subtree: true });
      t = setTimeout(done, quiet); const cap = setTimeout(done, max);
    });
  }
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function button(label, cls, fn) { const b = el("button", "wt-btn " + (cls || ""), label); b.type = "button"; b.onclick = fn; return b; }

  // Default store: this browser only. Pass your own {load, save} to keep it with the person's account.
  function browserStore(key) {
    const read = () => { try { return JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) { return {}; } };
    return { load: async () => read(), save: async (patch) => { try { localStorage.setItem(key, JSON.stringify({ ...read(), ...patch })); } catch (e) {} } };
  }

  function start(opts) {
    const { tour, mount } = opts, ctx = opts.ctx || {}, store = opts.store || browserStore("wt-" + tour.id);
    let state = {}, run = null, menu = null, launch = null;
    const save = (patch) => { state = { ...state, ...patch }; return Promise.resolve(store.save(patch)).catch((e) => console.warn("[walkthrough] couldn't save", e)); };
    const allowed = (s) => { try { return !s.when || !!s.when(ctx); } catch (e) { return false; } };
    const stepsFor = (since) => tour.steps.filter((s) => allowed(s) && (since == null || (s.since || 1) > since));
    const news = () => (state.version && state.version < tour.version ? stepsFor(state.version) : []);
    const emit = (type, detail) => document.dispatchEvent(new CustomEvent("walkthrough", { detail: { type, tour: tour.id, ...detail } }));

    /* ---------- running ---------- */
    function begin(steps, intro) {
      if (run || !steps.length) return;
      closeMenu();
      const root = el("div", "wt-root"), block = el("div", "wt-block"), spot = el("div", "wt-spot"), card = el("div", "wt-card");
      card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true"); card.tabIndex = -1;
      card.setAttribute("aria-labelledby", "wt-title"); card.setAttribute("aria-describedby", "wt-body");
      root.append(block, spot, card); document.body.append(root);
      run = { root, spot, card, steps: steps.slice(), i: -1, target: null, busy: false, back: document.activeElement, raf: 0, last: "", skipped: [] };
      document.addEventListener("keydown", onKey, true);
      loop();
      if (intro) showIntro(intro); else go(0, 1);
      emit("start", { steps: steps.length });
    }
    async function end(how) {
      if (!run) return; const r = run, step = r.steps[r.i]; run = null;
      cancelAnimationFrame(r.raf); document.removeEventListener("keydown", onKey, true); r.root.remove();
      if (step && step.close) find(step.close)?.click();
      if (r.i >= 0 && tour.home) find(tour.home)?.click();
      const to = r.back && r.back !== document.body && shown(r.back) ? r.back : launch; to?.focus?.({ preventScroll: true });
      if (r.i >= 0) window.scrollTo({ top: 0, behavior: reduced() ? "auto" : "smooth" });
      emit(how, { step: step ? step.id : null, skipped: r.skipped });
      const patch = { version: tour.version, status: state.status === "done" ? "done" : how, step: step ? step.id : "" };
      if (how === "off") Object.assign(patch, { status: "skipped", off: true });
      await save(patch); syncMenu();
    }
    async function go(i, dir) {
      const r = run; if (!r || r.busy) return;
      if (i >= r.steps.length) return end("done");
      if (i < 0) return;
      r.busy = true;
      const prev = r.steps[r.i]; if (prev && prev.close) { find(prev.close)?.click(); await wait(60); }
      const s = r.steps[i]; let view = s, t = null, opened = true;
      for (const sel of [].concat(s.open || [])) { const o = await until(() => find(sel), 900); if (!o) { opened = false; break; } o.click(); await wait(80); }
      if (opened) t = await until(() => find(s.target), s.wait || 1200);
      if (!t && s.else) { t = find(s.else.target); if (t) view = { ...s, ...s.else }; }
      if (run !== r) return;
      r.busy = false;
      if (!t) { // the page doesn't have this right now: leave it out rather than point at nothing
        r.skipped.push(s.id); console.warn(`[walkthrough] "${s.id}" has nothing to point at, left out`);
        r.steps.splice(i, 1);
        if (s.close) find(s.close)?.click();
        r.i = -1;
        if (!r.steps.length) return end("done");
        return go(dir > 0 ? i : Math.max(0, i - 1), dir);
      }
      r.i = i; r.sel = view.target; r.target = t; r.lost = 0;
      draw(view); bring(t); emit("step", { step: s.id, index: i });
    }
    function bring(t) {
      const phone = innerWidth < 640, r = t.getBoundingClientRect(), keep = t.style.scrollMarginTop;
      t.style.scrollMarginTop = phone ? "76px" : "96px";
      t.scrollIntoView({ block: phone || r.height > innerHeight * 0.5 ? "start" : "center", inline: "nearest", behavior: reduced() ? "auto" : "smooth" });
      t.style.scrollMarginTop = keep;
    }
    function head(title, body) {
      const { card } = run; card.replaceChildren(); card.classList.remove("wt-in"); void card.offsetWidth; card.classList.add("wt-in");
      const x = button("", "wt-x", () => end("skipped")); x.setAttribute("aria-label", "Close the walkthrough");
      const h = el("h2", "wt-title", title); h.id = "wt-title"; const p = el("p", "wt-body", body); p.id = "wt-body";
      card.append(x, h, p); return card;
    }
    const text = (v) => (typeof v === "function" ? v(ctx) : v);
    function showIntro(k) {
      run.root.classList.add("wt-intro");
      const card = head(text(k.title), text(k.body)), row = el("div", "wt-row");
      row.append(button(k.go || "Show me around", "wt-primary", () => { run.root.classList.remove("wt-intro"); go(0, 1); }), button(k.skip || "Skip", "", () => end("skipped")));
      card.append(row, button("Turn off walkthroughs", "wt-link", () => end("off")));
      card.focus({ preventScroll: true });
    }
    function draw(s) {
      const r = run, n = r.steps.length, card = head(text(s.title), text(s.body)), last = r.i === n - 1;
      const bar = el("div", "wt-bar"), fill = el("i"); fill.style.width = ((r.i + 1) / n) * 100 + "%"; bar.append(fill); bar.setAttribute("aria-hidden", "true");
      const row = el("div", "wt-row"), count = el("span", "wt-count", `${r.i + 1} of ${n}`);
      row.append(count);
      if (r.i > 0) row.append(button("Back", "", () => go(r.i - 1, -1)));
      row.append(button(last ? "Done" : "Next", "wt-primary", () => go(r.i + 1, 1)));
      card.append(bar, row); if (!last) card.append(button("Skip the rest", "wt-link", () => end("skipped")));
      card.focus({ preventScroll: true });
    }
    function onKey(e) {
      if (!run) return;
      const k = e.key;
      if (k === "Escape") { e.preventDefault(); e.stopPropagation(); return end("skipped"); }
      if (run.i >= 0 && (k === "ArrowRight" || k === "ArrowLeft")) { e.preventDefault(); e.stopPropagation(); return go(run.i + (k === "ArrowRight" ? 1 : -1), k === "ArrowRight" ? 1 : -1); }
      if (k === "Tab") { // keep focus on the card
        const f = [...run.card.querySelectorAll("button")], a = document.activeElement, i = f.indexOf(a);
        e.preventDefault(); e.stopPropagation(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    }
    // Follows the target every frame, so scrolling, resizing and live redraws never leave it behind
    function loop() {
      const r = run; if (!r) return; r.raf = requestAnimationFrame(loop);
      if (r.i >= 0 && !shown(r.target)) { const again = find(r.sel); if (again) { r.target = again; r.lost = 0; } else r.lost++; }
      const W = document.documentElement.clientWidth, H = innerHeight, c = r.card, cw = c.offsetWidth, ch = c.offsetHeight, pad = 8, gap = 14, m = 12;
      const phone = W < 640, t = r.i >= 0 && r.lost < 60 && shown(r.target) ? r.target.getBoundingClientRect() : null;
      const key = t ? [t.left, t.top, t.width, t.height, W, H, cw, ch].map(Math.round).join() : `none,${W},${H},${cw},${ch}`;
      if (key === r.last) return; r.last = key;
      r.root.classList.toggle("wt-notarget", !t);
      if (!t) { c.style.transform = `translate(${Math.round((W - cw) / 2)}px,${Math.round(phone ? H - ch - m : (H - ch) / 2)}px)`; return; }
      const L = Math.max(4, t.left - pad), T = Math.max(4, t.top - pad), R = Math.min(W - 4, t.right + pad), B = Math.min(H - 4, t.bottom + pad);
      const clampX = (x) => Math.min(Math.max(m, x), W - cw - m), clampY = (y) => Math.min(Math.max(m, y), H - ch - m), mid = (L + R) / 2 - cw / 2;
      let x, y;
      if (phone) { x = (W - cw) / 2; y = B + gap + ch > H - m && T - gap - ch > m && T > H / 2 ? m : H - ch - m; }
      else if (H - B > ch + gap + m) { x = clampX(mid); y = B + gap; }
      else if (T > ch + gap + m) { x = clampX(mid); y = T - gap - ch; }
      else if (W - R > cw + gap + m) { x = R + gap; y = clampY(T); }
      else if (L > cw + gap + m) { x = L - gap - cw; y = clampY(T); }
      else { x = clampX(R - cw - gap); y = H - ch - m; }
      const over = x < R && x + cw > L && y < B && y >= T ? B - y + gap : 0; // taller than the room left: light up the part above the card
      const h = over && B - T - over > 60 ? B - T - over : B - T;
      Object.assign(r.spot.style, { left: L + "px", top: T + "px", width: Math.max(0, R - L) + "px", height: Math.max(0, h) + "px" });
      c.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    }

    /* ---------- the button people use to run it again or turn it off ---------- */
    function buildLaunch() {
      const host = find(mount) || document.body;
      launch = el("button", "wt-launch", tour.label || "Walkthrough"); launch.type = "button"; launch.dataset.tour = "walkthrough"; launch.setAttribute("aria-expanded", "false"); launch.setAttribute("aria-haspopup", "true");
      if (host === document.body) launch.classList.add("wt-float");
      launch.onclick = () => (menu ? closeMenu() : openMenu());
      host.prepend(launch); syncMenu();
    }
    function syncMenu() { if (launch) launch.classList.toggle("wt-new", !!news().length && !state.off); }
    function openMenu() {
      menu = el("div", "wt-menu"); menu.setAttribute("role", "group"); menu.setAttribute("aria-label", "Walkthrough options");
      const n = news(); if (n.length) menu.append(button(`See what's new (${n.length})`, "wt-item", () => begin(news())));
      menu.append(button("Take the walkthrough", "wt-item", () => begin(stepsFor())));
      const lab = el("label", "wt-item"), box = el("input"); box.type = "checkbox"; box.checked = !state.off; box.onchange = () => { save({ off: !box.checked }); syncMenu(); };
      lab.append(box, document.createTextNode("Offer walkthroughs automatically")); menu.append(lab);
      document.body.append(menu); const b = launch.getBoundingClientRect(), w = menu.offsetWidth, up = b.bottom + menu.offsetHeight + 12 > innerHeight;
      Object.assign(menu.style, { left: Math.max(12, Math.min(b.left, document.documentElement.clientWidth - w - 12)) + "px", top: (up ? b.top - menu.offsetHeight - 6 : b.bottom + 6) + "px" });
      launch.setAttribute("aria-expanded", "true"); menu.querySelector("button").focus({ preventScroll: true });
      setTimeout(() => { document.addEventListener("click", away); document.addEventListener("keydown", esc, true); window.addEventListener("scroll", closeMenu, { once: true, passive: true }); });
    }
    const away = (e) => { if (menu && !menu.contains(e.target)) closeMenu(); };
    const esc = (e) => { if (menu && e.key === "Escape") { e.stopPropagation(); closeMenu(); launch.focus(); } };
    function closeMenu() { if (!menu) return; menu.remove(); menu = null; launch.setAttribute("aria-expanded", "false"); document.removeEventListener("click", away); document.removeEventListener("keydown", esc, true); }

    /* ---------- first visit ---------- */
    (async () => {
      let ok = true;
      try { state = (await store.load()) || {}; } catch (e) { ok = false; } // can't tell if they've seen it: stay quiet
      buildLaunch();
      if (!ok || state.off || (tour.auto && !tour.auto(ctx))) return;
      const first = !state.version, fresh = news(); if (!first && !fresh.length) return;
      if (tour.ready && !(await until(tour.ready, 10000))) return;
      await settled(500, 5000);
      if (run || menu || (tour.busy && tour.busy())) return;
      if (first) begin(stepsFor(), tour.intro);
      else begin(fresh, { title: "Something new here", body: fresh.length === 1 ? "One thing has changed since you last looked. It takes a few seconds." : `${fresh.length} things have changed since you last looked. It's a quick look.`, go: "Show me", ...(tour.news || {}) });
    })();
    return { run: () => begin(stepsFor()), whatsNew: () => begin(news()), stop: () => end("skipped"), get state() { return { ...state }; }, get active() { return run && { i: run.i, id: run.steps[run.i]?.id, n: run.steps.length, busy: run.busy, skipped: run.skipped }; } };
  }
  window.Walkthrough = { start, browserStore, version: ENGINE };
})();
