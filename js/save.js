'use strict';

/* ============================================================
   SAVE SYSTEM — localStorage, versioned, export/import, offline catch-up
   ============================================================ */
const Save = {
  /** Wrap state for storage. */
  pack() {
    return JSON.stringify({ saveVersion: SAVE_VERSION, gameVersion: VERSION, savedAt: Date.now(), state });
  },

  /** Upgrade an older save object in place to SAVE_VERSION. */
  migrate(data) {
    // if (data.saveVersion < 2) { ...convert...; data.saveVersion = 2; }
    if (data.saveVersion > SAVE_VERSION) throw new Error('Save is from a newer version of the game');
    return data;
  },

  /** Merge saved state onto a fresh state so newly added fields/upgrades get defaults. */
  hydrate(saved) {
    const fresh = newState();
    const s = Object.assign(fresh, saved);
    s.upgrades = Object.assign(newState().upgrades, saved.upgrades);
    s.cooldowns = Object.assign(newState().cooldowns, saved.cooldowns);
    s.autoTimers = Object.assign(newState().autoTimers, saved.autoTimers);
    s.sliders = Object.assign(newState().sliders, saved.sliders);
    s.staff = newState().staff;
    for (const c in s.staff) { const v = saved.staff?.[c]; if (typeof v === 'number' && v >= 0 && v <= 1) s.staff[c] = v; }
    // Saves from before the content schema (v0.4): ads toggle and writer timer had their own fields
    if ('adsOn' in saved) { if (saved.adsOn && 'ads' in s.sliders) s.sliders.ads = 1; delete s.adsOn; }
    if ('writerTimer' in saved) { s.autoTimers.write = saved.writerTimer || 0; delete s.writerTimer; }
    s.fleet = this.hydrateFleet(saved.fleet);
    // Saves from before task-14: hosting plan tiers 3-5 (VPS, dedicated, bare metal) became hosting models.
    // Keep the capacity: the shared plan stays at its top tier and the old tier turns into servers.
    if (!saved.fleet && s.upgrades.hosting > 2) {
      const old = { 3: ['vps', 400], 4: ['dedicated', 4000], 5: ['dedicated', 40000] }[Math.min(s.upgrades.hosting, 5)];
      const m = Sim.hosting(old[0]);
      if (m) s.fleet.units[m.id] = Math.ceil(old[1] / m.capacity.compute);
      s.upgrades.hosting = 2;
    }
    // Drop removed content
    for (const id in s.upgrades) {
      const d = Sim.def(id);
      if (!d || !OWNABLE.includes(d)) delete s.upgrades[id];
      else s.upgrades[id] = Math.min(s.upgrades[id], Sim.maxLevel(d));
    }
    for (const id in s.sliders) if (!ROW[id] || ROW[id].kind !== 'slider') delete s.sliders[id];
    for (const id in s.cooldowns) if (!ROW[id] || ROW[id].kind !== 'tap') delete s.cooldowns[id];
    for (const id in s.autoTimers) if (!ROW[id] || ROW[id].kind !== 'tap') delete s.autoTimers[id];
    if (!Sim.era(s.era)) s.era = 1;
    // Era progression (task-11): gate tallies, the rolling game day, 'for' timers
    const tally = newState().tally;
    for (const k in tally) { const v = saved.tally?.[k]; if (typeof v === 'number' && v >= 0) tally[k] = v; }
    s.tally = tally;
    // Eras 5-9 (task-19): sellers, customers, merchants
    const stocks = newState().stocks;
    for (const k in stocks) { const v = saved.stocks?.[k]; if (typeof v === 'number' && v >= 0 && isFinite(v)) stocks[k] = v; }
    s.stocks = stocks;
    const w = saved.window, n = CONTENT.progression.windowBuckets;
    const okList = a => Array.isArray(a) && a.length === n && a.every(v => typeof v === 'number' && v >= 0);
    s.window = w && okList(w.served) && okList(w.revenue) && Number.isInteger(w.i) && w.i >= 0 && w.i < n && w.t >= 0
      ? w : newWindow();
    if (!s.holds || typeof s.holds !== 'object' || Array.isArray(s.holds)) s.holds = {};
    if (!Array.isArray(s.boosts)) s.boosts = [];
    // Saves from before task-06: boosts had no channel; take it from the tap that made them
    for (const b of s.boosts) if (!CHANNELS.includes(b.channel)) {
      const burst = ROW[b.source]?.onTap?.find(op => op.op === 'burst');
      b.channel = burst?.channel || 'direct';
    }
    if (!(typeof s.reputation === 'number' && s.reputation >= 0 && s.reputation <= 1)) s.reputation = fresh.reputation;
    if (!(typeof s.logsGB === 'number' && s.logsGB >= 0)) s.logsGB = 0;
    if (!(typeof s.uptime === 'number' && s.uptime >= 0 && s.uptime <= 1)) s.uptime = 1;
    // Decay and crashes (task-10)
    if (!(typeof s.audience === 'number' && s.audience > 0 && isFinite(s.audience))) s.audience = 1;
    if (!(typeof s.techDebt === 'number' && s.techDebt >= 0 && isFinite(s.techDebt))) s.techDebt = 0;
    const o = s.outage, okNum = v => typeof v === 'number' && v >= 0 && isFinite(v);
    s.outage = o && typeof o === 'object' && okNum(o.t) && okNum(o.kept) && o.kept <= 1 && okNum(o.lostSubs) && okNum(o.lostAudience)
      ? { t: o.t, cause: String(o.cause || 'The site went down'), kept: o.kept, lostSubs: o.lostSubs, lostAudience: o.lostAudience,
          lostStocks: Object.fromEntries(STOCKS.filter(k => okNum(o.lostStocks?.[k])).map(k => [k, o.lostStocks[k]])) } : null;
    // Events: drop ones removed from the content; saves from before task-09 have no event fields
    const statsOk = list => Array.isArray(list) && list.every(m => CONTENT.stats[m.stat]);
    if (!Array.isArray(s.events)) s.events = [];
    const seenEv = new Set();
    s.events = s.events.filter(x => Sim.event(x?.id) && !seenEv.has(x.id) && seenEv.add(x.id) && ['warning', 'active'].includes(x.phase)
      && (x.left == null || typeof x.left === 'number') && statsOk(x.effects));
    s.eventTimers = Object.fromEntries(Object.entries(s.eventTimers || {}).filter(([id, t]) => Sim.event(id) && typeof t === 'number'));
    const responseIds = new Set(CONTENT.events.flatMap(e => (e.responses || []).map(r => r.id)));
    s.eventCooldowns = Object.fromEntries(Object.entries(s.eventCooldowns || {}).filter(([id, t]) => responseIds.has(id) && t > 0));
    if (!Array.isArray(s.mods)) s.mods = [];
    // Before task-09, debug-fired events were timed mods ('event:<id>'): the engine runs events now
    s.mods = s.mods.filter(m => statsOk(m.effects) && !String(m.source).startsWith('event:')
      && (m.remaining == null ? s.events.some(x => x.id === m.event) : typeof m.remaining === 'number'));
    s.startup = Startup.clean(s.startup);
    // Saves from before task-20 have no runStarted: a run already set up has had its start
    s.runStarted = typeof saved.runStarted === 'boolean' ? saved.runStarted : !!s.startup;
    s.founder = this.hydrateFounder(saved.founder);
    Sim.dirty();
    return s;
  },

  /** Founder Experience (task-20), checked field by field: what survives selling the company. */
  hydrateFounder(saved) {
    const f = newFounder();
    if (!saved || typeof saved !== 'object') return f;
    const whole = v => Number.isInteger(v) && v >= 0;
    const secs = v => typeof v === 'number' && isFinite(v) && v >= 0;
    if (whole(saved.fx)) f.fx = saved.fx;
    if (whole(saved.earned)) f.earned = Math.max(saved.earned, f.fx);
    if (whole(saved.runs)) f.runs = saved.runs;
    for (const p of FOUNDER_PERKS) { const n = saved.perks?.[p.id]; if (whole(n) && n > 0) f.perks[p.id] = Math.min(n, Sim.perkMax(p)); }
    const l = saved.last;
    if (l && typeof l === 'object' && ['ipo', 'acquisition'].includes(l.kind) && whole(l.fx) && Sim.era(l.era) && secs(l.time))
      f.last = { kind: l.kind, fx: l.fx, era: l.era, time: l.time, name: String(l.name || '').slice(0, CONTENT.setup.nameMax) };
    if (secs(saved.bestIpo)) f.bestIpo = saved.bestIpo;
    return f;
  },

  /** A saved fleet, checked field by field; anything missing or broken gets the fresh default. */
  hydrateFleet(saved) {
    const f = newFleet();
    if (!saved || typeof saved !== 'object') return f;
    const count = v => Number.isInteger(v) && v >= 0 ? v : 0;
    const secs = v => typeof v === 'number' && isFinite(v) && v >= 0;
    for (const id in f.units) f.units[id] = count(saved.units?.[id]);
    const ok = (list) => Array.isArray(list) ? list.filter(o => o && FLEET.some(m => m.id === o.model) && secs(o.remaining)) : [];
    f.orders = ok(saved.orders).map(o => ({ model: o.model, remaining: o.remaining, total: secs(o.total) && o.total >= o.remaining ? o.total : o.remaining }));
    // A repair needs a server to be in: no more repairs than servers of that model
    for (const r of ok(saved.repairs)) if (f.repairs.filter(x => x.model === r.model).length < f.units[r.model]) f.repairs.push({ model: r.model, remaining: r.remaining });
    f.odCap = count(saved.odCap);
    f.odActive = Math.min(count(saved.odActive), f.odCap);
    f.odBooting = Array.isArray(saved.odBooting) ? saved.odBooting.filter(secs).slice(0, Math.max(0, f.odCap - f.odActive)) : [];
    f.serverless = saved.serverless === true;
    f.billAvg = secs(saved.billAvg) ? saved.billAvg : 0;
    f.spiking = saved.spiking === true;
    return f;
  },

  /** Parse a packed save string; returns { state, savedAt } or throws. */
  unpack(json) {
    const data = this.migrate(JSON.parse(json));
    if (!data || typeof data.state !== 'object') throw new Error('Not a valid save');
    return { state: this.hydrate(data.state), savedAt: data.savedAt || Date.now() };
  },

  save() {
    try { localStorage.setItem(SAVE_KEY, this.pack()); } catch (e) { console.warn('Save failed', e); }
  },

  /** Load from localStorage and simulate the time away. */
  load() {
    let raw = null;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { /* storage blocked: fall back to host snapshot */ }
    // The Claude host hands back a snapshot across republish reloads; use it if it is newer
    const hot = this.hotSave;
    if (typeof hot === 'string') {
      const at = (j) => { try { return JSON.parse(j).savedAt || 0; } catch (e) { return -1; } };
      if (!raw || at(hot) > at(raw)) raw = hot;
    }
    if (!raw) return;
    try {
      const { state: loaded, savedAt } = this.unpack(raw);
      state = loaded;
      this.catchUp((Date.now() - savedAt) / 1000);
    } catch (e) {
      console.warn('Could not load save, starting fresh', e);
    }
  },

  /** Summary of the last catch-up for the 'while you were away' dialog (AwayUI shows it, then clears it). */
  report: null,

  /** Simulate `seconds` of real time away (designdoc Module 6 'Offline progress'): the full sim runs
      until the first crash point or the offline cap; after a crash the site stays down for the rest
      of the capped time (Sim.fastForwardOutage). Leaves the summary in Save.report. */
  catchUp(seconds) {
    if (!(seconds > 1) || !state.startup) return; // no run yet: nothing to simulate
    const cap = Sim.offlineCap(), capped = Math.min(seconds, cap);
    const start = { money: state.money, subscribers: state.subscribers, audience: state.audience, stocks: { ...state.stocks },
                    reputation: state.reputation, posts: state.posts, lostSubs: state.outage?.lostSubs || 0,
                    lostStocks: { ...(state.outage?.lostStocks || {}) } };
    const wasDown = !!state.outage;
    Events.fired = [];
    const ticks = Math.floor(capped * TICK_RATE);
    let i = 0;
    if (!wasDown) for (; i < ticks; i++) { Sim.tick(); if (state.outage) { i++; break; } }
    const crashAt = !wasDown && state.outage ? i / TICK_RATE : null;
    let adsPaused = false;
    if (state.outage) {
      // Nobody is there to keep paying for ads into a dead site
      for (const d of SLIDERS) if (state.sliders[d.id] > d.min) { state.sliders[d.id] = d.min; adsPaused = true; }
      Sim.dirty();
      Sim.fastForwardOutage((ticks - i) / TICK_RATE);
    }

    const counts = {};
    for (const n of Events.fired) counts[n] = (counts[n] || 0) + 1;
    const o = state.outage;
    const r = this.report = {
      away: seconds, capped, cap, wasCapped: seconds > capped,
      earned: state.money - start.money,
      posts: state.posts - start.posts,
      subscribers: state.subscribers - start.subscribers,
      stocks: Object.fromEntries(STOCKS.map(k => [k, state.stocks[k] - (start.stocks[k] || 0)])),
      repFrom: start.reputation, repTo: state.reputation,
      events: Object.entries(counts),
      ongoing: state.events.filter(x => x.phase === 'active').map(x => Sim.event(x.id).name),
      adsPaused,
      crash: o ? {
        at: crashAt, wasDown, cause: o.cause, fix: Sim.crashFix(), down: o.t,
        grace: Sim.stat('crash.grace'), maxLoss: Sim.stat('crash.maxLoss'),
        lostSubs: o.lostSubs - (wasDown ? start.lostSubs : 0),
        lostStocks: Object.fromEntries(STOCKS.map(k => [k, (o.lostStocks?.[k] || 0) - (wasDown ? start.lostStocks[k] || 0 : 0)])),
        lostAudience: start.audience > 0 ? 1 - state.audience / start.audience : 0,
        capped: o.kept <= 1 - Sim.stat('crash.maxLoss') + 1e-9,
      } : null,
    };
    Sim.messages = [];
    Sim.say(this.summaryLine(r));
  },

  /** One-line version of a catch-up report (the log line under the header). */
  summaryLine(r) {
    let msg = `While you were away (${fmtDuration(r.capped)}${r.wasCapped ? ', capped' : ''}): ${r.earned >= 0 ? '+' : ''}${fmtMoney(r.earned)}`;
    if (r.events.length) msg += '. Events: ' + r.events.map(([n, c]) => c > 1 ? `${n} x${c}` : n).join(', ');
    if (r.crash) {
      const c = r.crash;
      msg += c.wasDown ? `. Still down: ${c.cause}` : `. Crashed after ${fmtDuration(c.at)}: ${c.cause}`;
      const lost = Sim.lostText(c);
      if (lost) msg += `. ${lost} left`;
      msg += `. ${c.fix}!`;
    } else if (r.ongoing.length) msg += `. Still happening: ${r.ongoing.join(', ')}!`;
    return msg;
  },

  /** Base64 of the packed save, safe for any characters. */
  exportString() {
    return btoa(unescape(encodeURIComponent(this.pack())));
  },

  importString(str) {
    let json;
    try { json = decodeURIComponent(escape(atob(str.trim()))); JSON.parse(json); }
    catch (e) { throw new Error("that doesn't look like an Uptime Tycoon save"); }
    const { state: loaded } = this.unpack(json); // no offline catch-up for imports
    state = loaded;
    this.save();
  },

  /** Wipe the stored save and start a fresh game. */
  reset() {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
    state = newState();
    Sim.dirty();
    Sim.messages = [];
    this.save();
  },

  init() {
    this.load();
    // Skip while hidden: the sim is paused then, and a fresh savedAt would hide the time away from resume()
    setInterval(() => { if (document.visibilityState !== 'hidden') this.save(); }, SAVE_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.save();
      else this.resume();
    });
    window.addEventListener('pagehide', () => this.save());
    window.claude?.hot?.snapshot?.(() => ({ save: this.pack() }));
  },

  /** Tab came back to the foreground without a reload (phone woke up, app switch). */
  resume() {
    let raw;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { return; }
    if (!raw) return;
    try {
      const { savedAt } = JSON.parse(raw);
      const away = (Date.now() - savedAt) / 1000;
      if (away > 5) { this.catchUp(away); this.save(); Loop.last = performance.now(); Loop.acc = 0; AwayUI.check(); }
    } catch (e) { /* ignore */ }
  },
};
