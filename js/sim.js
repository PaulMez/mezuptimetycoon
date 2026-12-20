'use strict';

/* ============================================================
   SIM ENGINE — pure game logic, no DOM access
   ============================================================ */
const Sim = {
  speed: 1,
  last: {},       // snapshot of the most recent tick, for the UI
  messages: [],   // short event log lines for the UI
  _stats: null,   // cached stat values; cleared whenever something that feeds them changes

  def(id)    { return ROW[id]; },
  action(id) { return ROW[id]; },
  lvl(id)    { return state.upgrades[id] || 0; },

  /** The run's niche: an era 1 variant (the first one as a fallback before setup). */
  niche() { const vs = CONTENT.eras[0].variants; return vs.find(v => v.id === state.startup?.niche) || vs[0]; },

  /** A tap's on-screen name: the post-writing tap uses the niche's word ("Write a recipe"). */
  tapName(a) { return a.onTap?.some(op => op.op === 'gain' && op.target === 'posts') ? `Write a ${this.niche().post}` : a.name; },

  say(text) { this.messages.push(text); if (this.messages.length > 1) this.messages.shift(); },

  era(id) { return CONTENT.eras.find(e => e.id === id); },
  event(id) { return CONTENT.events.find(e => e.id === id); },

  /* --- stats: base + modifiers from upgrades, sliders and active events --- */
  dirty() { this._stats = null; this._upkeep = null; },

  buildStats() {
    const acc = {};
    const apply = (m, n, linear) => {
      const a = acc[m.stat] || (acc[m.stat] = { add: 0, pct: 0, mult: 1 });
      if (m.op === 'add') a.add += m.value * n;
      else if (m.op === 'pct') a.pct += m.value * n;
      else if (m.op === 'mult') a.mult *= linear ? 1 + (m.value - 1) * n : Math.pow(m.value, n);
    };
    for (const d of OWNABLE) {
      const n = state.upgrades[d.id];
      if (!n) continue;
      if (d.tiers) { const t = d.tiers[Math.min(n, d.tiers.length) - 1]; for (const m of t.effects) apply(m, 1); }
      else for (const m of d.effects) apply(m, d.kind === 'oneoff' ? 1 : n);
    }
    for (const d of SLIDERS) {
      const s = state.sliders[d.id];
      if (s) for (const m of d.effects) apply(m, s, true);
    }
    for (const mod of state.mods) for (const m of mod.effects) apply(m, 1);
    for (const ev of state.events) if (ev.phase === 'active') for (const m of ev.effects) apply(m, 1);
    if (state.startup) for (const m of this.niche().effects || []) apply(m, 1);
    // Tech debt: every post since the last refactor adds requests per visitor
    if (state.techDebt > 0) apply({ stat: 'perVisitor.compute', op: 'pct', value: state.techDebt }, 1);

    const out = {};
    for (const [k, s] of Object.entries(CONTENT.stats)) {
      const a = acc[k] || { add: 0, pct: 0, mult: 1 };
      out[k] = (s.base + a.add) * Math.max(0, 1 + a.pct) * a.mult;
    }
    return out;
  },

  stat(key) {
    if (!this._stats) this._stats = this.buildStats();
    return this._stats[key];
  },

  /** Run fn() as if slider `id` were set to v (for previews in the UI). */
  withSlider(id, v, fn) {
    const old = state.sliders[id];
    state.sliders[id] = v; this.dirty();
    try { return fn(); } finally { state.sliders[id] = old; this.dirty(); }
  },

  /* --- conditions (era gates, event prevention) --- */
  metric(name) {
    if (name === 'earned') return state.totalEarned;
    if (name in state.tally) return state.tally[name];
    if (name === 'visitorsPerDay') return this.windowSum('served');
    if (name === 'revenuePerMonth') return this.windowSum('revenue') * 30;
    if (name === 'storageLoad') return this.storageUsed() / this.stat('capacity.storage');
    if (name === 'uptime') return state.uptime;
    return 0; // not measured yet: later eras add sellers, MRR...
  },
  /** Total over the rolling game day (the slice being filled plus the full ones before it). */
  windowSum(key) { return state.window[key].reduce((a, b) => a + b, 0); },
  conditionValue(c) { return c.metric ? this.metric(c.metric) : c.upgrade ? this.lvl(c.upgrade) : this.stat(c.stat); },
  meets(c) { return this.conditionValue(c) >= c.gte; },

  /* --- eras: gates, launch cost, revenue streams --- */
  /** $ to leave era `id` for the next one: the money half of the gate, ~costStep x per era. */
  launchCost(id = state.era) {
    const p = CONTENT.progression;
    return p.launchBase * Math.pow(p.costStep, id - 1);
  },
  nextEra() { return this.era(state.era + 1) || null; },
  /** The current era's gate: one row per condition, plus whether it can be launched now. */
  gate() {
    const next = this.nextEra();
    if (!next) return null;
    const rows = this.era(state.era).advanceWhen.map((c, i) => {
      const value = this.conditionValue(c);
      const held = c.for ? (state.holds[i] || 0) : null;
      return { c, value, target: c.gte, held, met: value >= c.gte && (!c.for || held >= c.for) };
    });
    const cost = this.launchCost();
    const ready = rows.every(r => r.met);
    return { next, rows, cost, ready, affordable: state.money >= cost, canLaunch: ready && state.money >= cost };
  },
  /** Pay the launch cost and start the next era. Earlier upgrades and revenue streams keep working. */
  advanceEra() {
    const g = this.gate();
    if (!g || !g.canLaunch) return false;
    state.money -= g.cost;
    this.setEra(g.next.id);
    const m = CONTENT.revenueModels[g.next.revenueModel];
    if (m && !m.planned) this.say(`Era ${g.next.id}: ${g.next.name}! ${g.next.business}. New income: ${m.name.toLowerCase()}`);
    return true;
  },
  /** Revenue models earning now: those of every era reached so far (they layer, not replace). */
  streams() {
    if (this._streamsEra !== state.era) {
      const ids = [...new Set(CONTENT.eras.filter(e => e.id <= state.era).map(e => e.revenueModel))];
      this._streams = ids.filter(id => !CONTENT.revenueModels[id].planned).map(id => ({ id, ...CONTENT.revenueModels[id] }));
      this._streamsEra = state.era;
    }
    return this._streams;
  },
  /** Revenue/s per served visitor from one stream. */
  streamRate(m) { return this.stat(m.conversion) * this.stat(m.value) * this.stat('revenue.mult'); },

  /** Fire an event now (debug panel). The event engine is js/events.js. */
  triggerEvent(id) { return Events.trigger(id); },

  setEra(id) {
    const e = this.era(id);
    if (!e) return false;
    state.era = id;
    state.holds = {};
    this.dirty();
    this.say(`Era ${e.id}: ${e.name}`);
    return true;
  },

  /* --- buying --- */
  maxLevel(d) { return d.kind === 'oneoff' ? 1 : d.tiers ? d.tiers.length : (d.maxLevel ?? Infinity); },
  nextTier(d) { return d.tiers ? d.tiers[this.lvl(d.id)] : null; },
  /** Era the next level needs, if it is above the current era. */
  lockedUntil(d) {
    const t = this.nextTier(d);
    return t && t.era && t.era > state.era ? t.era : null;
  },
  upgradeCost(id) {
    const d = this.def(id), n = this.lvl(id);
    if (d.kind === 'oneoff') return d.cost;
    if (d.tiers) return d.tiers[n] ? d.tiers[n].cost : Infinity;
    return d.baseCost * Math.pow(d.growth, n);
  },
  maxed(id) { const d = this.def(id); return this.lvl(id) >= this.maxLevel(d); },
  /** Shown in the current era (not from a later era, not waiting on a later task). */
  available(d) { return d.era <= state.era && !d.planned; },

  buy(id) {
    const d = this.def(id);
    if (!d || !this.available(d) || this.maxed(id) || this.lockedUntil(d)) return false;
    const cost = this.upgradeCost(id);
    if (state.money < cost) return false;
    state.money -= cost;
    state.upgrades[id] += 1;
    for (const op of d.onBuy || []) state[op.target] = op.value;
    this.dirty();
    return true;
  },

  /* --- derived numbers --- */
  /** Search traffic before reputation (also sizes share bursts). The audience grows while the site is up. */
  searchTraffic() {
    return (this.stat('traffic.searchBase') + state.posts * this.stat('traffic.perPost')) * this.stat('traffic.organicMult') * state.audience;
  },
  /** Organic/referral multiplier from reputation. */
  reputationMult() {
    const lo = this.stat('reputation.minMult'), hi = this.stat('reputation.maxMult');
    return lo + (hi - lo) * state.reputation;
  },
  /** Visitors/s per channel: organic + paid + referral + direct, after reputation and spikes. */
  traffic() {
    const t = {
      organic:  this.searchTraffic(),
      paid:     this.stat('traffic.paid'),
      referral: this.stat('traffic.referralBase') + state.posts * this.stat('traffic.referralPerPost'),
      direct:   this.stat('traffic.directBase') + state.subscribers * this.stat('traffic.perSubscriber'),
    };
    for (const b of state.boosts) t[b.channel] += b.visitors;
    const rep = this.reputationMult(), spike = this.stat('traffic.spike');
    for (const c of CHANNELS) t[c] *= spike * (REPUTATION_CHANNELS.includes(c) ? rep : 1);
    return t;
  },
  storageUsed() { return state.posts * this.stat('storage.perPost') + state.logsGB; },
  /** Share of compute/bandwidth capacity left after health and outages. */
  capacityFactor() {
    const floor = this.stat('health.capFloor');
    return (floor + (1 - floor) * state.health / 100) * this.stat('site.up');
  },
  /** Load per resource = demand / capacity (1 = full). */
  loads(visitors) {
    const f = this.capacityFactor();
    const ratio = (demand, cap) => cap > 0 ? demand / cap : Infinity;
    return {
      compute:   ratio(visitors * this.stat('perVisitor.compute'), this.stat('capacity.compute') * f),
      bandwidth: ratio(visitors * this.stat('perVisitor.bandwidth'), this.stat('capacity.bandwidth') * f),
      storage:   ratio(this.storageUsed(), this.stat('capacity.storage')),
    };
  },
  /** Latency (ms) and bounce share at a load: flat below latency.slowAt, climbing to 100%, capped above. */
  latencyAt(load) {
    const at = this.stat('latency.slowAt');
    const s = Math.max(0, Math.min(1, (load - at) / (1 - at)));
    return {
      latency: this.stat('latency.base') * (1 + (this.stat('latency.slowMult') - 1) * s),
      bounce: this.stat('latency.maxBounce') * s,
    };
  },
  revenuePerVisitor() { return this.streams().reduce((sum, m) => sum + this.streamRate(m), 0); },
  upkeep() {
    if (this._upkeep == null) this._upkeep = upkeepOf(state.upgrades);
    return this._upkeep;
  },
  sliderCost(d) { return d.costPerSec * (state.sliders[d.id] || 0); },
  burstSize(op) {
    let v = Math.max(op.min || 0, this.searchTraffic() * (op.perOrganic || 0)) + state.subscribers * (op.perSubscriber || 0);
    if (op.scaleStat) v *= this.stat(op.scaleStat);
    return v;
  },
  cooldownOf(a) { return a.cooldown * (CONTENT.stats['cooldown.' + a.id] ? this.stat('cooldown.' + a.id) : 1); },

  /* --- actions --- */
  ready(id) { return state.cooldowns[id] <= 0; },

  doAction(id) {
    const a = this.action(id);
    if (!a || !this.available(a)) return false;
    if (a.kind === 'slider') {
      const v = state.sliders[id];
      state.sliders[id] = v + a.step > a.max + 1e-9 ? a.min : v + a.step;
      this.dirty();
      return true;
    }
    if (!this.ready(id)) return false;
    if (!this.applyTap(a, false)) return false;
    state.cooldowns[id] = this.cooldownOf(a);
    return true;
  },

  /** Run a tap's ops. auto = done by staff (quiet, no cooldown). */
  applyTap(a, auto) {
    for (const op of a.onTap) {
      if (op.needs && op.needs.subscribers && state.subscribers < op.needs.subscribers) {
        if (!auto && op.needsMsg) this.say(op.needsMsg);
        return false;
      }
    }
    for (const op of a.onTap) {
      if (op.op === 'gain') {
        state[op.target] = Math.min(op.max ?? Infinity, state[op.target] + op.value);
        // Each post is a feature release: tech debt builds until a refactor clears it
        if (op.target === 'posts') { state.techDebt = Math.min(this.stat('techDebt.max'), state.techDebt + this.stat('techDebt.perPost') * op.value); this.dirty(); }
      } else if (op.op === 'burst') {
        const v = this.burstSize(op);
        state.boosts.push({ source: a.id, channel: op.channel, visitors: v, remaining: op.duration });
        if (!auto) this.say(`${a.name}: +${fmtNum(v)} visitors/s for ${op.duration}s`);
      }
    }
    return true;
  },

  /* --- crashes (designdoc Module 5): two stages ---
     Within the grace period the site is down, main revenue pauses and reputation drains, but
     one fix brings everything back. Past it customers leave for good (subscribers, the search
     audience), at most crash.maxLoss of them per outage. */
  /** Why the site is down: the event that took it down, or health. */
  crashCause() {
    const ev = state.events.find(x => x.phase === 'active' && x.effects.some(m => m.stat === 'site.up' && m.op === 'mult' && m.value <= 0));
    if (ev) return this.event(ev.id).name;
    if (state.health <= 0) return 'Site health hit 0% (no maintenance)';
    return 'The site went down';
  },
  /** What fixes the outage now, as a short hint. */
  crashFix() {
    const ev = state.events.find(x => x.phase === 'active' && x.effects.some(m => m.stat === 'site.up' && m.op === 'mult' && m.value <= 0));
    const r = ev && this.event(ev.id).responses?.find(x => x.endsEvent);
    if (r) return `Tap ${r.name}`;
    if (state.health <= 0) return 'Tap Do maintenance';
    return 'Fix the site';
  },
  /** Grace period left in the current outage (s), or null when the site is up. */
  graceLeft() { return state.outage ? Math.max(0, this.stat('crash.grace') - state.outage.t) : null; },
  /** Longest time away the offline catch-up simulates. */
  offlineCap() { return Math.min(OFFLINE_CAP_MAX, this.stat('offline.cap')); },

  /** Track the outage clock for dt seconds of the site being down (or up). Works for any dt (offline fast-forward). */
  updateOutage(down, dt) {
    const o = state.outage;
    if (!down) {
      if (!o) return;
      state.outage = null;
      const lost = o.lostSubs >= 1 ? `, ${fmtNum(Math.floor(o.lostSubs))} subscribers left for good` : '';
      this.say(`✅ Back up after ${fmtDuration(o.t)}${lost}`);
      return;
    }
    const grace = this.stat('crash.grace');
    if (!o) {
      state.outage = { t: 0, cause: this.crashCause(), kept: 1, lostSubs: 0, lostAudience: 0 };
      this.say(`🔴 Site is DOWN: ${state.outage.cause}. ${this.crashFix()}! Customers leave after ${fmtDuration(grace)}`);
      return;
    }
    const before = o.t;
    o.t += dt;
    if (before < grace && o.t >= grace) this.say(`🔴 Down for ${fmtDuration(grace)}: customers are leaving! ${this.crashFix()}!`);
    const past = Math.max(0, o.t - grace) - Math.max(0, before - grace);
    if (past > 0) this.churn(past);
  },

  /** Lose customers for `seconds` past the grace period, capped at crash.maxLoss of them this outage. */
  churn(seconds) {
    const o = state.outage, floor = 1 - this.stat('crash.maxLoss');
    if (o.kept <= floor) return;
    const kept = Math.max(floor, o.kept * Math.exp(-this.stat('crash.churnRate') * seconds));
    const r = kept / o.kept;
    o.kept = kept;
    const subs = state.subscribers * (1 - r);
    state.subscribers -= subs;
    o.lostSubs += subs;
    const aud = Math.max(Math.min(state.audience, AUDIENCE_MIN), state.audience * r);
    o.lostAudience += state.audience - aud;
    state.audience = aud;
  },

  /** Offline, after the crash point: the site stays down for `seconds`. Only the trickle earns;
      reputation and uptime drain as they would tick by tick; past the grace period customers leave.
      Event clocks (simTime) pause, so renewals and waves pick up where they were on return. */
  fastForwardOutage(seconds) {
    if (!(seconds > 0) || !state.outage) return;
    const dt = TICK_DT, n = seconds / dt;
    const trickle = this.stat('income.trickle') * seconds;
    state.money += trickle;
    state.totalEarned += trickle;
    state.reputation *= Math.pow(1 - Math.min(1, this.stat('reputation.lossRate') * dt), n);
    state.uptime *= Math.pow(1 - Math.min(1, dt / this.stat('uptime.window')), n);
    for (const id in state.cooldowns) state.cooldowns[id] = Math.max(0, state.cooldowns[id] - seconds);
    for (const id in state.eventCooldowns) { state.eventCooldowns[id] -= seconds; if (state.eventCooldowns[id] <= 0) delete state.eventCooldowns[id]; }
    state.boosts = [];
    const before = state.mods.length;
    state.mods = state.mods.filter(m => m.remaining == null || (m.remaining -= seconds) > 0);
    if (state.mods.length !== before) this.dirty();
    // The rolling day fills with empty slices
    const slice = CONTENT.progression.daySeconds / state.window.served.length;
    if (seconds >= CONTENT.progression.daySeconds) state.window = newWindow();
    else for (let left = seconds; left > 0; left -= slice) this.recordWindow(0, 0, Math.min(left, slice));
    this.updateHolds(seconds);
    this.updateOutage(true, seconds);
  },

  /** Add one tick to the rolling game day; start a fresh slice when the current one is full. */
  recordWindow(served, revenue, dt) {
    const w = state.window, n = w.served.length;
    const slice = CONTENT.progression.daySeconds / n;
    w.served[w.i] += served;
    w.revenue[w.i] += revenue;
    w.t += dt;
    if (w.t >= slice) { w.t -= slice; w.i = (w.i + 1) % n; w.served[w.i] = 0; w.revenue[w.i] = 0; }
  },

  /** Time each 'for' condition of the current gate has held without a break. */
  updateHolds(dt) {
    const conds = this.era(state.era).advanceWhen;
    conds.forEach((c, i) => {
      if (!c.for) return;
      state.holds[i] = this.meets(c) ? (state.holds[i] || 0) + dt : 0;
    });
  },

  /** Advance the simulation by exactly one fixed tick. */
  tick() {
    const dt = TICK_DT;
    // Stats only change with upgrades, sliders and timed modifiers; those paths call dirty()

    // Cooldowns, boosts and timed modifiers (remaining null = lasts until its event ends)
    for (const id in state.cooldowns) state.cooldowns[id] = Math.max(0, state.cooldowns[id] - dt);
    for (const b of state.boosts) b.remaining -= dt;
    state.boosts = state.boosts.filter(b => b.remaining > 0);
    if (state.mods.length) {
      for (const m of state.mods) if (m.remaining != null) m.remaining -= dt;
      const over = state.mods.filter(m => m.remaining != null && m.remaining <= 0);
      if (over.length) {
        state.mods = state.mods.filter(m => !over.includes(m));
        for (const m of over) this.say(`${m.name} is over`);
        this.dirty();
      }
    }

    // Events: forecast, triggers, warnings, durations (js/events.js)
    Events.tick(dt);

    // Staff doing taps automatically (stat 'auto.<tap id>' = taps per second)
    for (const a of TAPS) {
      const rate = CONTENT.stats['auto.' + a.id] ? this.stat('auto.' + a.id) : 0;
      if (rate <= 0) continue;
      state.autoTimers[a.id] = (state.autoTimers[a.id] || 0) + rate * dt;
      while (state.autoTimers[a.id] >= 1) { state.autoTimers[a.id] -= 1; this.applyTap(a, true); }
    }

    // Sliders cost money every second; switch off when broke
    let sliderSpend = 0;
    for (const d of SLIDERS) {
      const cost = this.sliderCost(d) * dt;
      if (!cost) continue;
      if (state.money < sliderSpend + cost) { state.sliders[d.id] = d.min; this.dirty(); this.say(`Out of cash, ${d.name.toLowerCase()} paused`); }
      else sliderSpend += cost;
    }

    // Health decays; at 0 the site is down
    state.health = Math.max(0, state.health - this.stat('health.decay') * dt);

    // 1. Traffic arrives: organic + paid + referral + direct
    const traffic = this.traffic();
    const visitors = CHANNELS.reduce((sum, c) => sum + traffic[c], 0);

    // 2-4. Load per resource; the highest load is the bottleneck
    const loads = this.loads(visitors);
    let bottleneck = RESOURCES[0];
    for (const r of RESOURCES) if (loads[r] > loads[bottleneck]) bottleneck = r;
    const load = loads[bottleneck];
    const down = state.health <= 0 || this.stat('site.up') <= 0;
    state.uptime += ((down ? 0 : 1) - state.uptime) * Math.min(1, dt / this.stat('uptime.window'));
    // Decay: the search audience keeps growing while the site is up, so capacity that was fine
    // yesterday is the bottleneck today. Outages run their two-stage clock.
    if (!down) state.audience += this.stat('growth.organic') * dt;
    this.updateOutage(down, dt);

    // 5. Over 100% the excess is dropped; from 70% latency climbs and visitors bounce
    const through = down ? 0 : Math.min(1, 1 / load);
    const { latency, bounce } = this.latencyAt(load);
    const served = visitors * through * (1 - bounce);
    const dropped = visitors * (1 - through);
    const bounced = visitors * through * bounce;

    // Served visitors write logs that fill the disk, and some subscribe
    state.logsGB += served * this.stat('storage.perVisitor') * dt;
    state.subscribers += served * this.stat('newsletter.signupRate') * dt;

    // 6. Revenue = served x conversion x value, summed over this era's and earlier eras' streams.
    //    Upkeep never eats more than revenue, so net >= trickle
    const streams = {};
    let revenue = 0;
    for (const m of this.streams()) {
      streams[m.id] = served * this.streamRate(m);
      revenue += streams[m.id];
      if (m.counts) state.tally[m.counts] += served * this.stat(m.conversion) * dt;
    }
    const upkeep = this.upkeep();
    const upkeepPaid = Math.min(upkeep, revenue);
    const trickle = this.stat('income.trickle');
    const adSpend = SLIDERS.reduce((sum, d) => sum + this.sliderCost(d), 0);

    state.money += (trickle + revenue - upkeepPaid) * dt - sliderSpend;
    state.totalEarned += (trickle + revenue) * dt;
    state.simTime += dt;
    this.recordWindow(served * dt, revenue * dt, dt);
    this.updateHolds(dt);

    // 7. Reputation drifts toward the share of visitors served well: up slowly, down faster.
    //    Spike overflow is a missed payday, not a bad review: only serving fewer than the
    //    normal (unspiked) traffic counts against you.
    const spike = this.stat('traffic.spike');
    const quality = visitors > 0 ? Math.min(1, served * Math.max(1, spike) / visitors) : (down ? 0 : 1);
    const rate = this.stat(quality > state.reputation ? 'reputation.gainRate' : 'reputation.lossRate');
    state.reputation += (quality - state.reputation) * Math.min(1, rate * dt);

    this.last = {
      traffic, visitors, demand: visitors, served, dropped, bounced, loads, bottleneck, load, down,
      latency: down ? Infinity : latency, bounce,
      revenue, streams, upkeep, upkeepPaid, trickle, adSpend,
      income: trickle + revenue - upkeepPaid - adSpend,
    };
  },
};
