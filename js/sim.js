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
    if (state.startup) for (const m of this.niche().effects || []) apply(m, 1);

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
    if (name === 'storageLoad') return this.storageUsed() / this.stat('capacity.storage');
    if (name === 'uptime') return state.uptime;
    return 0; // not measured yet: later tasks add sales, MRR, uptime...
  },
  meets(c) { return (c.metric ? this.metric(c.metric) : this.stat(c.stat)) >= c.gte; },

  /** Fire an event now (debug panel; the event engine with triggers and responses is task-09). */
  triggerEvent(id) {
    const e = this.event(id);
    if (!e) return false;
    if (e.preventedBy && e.preventedBy.every(c => this.meets(c))) { this.say(`${e.name}: prevented`); return true; }
    const roll = v => Array.isArray(v) ? v[0] + Math.random() * (v[1] - v[0]) : v;
    const effects = e.effects.map(m => ({ stat: m.stat, op: m.op, value: roll(m.value) }));
    const remaining = e.duration == null ? EVENT_FALLBACK_DURATION : roll(e.duration);
    state.mods.push({ source: 'event:' + e.id, name: e.name, effects, remaining });
    this.dirty();
    this.say(`Event: ${e.name}${e.desc ? ' (' + e.desc + ')' : ''}`);
    return true;
  },

  setEra(id) {
    const e = this.era(id);
    if (!e) return false;
    state.era = id;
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
    this.dirty();
    return true;
  },

  /* --- derived numbers --- */
  /** Search traffic before reputation (also sizes share bursts). */
  searchTraffic() {
    return (this.stat('traffic.searchBase') + state.posts * this.stat('traffic.perPost')) * this.stat('traffic.organicMult');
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
  revenuePerVisitor() { return this.stat('revenue.conversion') * this.stat('revenue.value'); },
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
      } else if (op.op === 'burst') {
        const v = this.burstSize(op);
        state.boosts.push({ source: a.id, channel: op.channel, visitors: v, remaining: op.duration });
        if (!auto) this.say(`${a.name}: +${fmtNum(v)} visitors/s for ${op.duration}s`);
      }
    }
    return true;
  },

  /** Advance the simulation by exactly one fixed tick. */
  tick() {
    const dt = TICK_DT;
    // Stats only change with upgrades, sliders and timed modifiers; those paths call dirty()

    // Cooldowns, boosts and timed modifiers
    for (const id in state.cooldowns) state.cooldowns[id] = Math.max(0, state.cooldowns[id] - dt);
    for (const b of state.boosts) b.remaining -= dt;
    state.boosts = state.boosts.filter(b => b.remaining > 0);
    if (state.mods.length) {
      for (const m of state.mods) m.remaining -= dt;
      const over = state.mods.filter(m => m.remaining <= 0);
      if (over.length) {
        state.mods = state.mods.filter(m => m.remaining > 0);
        for (const m of over) this.say(`${m.name} is over`);
        this.dirty();
      }
    }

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
    const prevHealth = state.health;
    state.health = Math.max(0, state.health - this.stat('health.decay') * dt);
    if (prevHealth > 0 && state.health === 0) this.say('Site is DOWN! Do maintenance!');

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

    // 5. Over 100% the excess is dropped; from 70% latency climbs and visitors bounce
    const through = down ? 0 : Math.min(1, 1 / load);
    const { latency, bounce } = this.latencyAt(load);
    const served = visitors * through * (1 - bounce);
    const dropped = visitors * (1 - through);
    const bounced = visitors * through * bounce;

    // Served visitors write logs that fill the disk, and some subscribe
    state.logsGB += served * this.stat('storage.perVisitor') * dt;
    state.subscribers += served * this.stat('newsletter.signupRate') * dt;

    // 6. Revenue = served x conversion x value. Upkeep never eats more than revenue, so net >= trickle
    const revenue = served * this.revenuePerVisitor();
    const upkeep = this.upkeep();
    const upkeepPaid = Math.min(upkeep, revenue);
    const trickle = this.stat('income.trickle');
    const adSpend = SLIDERS.reduce((sum, d) => sum + this.sliderCost(d), 0);

    state.money += (trickle + revenue - upkeepPaid) * dt - sliderSpend;
    state.totalEarned += (trickle + revenue) * dt;
    state.simTime += dt;

    // 7. Reputation drifts toward the share of visitors served well: up slowly, down faster
    const quality = visitors > 0 ? served / visitors : (down ? 0 : 1);
    const rate = this.stat(quality > state.reputation ? 'reputation.gainRate' : 'reputation.lossRate');
    state.reputation += (quality - state.reputation) * Math.min(1, rate * dt);

    this.last = {
      traffic, visitors, demand: visitors, served, dropped, bounced, loads, bottleneck, load, down,
      latency: down ? Infinity : latency, bounce,
      revenue, upkeep, upkeepPaid, trickle, adSpend,
      income: trickle + revenue - upkeepPaid - adSpend,
    };
  },
};
