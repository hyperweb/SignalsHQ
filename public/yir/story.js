/* Signals HQ Year in Review: renders window.YIR.slides, plays the sound mark, tracks how far people get. */
(function () {
  const Y = window.YIR, track = document.getElementById('track'), bars = document.getElementById('bars');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const bold = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const head = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<span class="g">$1</span>');
  const num = v => Number(v || 0).toLocaleString('en-CA');
  const M = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
  const sub = s => s.sub ? `<p class="sub">${bold(s.sub)}</p>` : '';
  const rows = (list, cls) => { const max = Math.max(1, ...list.map(r => r[1]));
    return `<div class="rows">${list.map(r => `<div class="row ${cls ? cls(r) : ''}"><span>${esc(r[0])}</span><div class="bar"><b data-w="${Math.max(3, Math.round(r[1] / max * 100))}"></b></div><em>${num(r[1])}</em></div>`).join('')}</div>`; };

  // contacts on the scope: spread by golden angle, each appears as the sweep passes it
  function radar(list) {
    const pts = list.map((v, i) => {
      const a = (i * 137.508) % 360, r = 18 + 72 * Math.sqrt((i + .5) / Math.max(list.length, 1)) * (.82 + ((i * 7919) % 17) / 90);
      const rad = (a - 90) * Math.PI / 180, x = 100 + Math.min(r, 90) * Math.cos(rad), y = 100 + Math.min(r, 90) * Math.sin(rad);
      const style = v === 2 ? 'r="4.6" fill="#3BFF8C" style="--o:1;filter:drop-shadow(0 0 4px #3BFF8C)' : v === 1 ? 'r="3.2" fill="#EEF5F9" style="--o:.85' : 'r="2.6" fill="#9DB1C3" style="--o:.35';
      return `<circle class="c" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" ${style};animation-delay:${(a / 360 * 4).toFixed(2)}s"/>`;
    }).join('');
    return `<div class="radar"><svg viewBox="0 0 200 200" aria-hidden="true">
      <defs><radialGradient id="rg" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#0A1A2E"/><stop offset="1" stop-color="#030A14"/></radialGradient>
      <linearGradient id="sg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3BFF8C" stop-opacity="0"/><stop offset="1" stop-color="#3BFF8C" stop-opacity=".45"/></linearGradient></defs>
      <circle cx="100" cy="100" r="96" fill="url(#rg)" stroke="#3BFF8C" stroke-width="3"/>
      <g fill="none" stroke="#3BFF8C" stroke-opacity=".22" stroke-width=".8"><circle cx="100" cy="100" r="66"/><circle cx="100" cy="100" r="36"/><path d="M100 4v192M4 100h192"/></g>
      <g class="sw"><path d="M100 100 L100 4 A96 96 0 0 1 148 16.9 Z" fill="url(#sg)" transform="rotate(-30 100 100)"/><path d="M100 100V4" stroke="#3BFF8C" stroke-width="1.4"/></g>
      ${pts}</svg></div>
      <div class="legend"><span><i style="background:#3BFF8C"></i>Became a lead</span><span><i style="background:#EEF5F9"></i>Worth a look</span><span><i style="background:#9DB1C3;opacity:.5"></i>Passed on</span></div>`;
  }

  const H = {
    intro: s => `<div class="scene"><img src="/yir/scope.webp" alt="A chameleon resting on a glowing radar scope"><div class="sweep"><i></i></div><span class="ping"></span></div>
      <div class="it"><p class="k">${esc(s.kicker)}</p><h2>${head(s.title)}</h2></div>
      <div class="ib">${sub(s)}<span class="go">Start the sweep <span aria-hidden="true">&#8250;</span></span><p class="hint">Sound on. Tap the speaker to mute.</p></div>`,
    stat: s => `<p class="k">${esc(s.kicker)}</p><div class="big" data-n="${Number(s.big) || 0}">0${s.suffix ? `<small>${esc(s.suffix)}</small>` : ''}</div><h2>${head(s.title)}</h2>${sub(s)}`,
    scope: s => `<p class="k">${esc(s.kicker)}</p><h2>${head(s.title)}</h2>${radar(s.contacts || [])}${sub(s)}`,
    vs: s => `<p class="k">${esc(s.kicker)}</p><h2>${head(s.title)}</h2><div class="vs">${s.cells.map(c => `<div class="${c[2] ? 'now' : ''}"><span>${esc(c[0])}</span><strong>${esc(c[1])}</strong></div>`).join('')}</div>${sub(s)}`,
    bars: s => `<p class="k">${esc(s.kicker)}</p><h2>${head(s.title)}</h2>${rows(s.rows)}${sub(s)}`,
    stages: s => `<p class="k">${esc(s.kicker)}</p><h2>${head(s.title)}</h2>${rows(s.rows, r => r[0] === 'Won' ? 'won' : '')}${sub(s)}`,
    months: s => { const max = Math.max(1, ...s.series);
      return `<p class="k">${esc(s.kicker)}</p><h2>${head(s.title)}</h2><div class="months">${s.series.map((v, i) => `<div><b class="${(s.hi || []).includes(i) ? 'hi' : ''}" data-h="${v ? Math.max(3, Math.round(v / max * 100)) : 1}"></b><span>${esc((s.labels || M)[i])}</span></div>`).join('')}</div>${sub(s)}`; },
    recs: s => `<p class="k">${esc(s.kicker)}</p><h2>${head(s.title)}</h2><div class="recs">${s.recs.map((r, i) => `<div class="rec"><h3><small>0${i + 1}</small>${esc(r.t)}</h3><p>${esc(r.d)}</p>${r.why ? `<span class="why">${esc(r.why)}</span>` : ''}</div>`).join('')}</div>`,
    card: s => `<p class="k">${esc(s.kicker)}</p><div class="card"><h3>${head(s.title)}</h3><div class="grid4">${s.stats.map(x => `<div><strong>${esc(x[0])}</strong><span>${esc(x[1])}</span></div>`).join('')}</div>
      ${s.cta ? `<a class="btn" href="${esc(s.cta.href)}">${esc(s.cta.label)}</a>` : ''}</div><p class="sign">${esc(s.sign || '')}</p><p class="endorse">Signals HQ · signalshq.ca · A Hyperweb product</p>`,
  };
  track.innerHTML = Y.slides.map(s => `<section class="slide k-${s.kind}">${(H[s.kind] || (() => ''))(s)}</section>`).join('');
  bars.innerHTML = Y.slides.map(() => '<i><b></b></i>').join('');

  /* ---------- sound mark: a barely-there hush and one soft ping per slide (never a string) ---------- */
  const TONES = [784, 659.3, 587.3, 523.3];
  let ac = null, out = null, noise = null, soundOn = true, ready = false, introTimer = null, introPings = 0;
  function initAudio() {
    try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    out = ac.createGain(); out.gain.value = 0;
    const dl = ac.createDelay(); dl.delayTime.value = .17; const fb = ac.createGain(); fb.gain.value = .22; const wet = ac.createGain(); wet.gain.value = .35;
    out.connect(ac.destination); out.connect(dl); dl.connect(fb); fb.connect(dl); dl.connect(wet); wet.connect(ac.destination);
    noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate); const d = noise.getChannelData(0); let b = 0;
    for (let j = 0; j < d.length; j++) { b = .97 * b + .03 * (Math.random() * 2 - 1); d[j] = b * 3; }
  }
  function ping(f, vol) {
    if (!ready || !soundOn) return;
    const t = ac.currentTime + .02, o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(), g2 = ac.createGain();
    o.type = 'sine'; o.frequency.value = f; o2.type = 'sine'; o2.frequency.value = f * 2;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol || .16, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + 1.3);
    g2.gain.setValueAtTime(0, t); g2.gain.linearRampToValueAtTime((vol || .16) * .12, t + .01); g2.gain.exponentialRampToValueAtTime(.0001, t + .5);
    o.connect(g); g.connect(out); o2.connect(g2); g2.connect(out); o.start(t); o2.start(t); o.stop(t + 1.4); o2.stop(t + .6);
  }
  function hush(sec) {
    if (!ready || !soundOn) return;
    const t = ac.currentTime + .02, s = ac.createBufferSource(), lp = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noise; s.loop = true; lp.type = 'lowpass'; lp.frequency.value = 700;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.035, t + .8); g.gain.setValueAtTime(.035, t + sec - .9); g.gain.linearRampToValueAtTime(0, t + sec);
    s.connect(lp); lp.connect(g); g.connect(out); s.start(t); s.stop(t + sec + .05);
  }
  async function start() {
    if (!ac) initAudio(); if (!ac) return;
    try { await ac.resume(); } catch (e) { }
    if (ac.state !== 'running' || ready) return;
    ready = true; out.gain.setValueAtTime(0, ac.currentTime); out.gain.linearRampToValueAtTime(1, ac.currentTime + .3);
    if (cur === introAt) introSweep();
  }
  // on the intro, the sweep crosses the contact .67 s into each 4 s turn: ping in step with it, three turns at most
  function introSweep() {
    clearTimeout(introTimer); if (!ready || !soundOn || cur !== introAt || introPings >= 3) return;
    const el = document.querySelector('.k-intro .sweep i'); const st = el && el.getAnimations ? el.getAnimations()[0] : null;
    const ms = st && st.currentTime != null ? st.currentTime % 4000 : 0, wait = (670 - ms + 4000) % 4000;
    if (!introPings) hush(4);
    introTimer = setTimeout(() => { if (cur !== introAt) return; introPings++; ping(TONES[3], .13); introTimer = setTimeout(introSweep, 400); }, wait);
  }
  const snd = document.getElementById('snd'), w1 = document.getElementById('w1'), x1 = document.getElementById('x1');
  function icon() { snd.classList.toggle('on', soundOn); snd.setAttribute('aria-pressed', soundOn); snd.setAttribute('aria-label', soundOn ? 'Mute sound' : 'Turn sound on'); w1.style.display = soundOn ? '' : 'none'; x1.style.display = soundOn ? 'none' : ''; }
  try { if (localStorage.getItem('shq-yir-sound') === 'off') soundOn = false; } catch (e) { }
  icon();
  snd.onclick = e => { e.stopPropagation(); soundOn = !soundOn; try { localStorage.setItem('shq-yir-sound', soundOn ? 'on' : 'off'); } catch (err) { } icon();
    if (out && ac) { out.gain.cancelScheduledValues(ac.currentTime); out.gain.setValueAtTime(out.gain.value, ac.currentTime); out.gain.linearRampToValueAtTime(soundOn ? 1 : 0, ac.currentTime + .25); }
    if (soundOn) start(); };
  const kick = () => { if (soundOn) start(); };
  ['pointerdown', 'touchstart', 'keydown'].forEach(ev => addEventListener(ev, kick, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { if (!ac) return; if (document.hidden) ac.suspend(); else if (ready) ac.resume(); });

  /* ---------- slides ---------- */
  const slides = [...track.children], B = [...bars.children], count = document.getElementById('count');
  const introAt = Y.slides.findIndex(s => s.kind === 'intro');
  let cur = -1, best = 0;
  const still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  function animate(el) {
    el.classList.add('on');
    el.querySelectorAll('[data-n]').forEach(n => {
      if (n.dataset.done) return; n.dataset.done = 1;
      const t = +n.dataset.n, st = performance.now();
      if (still) { n.firstChild.nodeValue = num(t); return; }
      const tick = now => { const p = Math.min(1, (now - st) / 900), e = 1 - Math.pow(1 - p, 3); n.firstChild.nodeValue = num(Math.round(t * e)); if (p < 1) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    el.querySelectorAll('[data-w]').forEach(b => { b.style.width = b.dataset.w + '%'; });
    el.querySelectorAll('[data-h]').forEach(b => { b.style.height = b.dataset.h + '%'; });
  }
  function seen(i) {
    if (Y.preview || i + 1 <= best) return; best = i + 1;
    try { navigator.sendBeacon(`/y/${Y.id}/seen`, new URLSearchParams({ i: String(best), of: String(slides.length) })); } catch (e) { }
  }
  function set(i) {
    if (i === cur) return; cur = i; count.textContent = `${i + 1} of ${slides.length}`; B.forEach((b, j) => b.classList.toggle('done', j <= i));
    animate(slides[i]); seen(i);
    if (i === introAt) { introPings = 0; introSweep(); } else { clearTimeout(introTimer); ping(TONES[i % TONES.length], .14); }
  }
  function go(i) { i = Math.max(0, Math.min(slides.length - 1, i)); track.scrollTo({ left: i * track.clientWidth }); }
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && e.intersectionRatio > .6) set(slides.indexOf(e.target)); }), { root: track, threshold: [.6] });
  slides.forEach(s => io.observe(s));
  const tapR = document.getElementById('tapR'), tapL = document.getElementById('tapL');
  document.getElementById('next').onclick = () => go(cur + 1);
  document.getElementById('prev').onclick = () => go(cur - 1);
  tapR.onclick = () => go(cur + 1); tapL.onclick = () => go(cur - 1);
  addEventListener('keydown', e => { if (e.key === 'ArrowRight') { e.preventDefault(); go(cur + 1); } if (e.key === 'ArrowLeft') go(cur - 1); });
  // the last slide has a real button: let taps reach it
  const last = slides[slides.length - 1];
  new IntersectionObserver(es => es.forEach(e => { tapR.style.display = tapL.style.display = e.isIntersecting && e.intersectionRatio > .6 ? 'none' : ''; }), { root: track, threshold: [.6] }).observe(last);
  set(0);
  window.__yir = () => [ac && ac.state, ready, soundOn, cur];
})();
