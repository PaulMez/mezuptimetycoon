'use strict';

/* ============================================================
   FEEL — sound and haptics (designdoc: "haptic tap feedback,
   satisfying sounds for purchases, and a clear alarm for crashes").
   Sounds are synthesised with Web Audio, so there are no files to ship.
   Haptics use navigator.vibrate where the browser has it (Android);
   elsewhere they are silently skipped. UI-side only: the sim never calls this.
   ============================================================ */
const PREFS_KEY = 'uptimeTycoon.prefs';

const Feel = {
  prefs: { sound: true, haptics: true },
  ctx: null,
  master: null,
  wasDown: false,
  warned: [],    // event ids already pinged while in their warning phase
  alarmAt: 0,    // performance.now() of the last alarm burst while the site is down
  lastPlay: {},  // per-sound throttle, so automated taps and fast buying don't machine-gun
  // Bottleneck tracking for the 'fixed!' celebration (improvements.md 3.1)
  bn: null,      // resource that is the bottleneck now
  bnPeak: 0,     // its highest load while it has been the bottleneck
  bnEra: 0,
  cand: null,    // a different resource that has just become the busiest
  candAt: 0,
  actAt: -Infinity,   // performance.now() of the player's last buy or server order
  celebAt: -Infinity,

  init() {
    try { Object.assign(this.prefs, JSON.parse(localStorage.getItem(PREFS_KEY)) || {}); } catch { /* storage blocked: defaults */ }
    this.warned = state.events.filter(e => e.phase === 'warning').map(e => e.id);
    this.wasDown = !!state.outage; // a crash that happened while away is shown by the summary, not an alarm at load
    // Browsers only let audio start from a gesture: unlock on the first touch or click anywhere
    const unlock = () => this.audio();
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true });
    this.btn = $('sound-btn');
    this.btn.addEventListener('click', () => this.cycle());
    this.renderBtn();
  },

  /** Footer toggle: sound + haptics → haptics only → off → back. */
  cycle() {
    const p = this.prefs;
    if (p.sound) { p.sound = false; p.haptics = true; }
    else if (p.haptics) p.haptics = false;
    else { p.sound = true; p.haptics = true; }
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* not saved: fine for this session */ }
    this.renderBtn();
    this.play('buy');
    this.buzz(20);
  },
  renderBtn() {
    const p = this.prefs;
    this.btn.textContent = p.sound ? '🔊 Sound' : p.haptics ? '📳 Vibrate only' : '🔇 Muted';
    this.btn.setAttribute('aria-label', `Sound and vibration: ${this.btn.textContent.slice(2).trim()}. Tap to change.`);
  },

  audio() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this.ctx = new AC(); } catch { return null; }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.25;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  },

  buzz(pattern) {
    if (!this.prefs.haptics || !navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch { /* blocked in iframes on some hosts */ }
  },

  /** One synth note: type, frequency (Hz, optionally sliding to `to`), start offset and length (s), volume. */
  tone(ctx, { type = 'sine', f, to, at = 0, len = 0.12, vol = 1 }) {
    const t0 = ctx.currentTime + at;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + len);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + len + 0.02);
  },

  SOUNDS: {
    tap:     [{ type: 'triangle', f: 660, to: 880, len: 0.06, vol: 0.5 }],
    buy:     [{ type: 'triangle', f: 880, len: 0.08, vol: 0.6 }, { type: 'triangle', f: 1320, at: 0.07, len: 0.14, vol: 0.6 }],
    server:  [{ type: 'square', f: 220, len: 0.06, vol: 0.25 }, { type: 'triangle', f: 660, at: 0.06, len: 0.08, vol: 0.5 },
              { type: 'triangle', f: 990, at: 0.13, len: 0.16, vol: 0.5 }],
    respond: [{ type: 'square', f: 440, len: 0.07, vol: 0.25 }, { type: 'square', f: 587, at: 0.07, len: 0.12, vol: 0.25 }],
    era:     [523, 659, 784, 1047].map((f, i) => ({ type: 'triangle', f, at: i * 0.11, len: i === 3 ? 0.5 : 0.14, vol: 0.6 })),
    alarm:   [0, 0.32, 0.64].flatMap(at => [{ type: 'sawtooth', f: 880, to: 440, at, len: 0.28, vol: 0.45 }]),
    warn:    [{ type: 'sine', f: 988, len: 0.12, vol: 0.5 }, { type: 'sine', f: 988, at: 0.18, len: 0.12, vol: 0.5 }],
    up:      [{ type: 'sine', f: 523, len: 0.1, vol: 0.5 }, { type: 'sine', f: 784, at: 0.1, len: 0.25, vol: 0.5 }],
    // bottleneck fixed: a quick rising run, a held chord, then a sparkle on top
    fixed:   [587, 740, 880, 1175].map((f, i) => ({ type: 'triangle', f, at: i * 0.07, len: 0.12, vol: 0.55 }))
               .concat([880, 1175, 1480].map(f => ({ type: 'sine', f, at: 0.3, len: 0.55, vol: 0.3 })),
                       [{ type: 'sine', f: 2350, to: 3520, at: 0.34, len: 0.18, vol: 0.18 }]),
  },

  play(name, minGapMs = 60) {
    if (!this.prefs.sound) return;
    const now = performance.now();
    if (now - (this.lastPlay[name] || 0) < minGapMs) return;
    this.lastPlay[name] = now;
    const ctx = this.audio();
    if (!ctx || ctx.state !== 'running') return;
    for (const n of this.SOUNDS[name]) this.tone(ctx, n);
  },

  /* --- what the UI calls: pass the sim's return value so only things that happened make noise --- */
  /* `el`, if given, gets a short glow so the eye sees what just happened */
  tapped(ok, el) { if (ok) { this.play('tap'); this.buzz(12); this.pop(el); } return ok; },
  bought(ok, el) { if (ok) { this.play('buy'); this.buzz(25); this.pop(el); this.actAt = performance.now(); } return ok; },
  ordered(ok, el) { if (ok) { this.play('server'); this.buzz([20, 40, 20]); this.pop(el); this.actAt = performance.now(); } return ok; },
  responded(ok, el) { if (ok) { this.play('respond'); this.buzz(30); this.pop(el); } return ok; },
  launched(ok, el) { if (ok) { this.play('era'); this.buzz([30, 60, 30, 60, 80]); this.pop(el); } return ok; },
  pop(el) {
    if (!el) return;
    el.classList.remove('pop');
    void el.offsetWidth; // restart the animation on a quick second tap
    el.classList.add('pop');
  },

  /** Each frame: the crash alarm (repeats while customers are leaving), a warning ping for incoming events, a chime on recovery. */
  frame() {
    const o = state.outage, now = performance.now();
    if (o && !this.wasDown) { this.alarm(); this.alarmAt = now; }
    else if (o && now - this.alarmAt > 15000 && o.t >= Sim.stat('crash.grace')) { this.alarm(); this.alarmAt = now; }
    else if (!o && this.wasDown) { this.play('up'); this.buzz(40); }
    this.wasDown = !!o;

    const warning = state.events.filter(e => e.phase === 'warning').map(e => e.id);
    if (warning.some(id => !this.warned.includes(id))) { this.play('warn', 1000); this.buzz([15, 80, 15]); this.showResponses(); }
    this.warned = warning;
    this.watchBottleneck(now);
  },

  /**
   * Celebrate when a fix moves the bottleneck (improvements.md 3.1): the old one was slowing visitors,
   * its load has dropped, the player bought or ordered something in the last 20 s, and the new
   * bottleneck has held for a moment (so near-equal loads flickering don't fire it). An era change
   * or an outage just re-arms the tracking.
   */
  watchBottleneck(now) {
    const L = Sim.last;
    if (!L.loads || !L.bottleneck) return;
    if (L.down || state.era !== this.bnEra || !this.bn) {
      this.bnEra = state.era; this.bn = L.bottleneck; this.bnPeak = L.topLoad || 0; this.cand = null;
      return;
    }
    if (L.bottleneck === this.bn) { this.bnPeak = Math.max(this.bnPeak, L.topLoad || 0); this.cand = null; return; }
    if (this.cand !== L.bottleneck) { this.cand = L.bottleneck; this.candAt = now; return; }
    if (now - this.candAt < 1200) return;
    const old = this.bn, oldLoad = L.loads[old] || 0;
    const fixed = this.bnPeak > Sim.stat('latency.slowAt') && oldLoad < this.bnPeak * 0.9 && now - this.actAt < 20000;
    this.bn = L.bottleneck; this.bnPeak = L.topLoad || 0; this.cand = null;
    if (fixed && now - this.celebAt > 8000) { this.celebAt = now; this.celebrate(old, this.bn); }
  },

  /** 'Bandwidth fixed! New bottleneck: Compute': banner over the map, sparks on the fixed part, a chime. */
  celebrate(from, to) {
    if (typeof FixUI !== 'undefined' && FixUI.open) FixUI.dlg.close(); // let the player see the map
    const head = `${RESOURCE_NAMES[from]} fixed!`, sub = `New bottleneck: ${RESOURCE_NAMES[to]}`;
    $('celebrate-head').textContent = head;
    $('celebrate-sub').textContent = sub;
    const el = $('celebrate');
    el.hidden = true;
    void el.offsetWidth; // restart the animation if it is still showing
    el.hidden = false;
    clearTimeout(this.celebTimer);
    this.celebTimer = setTimeout(() => { el.hidden = true; }, 2900);
    Sim.say(`${head} ${sub}.`);
    TrafficMap.burst(from);
    this.play('fixed', 1000);
    this.buzz([25, 50, 25, 50, 60]);
  },
  alarm() { this.play('alarm', 1000); this.buzz([200, 100, 200, 100, 400]); this.showResponses(); },
  /** The action bar scrolls in late eras; event responses sit at its top, so bring them into view. */
  showResponses() { const bar = $('actions'); if (bar.scrollTop) bar.scrollTo({ top: 0, behavior: 'smooth' }); },
};
