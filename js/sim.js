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

  /** The niche's effects after the Niche know-how perk: upsides grow, downsides (downside: true) shrink. */
  nicheEffects(v = this.niche()) {
    let up = 0, down = 0;
    for (const p of FOUNDER_PERKS) if (p.variant) { const n = this.perkLevel(p.id); up += p.variant.upside * n; down += p.variant.downside * n; }
    if (!up && !down) return v.effects || [];
    return (v.effects || []).map(m => {
      const f = m.downside ? Math.max(0, 1 - down) : 1 + up;
      return { ...m, value: m.op === 'mult' ? 1 + (m.value - 1) * f : m.value * f };
    });
  },

  /** A tap's on-screen name: the post-writing tap uses the niche's word ("Write a recipe"). */
  tapName(a) { return a.onTap?.some(op => op.op === 'gain' && op.target === 'posts') ? `Write a ${this.niche().post}` : a.name; },

  say(text) { this.messages.push(text); if (this.messages.length > 1) this.messages.shift(); },

  era(id) { return CONTENT.eras.find(e => e.id === id); },
  event(id) { return CONTENT.events.find(e => e.id === id); },

  /* --- stats: base + modifiers from upgrades, sliders and active events --- */
  dirty() { this._stats = null; this._upkeep = null; this._fixed = null; },

  buildStats() {
    const acc = {};
    // boost: x on add and pct effects only (milestones); mult effects already compound per level
    const apply = (m, n, linear, boost = 1) => {
      const a = acc[m.stat] || (acc[m.stat] = { add: 0, pct: 0, mult: 1 });
      if (m.op === 'add') a.add += m.value * n * boost;
      else if (m.op === 'pct') a.pct += m.value * n * boost;
      else if (m.op === 'mult') a.mult *= linear ? 1 + (m.value - 1) * n : Math.pow(m.value, n);
    };
    for (const d of OWNABLE) {
      const n = state.upgrades[d.id];
      if (!n) continue;
      if (d.tiers) { const t = d.tiers[Math.min(n, d.tiers.length) - 1]; for (const m of t.effects) apply(m, 1); }
      else if (d.kind === 'oneoff') for (const m of d.effects) apply(m, 1);
      else { const boost = this.milestoneMult(n); for (const m of d.effects) apply(m, n, false, boost); }
    }
    for (const d of SLIDERS) {
      const s = state.sliders[d.id];
      if (s) for (const m of d.effects) apply(m, s, true);
    }
    for (const mod of state.mods) for (const m of mod.effects) apply(m, 1);
    for (const ev of state.events) if (ev.phase === 'active') for (const m of ev.effects) apply(m, 1);
    for (const h of FLEET) { const n = state.fleet.units[h.id]; if (n && h.effects) for (const m of h.effects) apply(m, n, true); }
    if (state.startup) for (const m of this.nicheEffects()) apply(m, 1);
    // Founder Experience perks (task-20): bought with FX, they last across runs
    for (const p of FOUNDER_PERKS) {
      const n = this.perkLevel(p.id);
      if (!n) continue;
      if (p.tiers) for (const m of p.tiers[Math.min(n, p.tiers.length) - 1].effects) apply(m, 1);
      else for (const m of p.effects || []) apply(m, n);
    }
    // Tech debt: every post since the last refactor adds requests per visitor
    if (state.techDebt > 0) apply({ stat: 'perVisitor.compute', op: 'pct', value: state.techDebt }, 1);

    const out = {};
    for (const [k, s] of Object.entries(CONTENT.stats)) {
      const a = acc[k] || { add: 0, pct: 0, mult: 1 };
      const v = (s.base + a.add) * Math.max(0, 1 + a.pct) * a.mult;
      out[k] = s.max != null ? Math.min(s.max, v) : v;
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
    if (name === 'sharedShare') return this.sharedShare();
    if (name === 'activeSellers') return state.stocks.sellers || 0;
    if (name === 'merchants') return state.stocks.merchants || 0;
    if (name === 'mrr') return this.mrr();
    if (name === 'downtime') return 1 - state.uptime;
    if (name === 'awzShare') return this.awzShare();
    // The IPO (era 9): yearly revenue x a multiple
    if (name === 'valuation') return this.windowSum('revenue') * MONTH_DAYS * 12 * this.stat('valuation.multiple');
    return 0; // not measured
  },
  /** Seconds in a game month (MONTH_DAYS game days): what monthly prices and churn are per. */
  monthSeconds() { return MONTH_DAYS * CONTENT.progression.daySeconds; },
  /** Monthly recurring revenue: every recurring stream's stock x its monthly price. */
  mrr() {
    let sum = 0;
    for (const m of this.streams()) if (m.stock) sum += state.stocks[m.stock] * this.stat(m.value);
    return sum;
  },
  /** Total over the rolling game day (the slice being filled plus the full ones before it). */
  windowSum(key) { return state.window[key].reduce((a, b) => a + b, 0); },
  conditionValue(c) { return c.metric ? this.metric(c.metric) : c.upgrade ? this.lvl(c.upgrade) : this.stat(c.stat); },
  meets(c) { return this.conditionValue(c) >= c.gte; },

  /* --- eras: gates, launch cost, revenue streams --- */
  /** $ to leave era `id` for the next one: the money half of the gate, ~costStep x per era. */
  launchCost(id = state.era) {
    const e = this.era(id);
    if (e && e.launchCost != null) return e.launchCost;
    const p = CONTENT.progression;
    return p.launchBase * Math.pow(p.costStep, id - 1);
  },
  /** How long a 'for' condition must hold (the Founder playbook shortens it). */
  holdFor(c) { return c.for * this.stat('gate.holdMult'); },
  nextEra() { return this.era(state.era + 1) || null; },
  /** The current era's goals, one row per condition (in the last era: the IPO's). */
  goalRows() {
    return this.era(state.era).advanceWhen.map((c, i) => {
      const value = this.conditionValue(c);
      const held = c.for ? (state.holds[i] || 0) : null;
      const holdFor = c.for ? this.holdFor(c) : null;
      return { c, value, target: c.gte, held, holdFor, met: value >= c.gte && (!c.for || held >= holdFor) };
    });
  },
  /** The current era's gate: one row per condition, plus whether it can be launched now. */
  gate() {
    const next = this.nextEra();
    if (!next) return null;
    const rows = this.goalRows();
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
  /** Revenue/s per served visitor from one per-visitor stream (0 for recurring and spare-capacity streams). */
  streamRate(m) { return m.stock || m.spare ? 0 : this.stat(m.conversion) * this.stat(m.value) * this.stat('revenue.mult'); },
  /** Revenue/s from a recurring stream (subscriptions, platform fees) while the site is up. */
  recurringRate(m) { return state.stocks[m.stock] * this.stat(m.value) / this.monthSeconds() * this.stat('revenue.mult'); },
  /** Revenue/s from selling spare capacity: what your servers can do beyond your own demand, the share that sells,
      priced as a share of what a unit earns your own site (own revenue / demand). */
  spareRate(m, fixedCap, demand, ownRevenue) {
    if (!(demand > 0)) return 0;
    return Math.max(0, fixedCap - demand) * Math.min(1, this.stat(m.conversion)) * this.stat(m.value) * ownRevenue / demand;
  },

  /* --- prestige (designdoc Module 6 'Exit and start again', task-20) ---
     Sell the company at the era 9 IPO, or earlier at an acquisition offer from era 6: the run ends and
     pays Founder Experience (FX), spent on perks that last for every later run. */
  perk(id) { return FOUNDER_PERKS.find(p => p.id === id); },
  perkLevel(id) { return state.founder.perks[id] || 0; },
  perkMax(p) { return p.costs ? p.costs.length : Infinity; },
  /** FX for the next level of perk p (Infinity when maxed). */
  perkCost(p) { const n = this.perkLevel(p.id); return p.costs ? (p.costs[n] ?? Infinity) : p.cost; },
  buyPerk(id) {
    const p = this.perk(id);
    if (!p) return false;
    const cost = this.perkCost(p);
    if (!(cost <= state.founder.fx)) return false;
    state.founder.fx -= cost;
    state.founder.perks[id] = this.perkLevel(id) + 1;
    this.dirty();
    return true;
  },
  /** What selling now would bring: { kind: 'ipo'|'acquisition', fx, ready } or null before any offer.
      The IPO is ready once the era 9 gate holds; before that an acquisition is the offer (if past fromEra). */
  exitOffer() {
    const fo = CONTENT.founder, last = CONTENT.eras[CONTENT.eras.length - 1];
    if (state.era === last.id) {
      const conds = last.advanceWhen;
      if (this.goalRows().every(r => r.met)) {
        // Each full 10x the valuation beats the gate by pays extra
        const v = conds.find(c => c.metric === 'valuation');
        const over = v ? Math.max(0, Math.floor(Math.log10(this.metric('valuation') / v.gte) + 1e-9)) : 0;
        return { kind: 'ipo', fx: fo.ipo.fx + fo.ipo.perTenX * over, ready: true };
      }
    }
    const a = fo.acquisition;
    if (!a || state.era < a.fromEra) return null;
    let fx = 0;
    for (const [e, n] of Object.entries(a.fx)) if (Number(e) <= state.era) fx = Math.max(fx, n);
    return fx > 0 ? { kind: 'acquisition', fx, ready: true } : null;
  },
  /** Sell the company: bank the FX, record the run and start over with a fresh state (no startup yet: the
      setup screen asks for a new name and niche). Returns the exit, or null if there is no offer. */
  sellCompany() {
    const offer = this.exitOffer();
    if (!offer) return null;
    const f = state.founder;
    const run = { kind: offer.kind, fx: offer.fx, era: state.era, time: state.simTime, name: state.startup?.name || '' };
    const founder = {
      fx: f.fx + offer.fx, earned: f.earned + offer.fx, runs: f.runs + 1, perks: { ...f.perks },
      last: run, bestIpo: offer.kind === 'ipo' && (f.bestIpo == null || run.time < f.bestIpo) ? run.time : f.bestIpo,
    };
    state = newState();
    state.founder = founder;
    this.dirty();
    this.last = {};
    this.messages = [];
    return run;
  },
  /** Start a run with its startup (setup screen, or a bot). The first time, Seed money pays out. */
  startRun(startup) {
    state.startup = startup;
    this.dirty();
    if (!state.runStarted) {
      state.runStarted = true;
      const cash = this.stat('start.cash');
      if (cash > 0) { state.money += cash; this.say(`Seed money: ${fmtMoney(cash)} in the bank`); }
    }
  },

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

  /* --- milestones (designdoc Module 6): output x2 at levels 10, 25, 50, 100 of plain levelled rows --- */
  /** Output multiplier a plain levelled row has at level n. */
  milestoneMult(n) {
    const p = CONTENT.progression;
    let m = 1;
    for (const at of p.milestones) if (n >= at) m *= p.milestoneMult;
    return m;
  },
  /** The next milestone level above the row's level, or null (maxed, tiered, oneoff, mult-only, or past them all). */
  nextMilestone(d) {
    if (d.kind !== 'levelled' || d.tiers || !d.effects.some(m => m.op !== 'mult')) return null;
    const n = this.lvl(d.id), max = this.maxLevel(d);
    const at = CONTENT.progression.milestones.find(l => l > n);
    return at != null && at <= max ? at : null;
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
    // A stat 'cost.<cat>' scales a whole tab's prices (the Hiring network perk: cost.team)
    const k = 'cost.' + d.cat, f = CONTENT.stats[k] ? this.stat(k) : 1;
    if (d.kind === 'oneoff') return d.cost * f;
    if (d.tiers) return d.tiers[n] ? d.tiers[n].cost * f : Infinity;
    return d.baseCost * Math.pow(d.growth, n) * f;
  },
  maxed(id) { const d = this.def(id); return this.lvl(id) >= this.maxLevel(d); },
  /** Shown in the current era (not from a later era, not waiting on a later task). */
  available(d) { return d.era <= state.era && !d.planned; },
  /** The first of a row's requires conditions that doesn't hold yet (null = none). */
  unmet(d) { return (d.requires || []).find(c => !this.meets(c)) || null; },
  /** Other rows of d's group (alternatives: owning one replaces the rest). */
  rivals(d) { return d.group ? OWNABLE.filter(u => u.group === d.group && u !== d) : []; },

  buy(id) {
    const d = this.def(id);
    if (!d || !this.available(d) || this.maxed(id) || this.lockedUntil(d) || this.unmet(d)) return false;
    const cost = this.upgradeCost(id);
    if (state.money < cost) return false;
    state.money -= cost;
    for (const r of this.rivals(d)) if (state.upgrades[r.id]) { state.upgrades[r.id] = 0; this.say(`${d.name} replaces ${r.name}`); }
    state.upgrades[id] += 1;
    for (const op of d.onBuy || []) state[op.target] = op.value;
    this.dirty();
    return true;
  },

  /* --- staff (the Team tab, designdoc Module 4): hires tap for you or level upgrades for free --- */
  /** Taps per second staff do of tap a (0 = none). */
  autoRate(a) { return CONTENT.stats['auto.' + a.id] ? this.stat('auto.' + a.id) : 0; },
  /** Staff keep a timed tap's effect running non-stop: they tap it at least once per duration. */
  alwaysOn(a) { const op = a.onTap?.find(o => o.op === 'mod'); return !!op && this.autoRate(a) * op.duration >= 1; },
  /** Free levels per second staff ship in upgrade category cat. */
  staffRate(cat) { return this.stat('staff.levels.' + cat); },
  /** The row staff level next in cat: the cheapest one buyable now (levelled, untiered, no group, not noStaff). */
  staffTarget(cat) {
    let best = null, bestCost = Infinity;
    for (const d of OWNABLE) {
      if (d.cat !== cat || d.kind !== 'levelled' || d.tiers || d.group || d.noStaff) continue;
      if (!this.available(d) || this.maxed(d.id) || this.unmet(d)) continue;
      const c = this.upgradeCost(d.id);
      if (c < bestCost) { best = d; bestCost = c; }
    }
    return best;
  },
  /** Seconds until staff finish the next free level in cat (Infinity when nobody works on it). */
  staffEta(cat) { const r = this.staffRate(cat); return r > 0 ? Math.max(0, 1 - (state.staff[cat] || 0)) / r : Infinity; },
  /** One tick of staff: auto taps, then free levels. */
  stepStaff(dt) {
    for (const a of TAPS) {
      const rate = this.autoRate(a);
      if (rate <= 0) continue;
      // Staff who keep a timed tap on start it at once (just hired, or after a load), then keep tapping
      if (this.alwaysOn(a) && !this.modLeft(a.id) && this.applyTap(a, true)) { state.autoTimers[a.id] = 0; continue; }
      state.autoTimers[a.id] = (state.autoTimers[a.id] || 0) + rate * dt;
      while (state.autoTimers[a.id] >= 1) { state.autoTimers[a.id] -= 1; this.applyTap(a, true); }
    }
    for (const cat of STAFF_CATS) {
      const rate = this.staffRate(cat);
      if (rate <= 0) continue;
      state.staff[cat] += rate * dt;
      while (state.staff[cat] >= 1) {
        const d = this.staffTarget(cat);
        if (!d) { state.staff[cat] = 1; break; } // nothing left to level: wait, ready for the next one
        state.staff[cat] -= 1;
        state.upgrades[d.id] += 1;
        for (const op of d.onBuy || []) state[op.target] = op.value;
        this.dirty();
        this.say(`🧑‍💻 Your team shipped ${d.name} Lv ${state.upgrades[d.id]} for free`);
      }
    }
  },

  /* --- derived numbers --- */
  /* --- stocks (designdoc Module 3 eras 5-8): sellers, customers and merchants who stay --- */
  stockActive(id) { return CONTENT.stocks[id].era <= state.era; },
  /** Churn multiplier from reputation: a slow, flaky site loses customers faster. */
  churnFactor() { return 1 + this.stat('stocks.repChurn') * (1 - state.reputation); },
  /** Share of a stock lost per second. */
  stockChurn(id) { return this.stat(CONTENT.stocks[id].churn) / this.monthSeconds() * this.churnFactor(); },
  /** One tick of stocks: `fresh` served visitors/s (not direct ones) join, a share churns. */
  stepStocks(fresh, dt) {
    for (const id of STOCKS) {
      if (!this.stockActive(id)) continue;
      const n = state.stocks[id];
      state.stocks[id] = Math.max(0, n + fresh * this.stat(CONTENT.stocks[id].join) * dt - n * Math.min(1, this.stockChurn(id) * dt));
    }
  },

  /** Search traffic before reputation (also sizes share bursts). The audience grows while the site is up. */
  searchTraffic() {
    return (this.stat('traffic.searchBase') + this.postWeight() * this.stat('traffic.perPost')) * this.stat('traffic.organicMult') * state.audience;
  },
  /** Posts as search and backlinks see them: each new post competes with the old ones (posts ^ traffic.postPower). */
  postWeight() {
    return Math.pow(state.posts, this.stat('traffic.postPower'));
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
      referral: (this.stat('traffic.referralBase') + this.postWeight() * this.stat('traffic.referralPerPost')) * this.stat('traffic.referralMult'),
      direct:   this.stat('traffic.directBase') + state.subscribers * this.stat('traffic.perSubscriber'),
    };
    // Two-sided traffic: sellers' listings and merchants' stores bring their own visitors
    for (const id of STOCKS) { const k = CONTENT.stocks[id]; if (k.traffic && this.stockActive(id)) t.direct += state.stocks[id] * this.stat(k.traffic); }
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
  /** Bot and attack traffic per real visitor, after the share security blocks. */
  junkShare() { return this.stat('traffic.junk') * (1 - Math.min(SECURITY_FILTER_MAX, this.stat('security.filter'))); },
  /** Demand per resource for `visitors` requests' worth of traffic: req/s, MB/s, plus queries/s, syncs/s... */
  demand(visitors) {
    const d = { compute: visitors * this.stat('perVisitor.compute'), bandwidth: visitors * this.stat('perVisitor.bandwidth') };
    for (const r of STAT_RESOURCES) d[r] = visitors * this.stat('perVisitor.' + r);
    return d;
  },
  /** On the board in this era (CONTENT.resources[r].era). */
  resourceActive(r) { return CONTENT.resources[r].era <= state.era; },
  /** Resources with a load in this era. */
  activeResources() {
    if (this._activeEra !== state.era) { this._active = RESOURCES.filter(r => this.resourceActive(r)); this._activeEra = state.era; }
    return this._active;
  },
  /** Share of served visitors who make a conversion resource r caps (orders, bookings), if its stream earns now. */
  capsRate(r) {
    const id = CONTENT.resources[r].caps;
    return this.streams().some(m => m.id === id) ? this.stat(CONTENT.revenueModels[id].conversion) : 0;
  },
  /** Resource use per visitor: requests, MB, queries; capping resources: units per visitor (buyers x writes each). */
  perVisitor(r) {
    const res = CONTENT.resources[r];
    if (res.caps) return this.capsRate(r) * this.stat(res.per);
    return CONTENT.stats['perVisitor.' + r] ? this.stat('perVisitor.' + r) : null;
  },
  /** Capacity of a database-side resource (queries/s, writes/s) after health. */
  dbCapacity(r, f = this.capacityFactor()) { return this.stat('capacity.' + r) * f; },
  /** Load per site resource = demand / capacity (1 = full); inactive ones are 0. cap: from capacity().
      Checkout resources depend on how many are served: see checkoutLoad(). */
  loads(visitors, cap = this.capacity(this.demand(visitors))) {
    const d = this.demand(visitors);
    const ratio = (demand, c) => c > 0 ? demand / c : demand > 0 ? Infinity : 0;
    const out = {
      compute:   ratio(d.compute, cap.total.compute),
      bandwidth: ratio(d.bandwidth, cap.total.bandwidth),
      storage:   ratio(this.storageUsed(), this.stat('capacity.storage')),
    };
    for (const r of STAT_RESOURCES) out[r] = this.resourceActive(r) ? ratio(d[r], this.dbCapacity(r, cap.f)) : 0;
    for (const r of FLEET_RESOURCES) out[r] = this.resourceActive(r) ? ratio(this.powerDraw(), this.stat('capacity.' + r)) : 0;
    for (const r of CHECKOUT_RESOURCES) out[r] = 0;
    return out;
  },
  /* --- power (era 9): own data centres draw it; short of it they only give part of their capacity --- */
  /** MW drawn by owned servers online (hosting models with power). */
  powerDraw() { let mw = 0; for (const m of FLEET) if (m.power) mw += this.online(m.id) * m.power; return mw; },
  /** Share of their capacity powered servers give: 1 until the draw passes capacity.power (from era 9). */
  powerShare() {
    if (!FLEET_RESOURCES.some(r => this.resourceActive(r))) return 1;
    const draw = this.powerDraw();
    return draw > 0 ? Math.min(1, FLEET_RESOURCES.reduce((c, r) => Math.min(c, this.stat('capacity.' + r)), Infinity) / draw) : 1;
  },
  /** Load of a checkout resource when `served` visitors/s get through. */
  checkoutLoad(r, served, f = this.capacityFactor()) {
    if (!this.resourceActive(r)) return 0;
    const demand = served * this.perVisitor(r), c = this.dbCapacity(r, f);
    return c > 0 ? demand / c : demand > 0 ? Infinity : 0;
  },

  /* --- hosting models (designdoc Module 2) --- */
  hosting(id) { return HOSTING.find(m => m.id === id); },
  hostingOf(billing) { return HOSTING_BY[billing]; },
  /** Shown and buyable: unlocked by era (or still owned from before). */
  hostingShown(m) {
    if (m.era <= state.era) return true;
    const f = state.fleet;
    return m.billing === 'flat' ? f.units[m.id] > 0 || f.orders.some(o => o.model === m.id)
      : m.billing === 'ondemand' ? f.odCap > 0 : m.billing === 'serverless' ? f.serverless : false;
  },
  repairing(id) { let n = 0; for (const r of state.fleet.repairs) if (r.model === id) n++; return n; },
  ordering(id) { return state.fleet.orders.filter(o => o.model === id).length; },
  /** Servers of a model serving traffic now. */
  online(id) { const n = state.fleet.units[id]; return n && Math.max(0, n - this.repairing(id)); },
  noisyFactor() { return this.stat('shared.speed'); },
  /** Share of raw compute (servers online + shared host) that is on shared hosting: the noisy event needs it. */
  sharedShare() {
    const shared = this.stat('capacity.compute');
    let total = shared;
    for (const m of FLEET) total += this.online(m.id) * m.capacity.compute;
    return total > 0 ? shared / total : 0;
  },
  /** Share of raw compute on AWZ (models with upStat awz.up: reserved and on-demand), before any outage: us-yeast-1 needs it. */
  awzShare() {
    let total = this.stat('capacity.compute'), awz = 0;
    for (const m of FLEET) { const c = this.online(m.id) * m.capacity.compute; total += c; if (m.upStat === 'awz.up') awz += c; }
    const od = this.hostingOf('ondemand');
    if (od) { const c = state.fleet.odActive * od.capacity.compute; total += c; if (od.upStat === 'awz.up') awz += c; }
    return total > 0 ? awz / total : 0;
  },
  /** A hosting model's capacity multiplier from its upStat (0 while its provider is down). */
  upOf(m) { return m.upStat ? this.stat(m.upStat) : 1; },
  /** On-demand instance price ($/s while running) and start-up time, after containers and Kubernetes. */
  odRunning(m = this.hostingOf('ondemand')) { return m.running * this.stat('ondemand.costMult'); },
  odSpinUp(m = this.hostingOf('ondemand')) { return m.spinUp * this.stat('ondemand.spinUpMult'); },
  /**
   * Raw capacity (before health) of the shared host and every server online. Cached: fleet changes call dirty().
   * CPU and RAM upgrades multiply compute everywhere. Without a load balancer traffic is split by DNS
   * round-robin: the biggest machine gives all it has, every other one only lb.spread of its capacity.
   */
  fixedCapacity() {
    if (this._fixed) return this._fixed;
    const nf = this.noisyFactor(), spread = Math.min(1, this.stat('lb.spread')), ps = this.powerShare();
    const c = {};
    for (const r of HOSTING_RESOURCES) {
      const shared = this.stat('capacity.' + r) * nf;
      let total = shared, biggest = shared;
      for (const m of FLEET) {
        const n = this.online(m.id);
        if (!n) continue;
        // A provider outage (upStat) or too little power (era 9) cuts what each one gives
        const each = m.capacity[r] * this.upOf(m) * (m.power ? ps : 1);
        total += n * each;
        biggest = Math.max(biggest, each);
      }
      c[r] = (biggest + spread * (total - biggest)) * (r === 'compute' ? this.stat('servers.computeMult') : 1);
    }
    return (this._fixed = c);
  },
  /** Can hosting model m be switched on? Its requires conditions (on-demand needs a load balancer). */
  hostingUnmet(m) { return (m.requires || []).find(c => !this.meets(c)) || null; },
  /** On-demand instances needed to hold targetLoad, before the cap. */
  onDemandWanted(demand, fixedEff, f) {
    const m = this.hostingOf('ondemand');
    if (!m || f <= 0) return 0;
    const t = CONTENT.hosting.targetLoad;
    let n = 0;
    const up = this.upOf(m);
    if (up <= 0) return 0; // the provider is down: starting instances would not help
    for (const r of HOSTING_RESOURCES) if (m.capacity[r] > 0) n = Math.max(n, Math.ceil((demand[r] / t - fixedEff[r]) / (m.capacity[r] * up * f) - 1e-9));
    return Math.max(0, n);
  },
  /**
   * Effective capacity per resource (after health): fixed servers, then on-demand instances running,
   * then serverless taking whatever is left above targetLoad. Pure: reads state, changes nothing.
   */
  capacity(demand) {
    const f = this.capacityFactor();
    const raw = this.fixedCapacity();
    const od = this.hostingOf('ondemand'), sl = this.hostingOf('serverless');
    const fixed = {}, ondemand = {}, serverless = {}, total = {};
    for (const r of HOSTING_RESOURCES) {
      fixed[r] = raw[r] * f;
      ondemand[r] = od ? state.fleet.odActive * od.capacity[r] * this.upOf(od) * f : 0;
      const slOn = sl && state.fleet.serverless && f > 0;
      serverless[r] = slOn ? Math.max(0, demand[r] / CONTENT.hosting.targetLoad - fixed[r] - ondemand[r]) : 0;
      total[r] = fixed[r] + ondemand[r] + serverless[r];
    }
    // Share of requests serverless handles (at even load across all capacity)
    const slShare = total.compute > 0 ? serverless.compute / total.compute : 0;
    return { f, fixed, ondemand, serverless, total, slShare };
  },
  /** Hosting bill $/s: flat servers (busy or idle), on-demand instances running or starting, serverless requests. */
  hostingBill(demand, cap) {
    const flat = FLEET.reduce((sum, m) => sum + state.fleet.units[m.id] * m.running, 0);
    const od = this.hostingOf('ondemand'), sl = this.hostingOf('serverless');
    const ondemand = od ? (state.fleet.odActive + state.fleet.odBooting.length) * this.odRunning(od) : 0;
    const slRequests = demand.compute * cap.slShare;
    const serverless = sl ? slRequests * sl.perRequest : 0;
    return { flat, ondemand, serverless, slRequests, total: flat + ondemand + serverless };
  },

  /** Order one server of a flat model: pay upfront, it comes online after its delay. */
  orderServer(id) {
    const m = this.hosting(id);
    if (!m || m.billing !== 'flat' || m.era > state.era || state.money < m.upfront) return false;
    state.money -= m.upfront;
    const delay = Array.isArray(m.delay) ? m.delay[0] + Math.random() * (m.delay[1] - m.delay[0]) : m.delay;
    if (delay <= 0) { this.deliver(m); return true; }
    state.fleet.orders.push({ model: id, remaining: delay, total: delay });
    this.say(`Ordered a ${m.name.toLowerCase()}: online in ${fmtDuration(delay)}`);
    return true;
  },
  deliver(m) {
    state.fleet.units[m.id] += 1;
    this.dirty();
    this.say(`${m.name} online: +${fmtNum(m.capacity.compute)} req/s`);
  },
  /** Give back one server: a pending order first, then one in repair, then one online. Owned hardware sells for refund x upfront. */
  releaseServer(id) {
    const m = this.hosting(id), f = state.fleet;
    if (!m || m.billing !== 'flat' || m.locked) return false;
    let i = -1;
    for (let j = f.orders.length - 1; j >= 0; j--) if (f.orders[j].model === id) { i = j; break; }
    if (i >= 0) f.orders.splice(i, 1);
    else if (f.units[id] > 0) {
      const r = f.repairs.findIndex(x => x.model === id);
      if (r >= 0) f.repairs.splice(r, 1);
      f.units[id] -= 1;
      this.dirty();
    } else return false;
    const back = m.upfront * m.refund;
    state.money += back;
    this.say(`Released a ${m.name.toLowerCase()}${back > 0 ? `, sold for ${fmtMoney(back)}` : ''}`);
    return true;
  },
  canRelease(id) {
    const m = this.hosting(id);
    return !!m && !m.locked && (state.fleet.units[id] > 0 || this.ordering(id) > 0);
  },
  /** On-demand: the most instances autoscaling may run. */
  setOnDemandCap(n) {
    const m = this.hostingOf('ondemand');
    if (!m || (n > state.fleet.odCap && (m.era > state.era || this.hostingUnmet(m)))) return false;
    state.fleet.odCap = Math.max(0, Math.floor(n));
    return true;
  },
  toggleServerless() {
    const m = this.hostingOf('serverless');
    if (!m || (!state.fleet.serverless && m.era > state.era)) return false;
    state.fleet.serverless = !state.fleet.serverless;
    return true;
  },
  /** Break one online server now (debug panel; random failures come from stepFleet). */
  hardwareFailure(id) {
    const m = id ? this.hosting(id) : FLEET.find(h => h.failures && this.online(h.id) > 0);
    if (!m || !m.failures || this.online(m.id) <= 0) return false;
    state.fleet.repairs.push({ model: m.id, remaining: m.failures.repair });
    this.dirty();
    this.say(`Hardware failure! A ${m.name.toLowerCase()} is offline for ${fmtDuration(m.failures.repair)}`);
    if (m.failures.event) Events.fire(m.failures.event);
    return true;
  },
  /** Finish every order and repair now (debug panel). */
  finishFleet() {
    for (const o of state.fleet.orders) o.remaining = 0;
    for (const r of state.fleet.repairs) r.remaining = 0;
    state.fleet.odBooting = state.fleet.odBooting.map(() => 0);
  },

  /** One tick of the fleet: deliveries, repairs, hardware failures, on-demand autoscaling. */
  stepFleet(dt, demand) {
    const f = state.fleet;
    if (f.orders.length) {
      for (const o of f.orders) o.remaining -= dt;
      const done = f.orders.filter(o => o.remaining <= 0);
      if (done.length) { f.orders = f.orders.filter(o => o.remaining > 0); for (const o of done) this.deliver(this.hosting(o.model)); }
    }
    if (f.repairs.length) {
      for (const r of f.repairs) r.remaining -= dt;
      const done = f.repairs.filter(r => r.remaining <= 0);
      if (done.length) {
        f.repairs = f.repairs.filter(r => r.remaining > 0);
        this.dirty();
        for (const r of done) this.say(`${this.hosting(r.model).name} repaired and back online`);
      }
    }
    // Hardware failures: only servers you own or rent whole (cloud providers absorb theirs)
    for (const m of FLEET) {
      if (!m.failures) continue;
      const n = this.online(m.id);
      if (n > 0 && Math.random() < n * dt / m.failures.mtbf) this.hardwareFailure(m.id);
    }

    // On-demand: instances boot toward the number needed to hold targetLoad, up to the cap; extra ones stop at once
    const od = this.hostingOf('ondemand');
    if (od && (f.odCap > 0 || f.odActive > 0 || f.odBooting.length)) {
      if (f.odBooting.length) {
        f.odBooting = f.odBooting.map(t => t - dt);
        const up = f.odBooting.filter(t => t <= 0).length;
        if (up) { f.odActive += up; f.odBooting = f.odBooting.filter(t => t > 0); }
      }
      const cf = this.capacityFactor();
      const raw = this.fixedCapacity();
      const fixedEff = {};
      for (const r of HOSTING_RESOURCES) fixedEff[r] = raw[r] * cf;
      const want = Math.min(f.odCap, this.onDemandWanted(demand, fixedEff, cf));
      if (want > f.odActive + f.odBooting.length) {
        for (let i = f.odActive + f.odBooting.length; i < want; i++) f.odBooting.push(this.odSpinUp(od));
      } else if (want < f.odActive + f.odBooting.length) {
        const extra = f.odActive + f.odBooting.length - want;
        const cancel = Math.min(extra, f.odBooting.length);
        f.odBooting.splice(f.odBooting.length - cancel, cancel);
        f.odActive -= extra - cancel;
      }
    }
  },

  /** Warn once when the hosting bill jumps well above its running average (on-demand and serverless in a spike). */
  watchBill(bill, dt) {
    const sb = CONTENT.hosting.spikeBill, f = state.fleet;
    const elastic = bill.ondemand + bill.serverless;
    if (!f.spiking && elastic > 0 && bill.total > sb.min && bill.total > f.billAvg * sb.jump && f.billAvg > 0) {
      f.spiking = true;
      this.say(`Spike bill! Hosting now ${fmtMoney(bill.total)}/s (usually ${fmtMoney(f.billAvg)}/s)`);
    } else if (f.spiking && bill.total <= f.billAvg * (1 + (sb.jump - 1) / 2)) f.spiking = false;
    f.billAvg += (bill.total - f.billAvg) * Math.min(1, dt / sb.window);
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
  /** Revenue/s from streams that don't ride on each visitor: subscriptions and fees (stocks), spare capacity sold. */
  otherRevenue(fixedCap = this.fixedCapacity(), demand = this.last.demandBy || {}, served = this.last.served || 0) {
    let sum = 0;
    for (const m of this.streams()) if (m.stock) sum += this.recurringRate(m);
    const own = sum + served * this.revenuePerVisitor();
    for (const m of this.streams()) if (m.spare) sum += this.spareRate(m, fixedCap[m.spare] * this.capacityFactor(), demand[m.spare] || 0, own);
    return sum;
  },
  upkeep() {
    if (this._upkeep == null) this._upkeep = upkeepOf(state.upgrades);
    return this._upkeep;
  },
  sliderCost(d) { return d.costPerSec * (state.sliders[d.id] || 0) * (d.costStat ? this.stat(d.costStat) : 1); },
  burstSize(op) {
    let v = Math.max(op.min || 0, this.searchTraffic() * (op.perOrganic || 0)) + state.subscribers * (op.perSubscriber || 0);
    if (op.scaleStat) v *= this.stat(op.scaleStat);
    return v;
  },
  /** Seconds left on a tap's timed effect (op 'mod'), 0 if it isn't running. */
  modLeft(id) { return state.mods.find(m => m.source === 'tap:' + id)?.remaining || 0; },
  cooldownOf(a) { return a.cooldown * (CONTENT.stats['cooldown.' + a.id] ? this.stat('cooldown.' + a.id) : 1); },

  /* --- actions --- */
  ready(id) { return state.cooldowns[id] <= 0; },

  /** Set a slider to one of its steps (the Business panel's buttons). */
  setSlider(id, v) {
    const a = this.action(id);
    if (!a || a.kind !== 'slider' || !this.available(a) || v < a.min - 1e-9 || v > a.max + 1e-9) return false;
    if (state.sliders[id] === v) return false;
    state.sliders[id] = v;
    this.dirty();
    return true;
  },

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
      } else if (op.op === 'mod') {
        const source = 'tap:' + a.id, live = state.mods.find(m => m.source === source);
        if (live) live.remaining = op.duration;
        else state.mods.push({ source, name: this.tapName(a), effects: op.effects.map(m => ({ ...m })), remaining: op.duration });
        this.dirty();
        if (!auto) this.say(`${this.tapName(a)}: ${a.desc}`);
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
      const lost = this.lostText(o) ? `, ${this.lostText(o)} left for good` : '';
      this.say(`✅ Back up after ${fmtDuration(o.t)}${lost}`);
      return;
    }
    const grace = this.stat('crash.grace');
    if (!o) {
      state.outage = { t: 0, cause: this.crashCause(), kept: 1, lostSubs: 0, lostAudience: 0, lostStocks: {} };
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
    // Sellers, customers and merchants leave too
    for (const id of STOCKS) {
      const lost = state.stocks[id] * (1 - r);
      if (!(lost > 0)) continue;
      state.stocks[id] -= lost;
      o.lostStocks[id] = (o.lostStocks[id] || 0) + lost;
    }
  },
  /** '1.2K subscribers, 30 customers' lost in an outage (empty when nobody left). */
  lostText(o) {
    const parts = [];
    if (o.lostSubs >= 1) parts.push(`${fmtNum(Math.floor(o.lostSubs))} subscribers`);
    for (const id of STOCKS) if ((o.lostStocks?.[id] || 0) >= 1) parts.push(`${fmtNum(Math.floor(o.lostStocks[id]))} ${CONTENT.stocks[id].name}`);
    return parts.join(', ');
  },

  /** Offline, after the crash point: the site stays down for `seconds`. Only the trickle earns;
      reputation and uptime drain as they would tick by tick; past the grace period customers leave.
      Hosting bills are capped at revenue (zero while down). Event clocks (simTime) pause, so renewals
      and waves pick up where they were on return. */
  fastForwardOutage(seconds) {
    if (!(seconds > 0) || !state.outage) return;
    const dt = TICK_DT, n = seconds / dt;
    const trickle = this.stat('income.trickle') * seconds;
    state.money += trickle;
    state.totalEarned += trickle;
    // Stocks keep churning (nobody new joins a dead site), at the reputation they had going in
    for (const id of STOCKS) if (this.stockActive(id)) state.stocks[id] *= Math.exp(-this.stockChurn(id) * seconds);
    state.reputation *= Math.pow(1 - Math.min(1, this.stat('reputation.lossRate') * dt), n);
    state.uptime *= Math.pow(1 - Math.min(1, dt / this.stat('uptime.window')), n);
    for (const id in state.cooldowns) state.cooldowns[id] = Math.max(0, state.cooldowns[id] - seconds);
    for (const id in state.eventCooldowns) { state.eventCooldowns[id] -= seconds; if (state.eventCooldowns[id] <= 0) delete state.eventCooldowns[id]; }
    state.boosts = [];
    // Servers keep shipping and getting repaired; with no traffic, on-demand instances stop
    this.stepFleet(seconds, { compute: 0, bandwidth: 0 });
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

    // Staff: taps done automatically (stat 'auto.<tap id>'), free levels (stat 'staff.levels.<cat>')
    this.stepStaff(dt);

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

    // 1. Traffic arrives: organic + paid + referral + direct, plus bots and attackers (junk: loads everything, earns nothing)
    const traffic = this.traffic();
    const visitors = CHANNELS.reduce((sum, c) => sum + traffic[c], 0);
    const junk = visitors * this.junkShare();

    // 2-4. Demand per resource; servers arrive, fail and autoscale; load per resource; the highest is the bottleneck
    const demand = this.demand(visitors + junk);
    this.stepFleet(dt, demand);
    const cap = this.capacity(demand);
    const loads = this.loads(visitors + junk, cap);
    const active = this.activeResources();
    // The site's load (latency, bounce, drops) is its busiest site resource; capping resources only cap their
    // conversions (orders, bookings) and power only throttles the servers that draw it (already in cap)
    let load = 0;
    for (const r of active) if (!CONTENT.resources[r].caps && !CONTENT.resources[r].fleet && loads[r] > load) load = loads[r];
    const down = state.health <= 0 || this.stat('site.up') <= 0;
    state.uptime += ((down ? 0 : 1) - state.uptime) * Math.min(1, dt / this.stat('uptime.window'));
    // Decay: the search audience keeps growing while the site is up, so capacity that was fine
    // yesterday is the bottleneck today. Outages run their two-stage clock.
    if (!down) state.audience += this.stat('growth.organic') * dt;
    this.updateOutage(down, dt);

    // 5. Over 100% the excess is dropped; from 70% latency climbs and visitors bounce
    const through = down ? 0 : Math.min(1, 1 / load);
    const sl = this.hostingOf('serverless');
    const cold = sl ? cap.slShare : 0; // serverless cold starts: some of its visitors wait, some leave
    const lat = this.latencyAt(load);
    const latency = lat.latency + (sl ? sl.coldLatency * cold : 0);
    const bounce = Math.min(1, lat.bounce + (sl ? sl.coldBounce * cold : 0));
    const served = visitors * through * (1 - bounce);
    const dropped = visitors * (1 - through);
    const bounced = visitors * through * bounce;

    // Capping resources: every order writes to the database, every booking queues jobs. Over 100% the excess fail
    const capThrough = {}, capped = {};
    for (const r of CHECKOUT_RESOURCES) {
      const id = CONTENT.resources[r].caps;
      loads[r] = this.checkoutLoad(r, served, cap.f);
      if (loads[r] > 1) capThrough[id] = Math.min(capThrough[id] ?? 1, 1 / loads[r]);
    }
    for (const r of CHECKOUT_RESOURCES) {
      const tried = served * this.capsRate(r), ok = capThrough[CONTENT.resources[r].caps] ?? 1;
      capped[r] = { tried, done: tried * ok, failed: tried * (1 - ok) };
    }
    let bottleneck = active[0];
    for (const r of active) if (loads[r] > loads[bottleneck]) bottleneck = r;

    // Served visitors write logs that fill the disk, and some subscribe (or sign up as sellers, customers, merchants)
    state.logsGB += served * this.stat('storage.perVisitor') * dt;
    // Direct visitors (subscribers coming back, sellers' and merchants' own buyers, people typing the address)
    // already know you: only search, referral and paid visitors sign up. Otherwise each would feed itself for ever
    // (subscribers' visits signing up more subscribers, sellers' buyers becoming sellers) and grow without limit.
    const fresh = visitors > 0 ? served * (1 - traffic.direct / visitors) : 0;
    // and a few unsubscribe every second, so the list levels off where signups match them
    state.subscribers += (fresh * this.stat('newsletter.signupRate') - state.subscribers * this.stat('newsletter.churn')) * dt;
    this.stepStocks(fresh, dt);

    // 6. Revenue = served x conversion x value, summed over this era's and earlier eras' streams.
    //    Upkeep never eats more than revenue, so net >= trickle
    const streams = {};
    let revenue = 0;
    for (const m of this.streams()) {
      if (m.spare) continue; // priced from the others: below
      if (m.stock) streams[m.id] = down ? 0 : this.recurringRate(m);               // subscriptions pause while down
      else {
        const ok = capThrough[m.id] ?? 1;
        streams[m.id] = served * this.streamRate(m) * ok;
        if (m.counts) state.tally[m.counts] += served * this.stat(m.conversion) * ok * dt;
      }
      revenue += streams[m.id];
    }
    const own = revenue;
    for (const m of this.streams()) if (m.spare) {
      streams[m.id] = down ? 0 : this.spareRate(m, cap.fixed[m.spare], demand[m.spare], own);
      revenue += streams[m.id];
    }
    // Upkeep and the hosting bill: never more than revenue
    const hosting = this.hostingBill(demand, cap);
    this.watchBill(hosting, dt);
    const upkeep = this.upkeep() + hosting.total;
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
      traffic, visitors, demand: visitors, junk, demandBy: demand, served, dropped, bounced, loads, bottleneck, load, down,
      topLoad: loads[bottleneck], capped,
      latency: down ? Infinity : latency, bounce,
      revenue, streams, upkeep, upkeepPaid, trickle, adSpend, hosting, cap,
      income: trickle + revenue - upkeepPaid - adSpend,
    };
  },
};
