'use strict';

/* ============================================================
   UI — reads state, forwards input to Sim
   ============================================================ */
const $ = id => document.getElementById(id);

const RESOURCE_NAMES = { ...Object.fromEntries(RESOURCES.map(r => [r, CONTENT.resources[r].name])), health: 'Health' };

/* ------------------------------------------------------------
   EFFECT PREVIEW — what buying the next level changes, in plain numbers.
   outcomes() measures the numbers a player cares about; preview() buys the
   level on a scratch copy of the levels, measures again and diffs.
   ------------------------------------------------------------ */
const Effects = {
  /** Numbers a purchase can move. Capacities ignore health so the preview is stable. */
  outcomes() {
    const o = {};
    // Capacity per resource: servers (after CPU upgrades and load balancing) or the stat; visitors/s each can take
    const fixed = Sim.fixedCapacity();
    for (const r of RESOURCES) {
      o['cap.' + r] = r in fixed ? fixed[r] : Sim.stat('capacity.' + r);
      const per = Sim.perVisitor(r);
      if (per != null) o['room.' + r] = per > 0 ? o['cap.' + r] / per : Infinity;
    }
    o['room.storage'] = Sim.stat('capacity.storage') - Sim.storageUsed();
    const t = Sim.traffic();
    o.visitors = CHANNELS.reduce((sum, c) => sum + t[c], 0);
    const served = Sim.last.served || 0;
    const directShare = Sim.last.visitors > 0 ? (Sim.last.traffic?.direct || 0) / Sim.last.visitors : 0; // direct visitors already know you: they don't sign up
    o.income = served * Sim.revenuePerVisitor() + Sim.otherRevenue(fixed);
    for (const k of STOCKS) if (Sim.stockActive(k)) {
      o['join.' + k] = served * (1 - directShare) * Sim.stat(CONTENT.stocks[k].join) * 60;
      o['churn.' + k] = Sim.stat(CONTENT.stocks[k].churn);
    }
    o.filter = Math.min(SECURITY_FILTER_MAX, Sim.stat('security.filter'));
    o.threat = Sim.stat('events.threatSeverity');
    o.respond = Sim.stat('staff.respondDelay');
    o.grace = Sim.stat('crash.grace');
    o.offline = Sim.offlineCap();
    const od = Sim.hostingOf('ondemand');
    if (od) { o.odRun = Sim.odRunning(od); o.odSpin = Sim.odSpinUp(od); }
    o.signups = served * (1 - directShare) * Sim.stat('newsletter.signupRate') * 60;
    o.decay = Sim.stat('health.decay');
    for (const a of TAPS) {
      o['cd.' + a.id] = Sim.cooldownOf(a);
      if (CONTENT.stats['auto.' + a.id]) o['auto.' + a.id] = Sim.stat('auto.' + a.id) * 60;
      a.onTap.forEach((op, i) => { if (op.op === 'burst') o[`burst.${a.id}.${i}`] = Sim.burstSize(op); });
    }
    for (const c of STAFF_CATS) o['staff.' + c] = Sim.staffRate(c);
    o.churn = Sim.stat('crash.churnRate');
    for (const k in CONTENT.stats) if (CONTENT.stats[k].unit === 'flag') o['flag.' + k] = Sim.stat(k);
    // Sliders: visitors/s and cost with the slider turned all the way up (so ad upgrades show a number while ads are off)
    for (const d of SLIDERS) if (d.costPerSec > 0) Sim.withSlider(d.id, d.max, () => {
      const t = Sim.traffic();
      o['slider.' + d.id] = CHANNELS.reduce((sum, c) => sum + t[c], 0);
      o['slidercost.' + d.id] = Sim.sliderCost(d);
    });
    return o;
  },

  /**
   * { lines: ['+20 req/s', ...], fixes: Set of resources (and 'health') it relieves, gain, upkeep } for the next level of d.
   * gain: per active resource, how much more room it leaves (0.25 = 25% more; Infinity from none), for sorting fixes.
   */
  preview(d) {
    if (Sim.maxed(d.id)) return null;
    const before = this.outcomes(), upkeep0 = Sim.upkeep();
    // Buying a row of a group also drops its rivals; onBuy ops run too: preview both
    const rivals = Sim.rivals(d).map(r => [r.id, state.upgrades[r.id]]);
    const saved = (d.onBuy || []).map(op => [op.target, state[op.target]]);
    for (const [id] of rivals) state.upgrades[id] = 0;
    state.upgrades[d.id] += 1;
    for (const op of d.onBuy || []) state[op.target] = op.value;
    Sim.dirty();
    let after, upkeep1;
    try { after = this.outcomes(); upkeep1 = Sim.upkeep(); }
    finally {
      state.upgrades[d.id] -= 1;
      for (const [id, n] of rivals) state.upgrades[id] = n;
      for (const [k, v] of saved) state[k] = v;
      Sim.dirty();
    }

    const lines = [], fixes = new Set(), gain = {};
    const more = (a, b) => !(b > a * (1 + 1e-9)) ? 0 : a > 0 && isFinite(a) ? b / a - 1 : Infinity;
    const changed = k => {
      const a = before[k], b = after[k];
      return Math.abs(b - a) > 1e-9 * Math.max(1, Math.abs(a));
    };
    const delta = k => after[k] - before[k];
    const res = r => RESOURCE_NAMES[r].toLowerCase();

    for (const r of Sim.activeResources()) {
      const room = isFinite(before['room.' + r]) && isFinite(after['room.' + r]);
      if (changed('cap.' + r)) lines.push(`${fmtDelta(delta('cap.' + r))} ${CONTENT.stats['capacity.' + r].unit}`);
      else if (r !== 'storage' && room && changed('room.' + r)) lines.push(`${fmtDelta(delta('room.' + r))} visitors/s ${res(r)} room`);
      else if (r === 'storage' && changed('room.storage')) lines.push(`${fmtDelta(delta('room.storage'))} GB free`);
      if (after['room.' + r] > before['room.' + r] * (1 + 1e-9)) fixes.add(r);
      if (CONTENT.resources[r].fleet && after['cap.' + r] > before['cap.' + r] * (1 + 1e-9)) fixes.add(r); // more power
      gain[r] = ('room.' + r) in before ? more(before['room.' + r], after['room.' + r]) : CONTENT.resources[r].fleet ? more(before['cap.' + r], after['cap.' + r]) : 0;
    }
    if (changed('visitors')) lines.push(`${fmtDelta(delta('visitors'))} visitors/s`);
    if (changed('income')) lines.push(`${fmtDelta(delta('income'), fmtMoney)}/s`);
    if (changed('signups')) lines.push(`${fmtDelta(delta('signups'))} subs/min`);
    if (changed('decay')) {
      lines.push(`${fmtDelta(delta('decay'))}${CONTENT.stats['health.decay'].unit} health decay`);
      if (delta('decay') < 0) fixes.add('health');
    }
    for (const a of TAPS) {
      if (changed('cd.' + a.id)) lines.push(`${Sim.tapName(a)}: ${fmtNum(after['cd.' + a.id])}s cooldown (was ${fmtNum(before['cd.' + a.id])}s)`);
      if (('auto.' + a.id) in after && changed('auto.' + a.id)) {
        // A timed tap: staff tapping it once per duration keep it on, faster gains nothing
        const mod = a.onTap.find(op => op.op === 'mod'), on = k => mod && k['auto.' + a.id] / 60 * mod.duration >= 1;
        if (!mod) lines.push(`${fmtDelta(delta('auto.' + a.id))}/min ${Sim.tapName(a).toLowerCase()}, automatic`);
        else if (on(after) && !on(before)) lines.push(`${Sim.tapName(a)}: always on`);
      }
      a.onTap.forEach((op, i) => { const k = `burst.${a.id}.${i}`; if (op.op === 'burst' && changed(k)) lines.push(`${Sim.tapName(a)}: ${fmtDelta(delta(k))} visitors/s`); });
    }
    for (const d of SLIDERS) if (('slider.' + d.id) in after) {
      const off = state.sliders[d.id] < d.max;
      if (off && !changed('visitors') && changed('slider.' + d.id)) lines.push(`${d.name}: ${fmtDelta(delta('slider.' + d.id))} visitors/s when on`);
      if (changed('slidercost.' + d.id)) lines.push(`${fmtDelta(delta('slidercost.' + d.id), fmtMoney)}/s ${d.name.toLowerCase()} cost${off ? ' when on' : ''}`);
    }
    for (const c of STAFF_CATS) if (changed('staff.' + c) && after['staff.' + c] > 0) lines.push(`A free ${c} upgrade level every ${fmtDuration(1 / after['staff.' + c])}`);
    if (changed('churn') && before.churn > 0) lines.push(`${fmtDelta(Math.round((after.churn / before.churn - 1) * 100))}% customers lost in long outages`);
    // Eras 5-9: stocks, security, incidents, cloud tooling
    const pctLine = (k, what) => { if (k in after && changed(k) && before[k] > 0) lines.push(`${fmtDelta(Math.round((after[k] / before[k] - 1) * 100))}% ${what}`); };
    for (const k of STOCKS) {
      const name = CONTENT.stocks[k].name;
      if (('join.' + k) in after && changed('join.' + k)) lines.push(`${fmtDelta(delta('join.' + k))} ${name}/min`);
      pctLine('churn.' + k, `${name.replace(/s$/, '')} churn`);
    }
    if (changed('filter')) lines.push(`Blocks ${Math.round(after.filter * 100)}% of attack traffic (was ${Math.round(before.filter * 100)}%)`);
    pctLine('threat', 'damage from attacks and incidents');
    pctLine('respond', 'on-call answer time');
    if (changed('grace')) lines.push(`${fmtDelta(Math.round(delta('grace') / 60))} min grace before customers leave`);
    if (changed('offline')) lines.push(`${fmtDelta(Math.round(delta('offline') / 3600))}h offline time`);
    pctLine('odRun', 'on-demand cost');
    pctLine('odSpin', 'on-demand start time');
    for (const k in CONTENT.stats) if (('flag.' + k) in after && changed('flag.' + k) && after['flag.' + k] > 0) lines.push(CONTENT.stats[k].desc.replace(/^1 = /, ''));
    return { lines, fixes, gain, upkeep: upkeep1 - upkeep0 };
  },
};

const CARD_REFRESH_MS = 250;
const ACTIONS_SHOWN = 6;      // taps in the action bar before 'More' (task-24: the map keeps its share of the screen)
const ACTION_HEAL_AT = 50;    // health % below which the maintenance tap jumps to the front
const ACTION_HOLD_MS = 1500;  // the bar's order holds this long after a touch, so nothing moves under the thumb
const ACTION_ORDER_MS = 1000; // and re-ranks at most this often

/** Upgrade tabs (designdoc Module 7 tab bar): which content categories each shows. */
const UPGRADE_TABS = [
  { id: 'build',  name: 'Build',  cats: ['compute', 'network', 'data'] },
  { id: 'code',   name: 'Code',   cats: ['code'] },
  { id: 'grow',   name: 'Grow',   cats: ['growth'] },
  { id: 'secure', name: 'Secure', cats: ['reliability'] },
  { id: 'team',   name: 'Team',   cats: ['team'], note: 'Hires do your taps and level upgrades for you. Salaries count as upkeep.' },
];
/** The tab a row shows in (unknown categories land in the first tab). */
const tabOf = d => (UPGRADE_TABS.find(t => t.cats.includes(d.cat)) || UPGRADE_TABS[0]).id;

/** Compact wait for a button: 60s -> '1m', [900, 2700] -> '15-45m', [3600, 10800] -> '1-3h'. */
function fmtSpan(lo, hi) {
  const unit = hi >= 3600 ? [3600, 'h'] : hi >= 60 ? [60, 'm'] : [1, 's'];
  const f = v => +(v / unit[0]).toFixed(1);
  return (f(lo) === f(hi) ? f(hi) : `${f(lo)}-${f(hi)}`) + unit[1];
}

/** 'Static site' -> 'static site', but keep acronyms: 'CMS blog' stays. */
/** A gate value in its metric's format ($, %, count). */
function fmtGoal(c, v) {
  const f = c.metric ? METRIC_INFO[c.metric].fmt : 'count';
  return f === 'money' ? fmtMoney(v) : f === 'pct' ? (v * 100).toFixed(1).replace(/\.0$/, '') + '%' : fmtNum(Math.floor(v));
}
/** A rough real-time ETA: "~40s", "~6 min", "~2.5 h", "~3 days", "100+ days". */
function fmtEta(sec) {
  if (sec < 60) return `~${Math.max(5, Math.ceil(sec / 5) * 5)}s`;
  if (sec < 3600) return `~${Math.ceil(sec / 60)} min`;
  if (sec < 86400) { const h = sec / 3600; return `~${h < 10 ? +h.toFixed(1) : Math.round(h)} h`; }
  return sec < 100 * 86400 ? `~${Math.round(sec / 86400)} days` : '100+ days';
}
const GOAL_SAMPLE_GAP = 1;   // s of game time between rate samples for the next-goal ETA (task-26)
const GOAL_RATE_SPAN = 30;   // rates are measured over the last this many seconds
const GOAL_RATE_MIN = 3;     // and need at least this much history before an ETA is shown
const lowerFirst = t => /^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);

const UI = {
  el: {},
  cardsAt: 0,
  tab: UPGRADE_TABS[0].id,

  init() {
    for (const id of ['money', 'income', 'visitors', 'dropped', 'uptime', 'status', 'subs', 'load-label', 'load-text', 'load-bar', 'chips',
                      'health-text', 'health-bar', 'log', 'upgrades', 'actions', 'version', 'url-domain', 'site-name',
                      'url', 'url-lock', 'url-scheme', 'forecast', 'fc-empty', 'outage', 'goal',
                      'era', 'era-title', 'era-earns', 'era-next', 'era-rows', 'era-launch', 'era-exit', 'founder-btn']) this.el[id] = $(id);
    this.el['era-launch'].addEventListener('click', () => Feel.launched(Sim.advanceEra(), this.el.era));
    // Prestige (task-20): sell at an acquisition offer (era 6+) or the era 9 IPO
    this.el['era-exit'].addEventListener('click', () => {
      const offer = Sim.exitOffer(), b = this.el['era-exit'];
      if (!offer || !confirmTap(b, offer.kind === 'ipo' ? 'Tap again to go public' : 'Tap again to sell the company')) return;
      FounderUI.sell();
    });
    this.el['founder-btn'].addEventListener('click', () => FounderUI.show());
    this.el.chipEls = {};
    for (const r of RESOURCES) {
      const c = document.createElement('span');
      c.className = 'chip';
      this.el.chips.appendChild(c);
      this.el.chipEls[r] = c;
    }
    this.el.version.textContent = 'v' + VERSION;

    // Forecast strip: one pill per event, tap for what it does and what helps
    this.el.fcPills = {};
    for (const e of CONTENT.events) {
      const p = document.createElement('button');
      p.type = 'button'; p.className = 'fc'; p.hidden = true;
      p.addEventListener('click', () => Sim.say(this.eventInfo(e)));
      this.el.forecast.appendChild(p);
      this.el.fcPills[e.id] = p;
    }

    // Event responses: full-width buttons at the top of the action bar, shown while their event runs
    this.el.responseBtns = [];
    for (const e of CONTENT.events) for (const r of e.responses || []) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'action response'; btn.hidden = true;
      btn.innerHTML = `<div class="cd"></div><div class="a-cost"></div><div class="a-name"></div><div class="a-desc"></div>`;
      btn.querySelector('.a-name').textContent = `${e.icon || '⚠'} ${r.name}`;
      btn.addEventListener('click', () => Feel.responded(Events.respond(e.id, r.id), btn));
      this.el.actions.appendChild(btn);
      this.el.responseBtns.push({ e, r, btn, cd: btn.querySelector('.cd'), cost: btn.querySelector('.a-cost'), desc: btn.querySelector('.a-desc') });
    }

    // Action bar (task-24): cooldown taps only, the top ACTIONS_SHOWN by rank, the rest behind 'More'
    this.el.actionBtns = {};
    for (const a of TAPS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'action';
      btn.innerHTML = `<div class="cd"></div><div class="a-name"></div><div class="a-desc"></div>`;
      btn.querySelector('.a-name').textContent = a.name;
      btn.querySelector('.a-desc').textContent = a.desc;
      btn.addEventListener('click', () => { this.actionsTapAt = performance.now(); Feel.tapped(Sim.doAction(a.id), btn); });
      this.el.actions.appendChild(btn);
      this.el.actionBtns[a.id] = { btn, cd: btn.querySelector('.cd'), name: btn.querySelector('.a-name'), desc: btn.querySelector('.a-desc') };
    }
    this.el.actions.addEventListener('pointerdown', () => { this.actionsTapAt = performance.now(); });
    const bar = document.createElement('div');
    bar.className = 'a-bar';
    bar.innerHTML = '<button type="button" class="a-toggle" id="a-more"></button><button type="button" class="a-toggle" id="a-biz">⚙ Business</button>';
    this.el.actions.appendChild(bar);
    this.el.actionBar = bar;
    this.el.moreBtn = bar.querySelector('#a-more');
    this.el.bizBtn = bar.querySelector('#a-biz');
    this.el.moreBtn.addEventListener('click', () => {
      this.actionsMore = !this.actionsMore;
      this.actionsOrderAt = 0;
      this.render();
      if (!this.actionsMore) this.el.actions.scrollTop = 0;
    });
    this.el.bizBtn.addEventListener('click', () => {
      const t = $('biz-title');
      t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('business').classList.remove('flash'); void $('business').offsetWidth; $('business').classList.add('flash');
    });

    // Business panel (task-24): settings, not verbs. One card per slider with a button per step.
    this.el.bizRows = {};
    for (const a of SLIDERS) {
      const card = document.createElement('div');
      card.className = 'biz';
      card.innerHTML = '<div class="biz-head"><span class="biz-name"></span><span class="biz-desc"></span></div><div class="biz-steps"></div>';
      card.querySelector('.biz-name').textContent = a.name;
      const steps = [];
      for (let v = a.min, i = 0; v <= a.max + 1e-9; v += a.step, i++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = a.labels ? a.labels[i] : (a.max - a.min === a.step ? (v > a.min ? 'On' : 'Off') : String(v));
        const val = v;
        b.addEventListener('click', () => { if (Feel.tapped(Sim.setSlider(a.id, val), b)) this.render(); });
        card.querySelector('.biz-steps').appendChild(b);
        steps.push({ v: val, b });
      }
      $('business').appendChild(card);
      this.el.bizRows[a.id] = { card, steps, desc: card.querySelector('.biz-desc') };
    }

    this.initHosting();

    // Tab bar over the upgrade cards: a dot marks a tab with something to buy (amber: it fixes the bottleneck)
    this.el.tabBtns = {};
    this.el.tabNote = $('tab-note');
    for (const t of UPGRADE_TABS) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tab'; b.setAttribute('role', 'tab');
      b.innerHTML = '<span></span><i class="tab-dot"></i>';
      b.firstChild.textContent = t.name;
      b.addEventListener('click', () => { this.tab = t.id; this.cardsAt = 0; this.renderCards(); $('tabs').scrollIntoView({ block: 'nearest' }); });
      $('tabs').appendChild(b);
      this.el.tabBtns[t.id] = { btn: b, dot: b.querySelector('.tab-dot') };
    }

    this.el.upgradeRows = {};
    for (const d of OWNABLE) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade';
      btn.innerHTML = `<div><div class="upgrade-name"></div><div class="upgrade-effect"></div><div class="upgrade-desc"></div><div class="upgrade-status"></div><div class="tag"></div></div><div class="upgrade-cost"></div>`;
      btn.addEventListener('click', () => { if (Feel.bought(Sim.buy(d.id), btn)) this.cardsAt = 0; });
      this.el.upgrades.appendChild(btn);
      this.el.upgradeRows[d.id] = {
        btn, name: btn.querySelector('.upgrade-name'), effect: btn.querySelector('.upgrade-effect'),
        desc: btn.querySelector('.upgrade-desc'), status: btn.querySelector('.upgrade-status'), tag: btn.querySelector('.tag'), cost: btn.querySelector('.upgrade-cost'),
      };
    }
  },

  /** One card per hosting model (designdoc Module 2); renderHosting() shows the unlocked ones. */
  initHosting() {
    this.el.hostBill = $('host-bill');
    this.el.hostNext = $('host-next');
    this.el.hostCards = {};
    for (const m of HOSTING) {
      const card = document.createElement('div');
      card.className = 'host';
      card.innerHTML = '<div class="host-head"><span class="host-name"></span><span class="host-brand"></span></div>'
        + '<div class="host-trade"><b></b> · <i></i></div><div class="host-spec"></div><div class="host-status"></div><div class="host-btns"></div>';
      card.querySelector('.host-name').textContent = m.name;
      card.querySelector('.host-brand').textContent = m.brand;
      card.querySelector('.host-trade b').textContent = m.pros;
      card.querySelector('.host-trade i').textContent = m.cons;
      card.title = m.desc;
      const btns = card.querySelector('.host-btns');
      const button = (label, cls, onClick) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = cls; b.textContent = label;
        b.addEventListener('click', onClick);
        btns.appendChild(b);
        return b;
      };
      const c = { card, spec: card.querySelector('.host-spec'), status: card.querySelector('.host-status') };
      if (m.billing === 'plan') btns.remove();
      else if (m.billing === 'flat') {
        c.buy = button('', 'buy', () => Feel.ordered(Sim.orderServer(m.id), c.buy));
        if (!m.locked) c.release = button('', '', () => {
          // Owned hardware sells at a loss and rented setup fees are gone: confirm before letting a server go
          if (confirmTap(c.release, m.refund > 0 ? `Sell for ${fmtMoney(m.upfront * m.refund)}?` : 'Tap again to release')) Feel.tapped(Sim.releaseServer(m.id));
        });
      } else if (m.billing === 'ondemand') {
        c.down = button('−', 'step', () => Feel.tapped(Sim.setOnDemandCap(state.fleet.odCap - 1)));
        c.cap = document.createElement('span');
        c.cap.className = 'host-cap';
        btns.appendChild(c.cap);
        c.up = button('+', 'step', () => Feel.tapped(Sim.setOnDemandCap(state.fleet.odCap + 1)));
        c.down.setAttribute('aria-label', 'Lower the instance cap');
        c.up.setAttribute('aria-label', 'Raise the instance cap');
      } else if (m.billing === 'serverless') {
        c.toggle = button('', '', () => Feel.tapped(Sim.toggleServerless()));
      }
      $('hosting').appendChild(card);
      this.el.hostCards[m.id] = c;
    }
  },

  renderHosting() {
    const L = Sim.last, f = state.fleet, bill = L.hosting;
    const spec = c => `+${fmtNum(c.compute)} req/s, +${fmtNum(c.bandwidth)} MB/s`;
    for (const m of HOSTING) {
      const c = this.el.hostCards[m.id];
      c.card.hidden = !Sim.hostingShown(m);
      if (c.card.hidden) continue;
      let status = '', warn = false;
      if (m.billing === 'plan') {
        const plan = Sim.def(m.plan), n = Sim.lvl(m.plan);
        c.spec.textContent = `${n ? plan.tiers[n - 1].name : plan.baseName}: ${fmtNum(Sim.stat('capacity.compute'))} req/s, ${fmtNum(Sim.stat('capacity.bandwidth'))} MB/s`;
        const noisy = Events.instance('noisy');
        if (noisy?.phase === 'active') { status = `Noisy neighbour: ${Math.round(Sim.noisyFactor() * 100)}% speed for ${fmtDuration(noisy.left ?? 0)}`; warn = true; }
        else status = 'Grow it with the plan and bandwidth upgrades below';
      } else if (m.billing === 'flat') {
        const units = f.units[m.id], online = Sim.online(m.id), fixing = Sim.repairing(m.id);
        const orders = f.orders.filter(o => o.model === m.id);
        c.spec.textContent = `${spec(m.capacity)} · ${fmtMoney(m.running)}/s each` + (m.power ? ` · ${fmtNum(m.power)} MW each` : '');
        const parts = [`${online} online`];
        if (m.power && online && Sim.powerShare() < 0.999) { parts.push(`power for ${Math.round(Sim.powerShare() * 100)}%`); warn = true; }
        if (m.upStat && Sim.upOf(m) < 1) { parts.push(`provider outage: ${Math.round(Sim.upOf(m) * 100)}% up`); warn = true; }
        if (orders.length) parts.push(`${orders.length} arriving, next in ${fmtDuration(Math.min(...orders.map(o => o.remaining)) + 0.999)}`);
        if (fixing) { parts.push(`${fixing} in repair`); warn = true; }
        if (units) parts.push(`${fmtMoney(units * m.running)}/s`);
        if (m.locked && units) parts.push('locked in');
        status = parts.join(' · ');
        const delay = Array.isArray(m.delay) ? fmtSpan(m.delay[0], m.delay[1]) : m.delay > 0 ? fmtSpan(m.delay, m.delay) : 'now';
        c.buy.textContent = m.upfront > 0 ? `${m.refund > 0 ? 'Buy' : 'Order'} · ${fmtMoney(m.upfront)} · ${delay}` : `Rent · ${delay}`;
        c.buy.disabled = m.era > state.era || state.money < m.upfront;
        if (c.release && !c.release.dataset.armed) {
          c.release.textContent = m.refund > 0 ? 'Sell one' : orders.length ? 'Cancel one' : 'Release one';
          c.release.disabled = !Sim.canRelease(m.id);
        }
      } else if (m.billing === 'ondemand') {
        const booting = f.odBooting.length;
        c.spec.textContent = `${spec(m.capacity)} per instance · ${fmtMoney(Sim.odRunning(m))}/s each while running · starts in ${fmtDuration(Math.ceil(Sim.odSpinUp(m)))}`;
        const unmet = Sim.hostingUnmet(m);
        status = f.odCap ? `${f.odActive} running${booting ? `, ${booting} starting` : ''} · ${fmtMoney(bill?.ondemand || 0)}/s`
          : unmet ? `Needs a ${Sim.def(unmet.upgrade)?.name.toLowerCase() || unmet.metric || unmet.stat} first` : 'Off: raise the cap to autoscale';
        warn = f.odCap > 0 && f.odActive + booting >= f.odCap && (L.load || 0) > Sim.stat('latency.slowAt');
        if (warn) status += ' · at the cap';
        if (f.odCap && Sim.upOf(m) < 1) { status += ` · provider outage: ${Math.round(Sim.upOf(m) * 100)}% up`; warn = true; }
        c.cap.textContent = `Cap ${f.odCap}`;
        c.down.disabled = f.odCap <= 0;
        c.up.disabled = m.era > state.era || !!unmet;
      } else if (m.billing === 'serverless') {
        c.spec.textContent = `${fmtMoney(m.perRequest)} per request · cold starts lose ${Math.round(m.coldBounce * 100)}% of its visitors`;
        status = f.serverless
          ? `${fmtNum(bill?.slRequests || 0)} req/s (${Math.round((L.cap?.slShare || 0) * 100)}%) · ${fmtMoney(bill?.serverless || 0)}/s`
          : 'Off';
        c.toggle.textContent = f.serverless ? 'On: tap to turn off' : 'Turn on';
        c.toggle.classList.toggle('on', f.serverless);
        c.toggle.disabled = !f.serverless && m.era > state.era;
      }
      c.status.textContent = status;
      c.status.className = 'host-status' + (warn ? ' warn' : '');
      c.card.classList.toggle('alert', warn);
    }
    const total = bill?.total || 0;
    this.el.hostBill.textContent = total > 0 ? `${fmtMoney(total)}/s` : '';
    this.el.hostBill.className = f.spiking ? 'bad' : '';
    const next = HOSTING.find(m => !Sim.hostingShown(m));
    this.el.hostNext.textContent = next ? `Next: ${next.name} (${lowerFirst(next.desc)}) in era ${next.era}` : '';
  },

  /** Show the run's name, domain and niche wording. Call after setup, load, import or reset. */
  applyStartup() {
    const st = state.startup;
    this.el['url-domain'].textContent = st ? st.domain : 'yoursite.com';
    this.el['site-name'].textContent = st ? st.name : '';
    document.title = st ? `${st.name} · Uptime Tycoon` : 'Uptime Tycoon';
    for (const a of TAPS) this.el.actionBtns[a.id].name.textContent = Sim.tapName(a);
  },

  /** Build the gate rows for the current era (once per era; render() only updates them). */
  buildEraRows(g, rows = g ? g.rows : Sim.goalRows()) {
    const box = this.el['era-rows'];
    box.textContent = '';
    this.el.gateRows = [];
    const add = () => {
      const row = document.createElement('div');
      row.className = 'gate-row';
      row.innerHTML = '<div class="meter-row"><span></span><span></span></div><div class="bar"><div></div></div>';
      box.appendChild(row);
      const [label, value] = row.querySelectorAll('.meter-row span');
      const r = { row, label, value, bar: row.querySelector('.bar > div') };
      this.el.gateRows.push(r);
      return r;
    };
    for (const { c, holdFor } of rows) {
      const info = c.metric ? METRIC_INFO[c.metric] : { label: c.stat, fmt: 'count', measured: true };
      add().label.textContent = info.label[0].toUpperCase() + info.label.slice(1) + (c.for ? ` for ${fmtDuration(holdFor)}` : '')
        + (info.measured ? '' : ' (coming soon)');
    }
    if (g) add().label.textContent = `Launch cost`;
    this.el.eraShown = state.era;
    this.el.eraHold = Sim.stat('gate.holdMult');
  },

  /** Goal rows' rate of change per game second, from samples over the last GOAL_RATE_SPAN s (null until there is history). */
  goalRates(rows) {
    const t = state.simTime, vals = rows.map(r => r.value);
    let s = this.goalSamples;
    // a new era, a load or a reset: start over
    if (!s || s.era !== state.era || s.n !== rows.length || (s.list.length && t < s.list[s.list.length - 1].t)) {
      s = this.goalSamples = { era: state.era, n: rows.length, list: [] };
    }
    const list = s.list;
    if (!list.length || t - list[list.length - 1].t >= GOAL_SAMPLE_GAP) list.push({ t, vals });
    while (list.length > 2 && t - list[1].t >= GOAL_RATE_SPAN) list.shift();
    const old = list[0], dt = t - old.t;
    return vals.map((v, i) => dt >= GOAL_RATE_MIN ? (v - old.vals[i]) / dt : null);
  },

  /** The one-line next goal under the status bar (task-26): the gate row that will take longest, with an ETA. */
  renderGoal(g, rows) {
    const el = this.el.goal, rates = this.goalRates(rows);
    // each unmet row: its progress text, ratio, and game seconds left (Infinity = not moving, null = no rate yet)
    const left = [];
    rows.forEach((r, i) => {
      if (r.met) return;
      const info = r.c.metric ? METRIC_INFO[r.c.metric] : { label: r.c.stat };
      let eta = null;
      if (r.value >= r.target) eta = 0;
      else if (rates[i] != null) eta = rates[i] > 0 ? (r.target - r.value) / rates[i] : Infinity;
      if (r.c.for && eta != null) eta += r.holdFor - Math.min(r.held, r.holdFor);
      const text = r.value >= r.target && r.c.for
        ? `${info.label} held ${fmtDuration(Math.min(r.held, r.holdFor))} / ${fmtDuration(r.holdFor)}`
        : `${info.label} ${fmtGoal(r.c, r.value)} / ${fmtGoal(r.c, r.target)}`;
      left.push({ text, eta, ratio: r.target > 0 ? r.value / r.target : 1 });
    });
    if (g && !g.affordable) {
      const inc = Sim.last.income;
      left.push({ text: `launch cost ${fmtMoney(state.money)} / ${fmtMoney(g.cost)}`,
                  eta: inc > 0 ? (g.cost - state.money) / inc : Infinity, ratio: state.money / g.cost });
    }
    const head = g ? `Next: ${g.next.name}` : 'Goal: IPO';
    let text, cls = '';
    if (!left.length) { text = g ? `${head} · ready to launch!` : `${head} · ready to go public!`; cls = 'good'; }
    else {
      // the binding row: longest ETA; rows with no rate yet count as longest, then the least progress
      const key = x => x.eta == null ? Infinity : x.eta;
      const b = left.reduce((a, x) => key(x) > key(a) || (key(x) === key(a) && x.ratio < a.ratio) ? x : a);
      const anyUnknown = left.some(x => x.eta == null);
      text = `${head} · ${b.text[0].toUpperCase()}${b.text.slice(1)}`;
      if (b.eta === Infinity) { text += ' · not growing'; cls = 'warn'; }
      else if (!anyUnknown) text += ' · ' + (b.eta < 1 ? 'almost' : fmtEta(b.eta / Sim.speed));
    }
    if (el.textContent !== text) el.textContent = text;
    el.className = 'goal' + (cls ? ' ' + cls : '');
  },

  renderEra() {
    const era = Sim.era(state.era), g = Sim.gate(), rows = g ? g.rows : Sim.goalRows();
    if (this.el.eraShown !== state.era || this.el.eraHold !== Sim.stat('gate.holdMult')) this.buildEraRows(g, rows);
    this.el['era-title'].textContent = `Era ${era.id}/${CONTENT.eras.length} · ${era.name}`;
    this.el['era-earns'].textContent = Sim.streams().map(m => m.name).join(' + ');
    const offer = Sim.exitOffer();
    this.el.era.classList.toggle('ready', !!g?.canLaunch || offer?.kind === 'ipo');
    this.el['era-launch'].hidden = !g;
    const x = this.el['era-exit'];
    x.hidden = !offer;
    if (offer && !x.dataset.armed) {
      x.textContent = offer.kind === 'ipo' ? `🔔 Go public (IPO) · +${offer.fx} FX` : `Accept an acquisition offer · +${offer.fx} FX`;
      x.classList.toggle('ipo', offer.kind === 'ipo');
    }
    this.el['founder-btn'].hidden = !(state.founder.runs > 0 || state.founder.earned > 0);
    this.el['era-next'].textContent = g ? `Next: ${g.next.name}, ${lowerFirst(g.next.business)}`
      : `${era.business}. The final era: reach the goal to go public (IPO), sell, and start again with Founder Experience.`;
    const fmt = fmtGoal;
    this.renderGoal(g, rows);
    const show = (r, ratio, met, text) => {
      r.value.textContent = text;
      r.bar.style.width = Math.min(100, Math.max(0, ratio) * 100) + '%';
      r.bar.style.background = met ? 'var(--good)' : 'var(--info)';
      r.row.classList.toggle('met', met);
    };
    rows.forEach((row, i) => {
      let text = `${fmt(row.c, row.value)} / ${fmt(row.c, row.target)}`;
      let ratio = row.target > 0 ? row.value / row.target : 1;
      if (row.c.for) { text += ` · held ${fmtDuration(Math.min(row.held, row.holdFor))}`; ratio = Math.min(ratio, row.held / row.holdFor); }
      show(this.el.gateRows[i], ratio, row.met, (row.met ? '✓ ' : '') + text);
    });
    if (!g) return;
    show(this.el.gateRows[g.rows.length], state.money / g.cost, g.affordable,
      (g.affordable ? '✓ ' : '') + `${fmtMoney(state.money)} / ${fmtMoney(g.cost)}`);
    const b = this.el['era-launch'];
    b.disabled = !g.canLaunch;
    b.textContent = g.canLaunch ? `Launch ${g.next.name} · ${fmtMoney(g.cost)}` : g.ready ? `Save up ${fmtMoney(g.cost)} to launch` : `Reach the goals to launch ${g.next.name}`;
  },

  render() {
    const L = Sim.last;
    if (L.demand == null) return;

    this.el.money.textContent = fmtMoney(state.money);
    this.el.income.textContent = fmtMoney(L.income) + '/s';
    this.el.income.className = 'stat-label ' + (L.income < 0 ? 'bad' : 'good');
    this.el.visitors.textContent = fmtNum(L.served) + '/s';
    const lost = L.dropped + L.bounced;
    this.el.dropped.textContent = lost > 0.05 ? `${fmtNum(lost)}/s lost` : '';
    this.el.dropped.className = 'stat-label bad';
    this.el.uptime.textContent = fmtPct(state.uptime);
    this.el.uptime.className = 'stat-value ' + (state.uptime >= 0.999 ? 'good' : state.uptime >= 0.99 ? 'warn' : 'bad');
    const debt = state.techDebt >= 0.01 ? ` · tech debt +${Math.round(state.techDebt * 100)}% req` : '';
    // Later eras: the customers who stay (sellers, customers, merchants) and MRR, and any attack traffic
    const stocks = STOCKS.filter(k => Sim.stockActive(k)).map(k => `${fmtNum(Math.floor(state.stocks[k]))} ${CONTENT.stocks[k].name}`);
    const mrr = Sim.streams().some(m => m.stock) ? ` · MRR ${fmtMoney(Sim.mrr())}` : '';
    const junk = L.junk > 0.05 ? ` · ⚠ ${fmtNum(L.junk)}/s attack traffic` : '';
    const who = stocks.length ? stocks.join(' · ') : `${fmtNum(Math.floor(state.subscribers))} subs · ${fmtNum(state.posts)} ${Sim.niche().post}s`;
    this.el.subs.textContent = `${who}${mrr} · rep ${Math.round(state.reputation * 100)}%${debt}${junk}`;
    this.renderOutage();

    // Status: Healthy / Slow / Down (designdoc Module 7)
    const slowAt = Sim.stat('latency.slowAt');
    let status = 'Healthy', cls = 'good';
    if (L.down) { status = 'Down'; cls = 'bad'; }
    else if (L.load > slowAt || state.health < 40) { status = 'Slow'; cls = L.load > 1 ? 'bad' : 'warn'; }
    this.el.status.textContent = status;
    this.el.status.className = 'stat-value ' + cls;

    // Bottleneck indicator: the busiest resource's load, plus a chip per resource
    const loadPct = isFinite(L.topLoad) ? L.topLoad * 100 : 100;
    const loadCls = v => v > 1 ? 'bad' : v > slowAt ? 'warn' : 'good';
    this.el['load-label'].innerHTML = '';
    this.el['load-label'].append('Bottleneck: ');
    const bn = document.createElement('b');
    bn.textContent = RESOURCE_NAMES[L.bottleneck] || 'Server';
    this.el['load-label'].appendChild(bn);
    for (const r of RESOURCES) {
      const c = this.el.chipEls[r], v = L.loads[r];
      c.hidden = !Sim.resourceActive(r);
      c.textContent = `${CONTENT.resources[r].short || RESOURCE_NAMES[r]} ${isFinite(v) ? Math.round(v * 100) + '%' : '∞'}`;
      c.className = 'chip' + (r === L.bottleneck ? ' top ' + loadCls(v) : '');
    }
    let detail;
    const res = CONTENT.resources[L.bottleneck], checkout = !!res?.caps;
    if (L.bottleneck === 'storage') detail = `${Sim.storageUsed().toFixed(2)} / ${fmtNum(Sim.stat('capacity.storage'))} GB`;
    else if (checkout) {
      // Orders (checkout writes) or bookings (the queue): how many try, how many the resource can take, how many fail
      const c = L.capped?.[L.bottleneck] || { tried: 0, failed: 0 }, what = CONTENT.revenueModels[res.caps].counts || 'conversions';
      detail = `${fmtNum(c.tried)} / ${fmtNum(L.topLoad > 0 ? c.tried / L.topLoad : Infinity)} ${what}/s`;
      if (c.failed > 0.005) detail += ` · ${fmtNum(c.failed)}/s failing`;
    } else if (res?.fleet) {
      detail = `${fmtNum(Sim.powerDraw())} / ${fmtNum(Sim.stat('capacity.' + L.bottleneck))} ${CONTENT.stats['capacity.' + L.bottleneck].unit}`;
    } else {
      const lv = L.loads[L.bottleneck];
      detail = `${fmtNum(L.visitors)} / ${fmtNum(lv > 0 ? L.visitors / lv : Infinity)} visitors/s`;
    }
    if (!checkout && !res?.fleet && L.load > Sim.stat('latency.slowAt') && isFinite(L.latency)) detail += ` · ${Math.round(L.latency)} ms`;
    this.el['load-text'].textContent = L.down || !isFinite(L.topLoad) ? 'offline' : `${Math.round(loadPct)}%  (${detail})`;
    this.el['load-bar'].style.width = Math.min(100, loadPct) + '%';
    this.el['load-bar'].style.background = loadPct > 100 ? 'var(--bad)' : loadPct > 70 ? 'var(--warn)' : 'var(--good)';
    this.el['health-text'].textContent = Math.ceil(state.health) + '%';
    this.el['health-bar'].style.width = state.health + '%';
    this.el['health-bar'].style.background = state.health < 25 ? 'var(--bad)' : state.health < 50 ? 'var(--warn)' : 'var(--good)';

    this.el.log.textContent = Sim.messages[Sim.messages.length - 1] || `${state.startup?.name || 'Your blog'} is live. Grow it!`;

    this.renderSecure();
    this.renderForecast();
    this.renderResponses();

    this.renderActions();
    this.renderBusiness();

    this.renderEra();
    this.renderHosting();

    // Upgrade cards: refreshed a few times a second (each one previews its purchase), and right after a buy
    const now = performance.now();
    const affordChanged = OWNABLE.some(d => this.el.upgradeRows[d.id].btn.disabled !== this.cardDisabled(d));
    if (affordChanged || !(now - this.cardsAt < CARD_REFRESH_MS)) { this.cardsAt = now; this.renderCards(); }
  },

  /** Outage banner: the two crash stages (grace period, then customers leaving). */
  renderOutage() {
    const o = state.outage, box = this.el.outage;
    box.hidden = !o;
    if (!o) return;
    const left = Sim.graceLeft();
    let text = `🔴 Down ${fmtDuration(o.t)}: ${o.cause}. ${Sim.crashFix()}! `;
    if (left > 0) text += `Income paused, reputation draining. Customers leave in ${fmtDuration(Math.ceil(left))}.`;
    else {
      const maxLoss = Sim.stat('crash.maxLoss'), lostPct = Math.round((1 - o.kept) * 100);
      text += `Customers leaving: ${lostPct}% gone` + (Sim.lostText(o) ? ` (${Sim.lostText(o)})` : '')
        + (o.kept <= 1 - maxLoss + 1e-9 ? `, the most one outage can take.` : `, up to ${Math.round(maxLoss * 100)}%.`);
    }
    if (box.textContent !== text) box.textContent = text;
    box.classList.toggle('churning', !(left > 0));
  },

  /** Address bar: http:// with no SSL, 🔒 https:// with it, a red warning while it is expired. */
  renderSecure() {
    const has = Sim.lvl('ssl') > 0, ok = Sim.stat('site.secure') > 0;
    this.el['url-lock'].textContent = !ok ? '⚠️' : has ? '🔒' : 'ⓘ';
    this.el['url-scheme'].textContent = has || !ok ? 'https://' : 'http://';
    this.el.url.classList.toggle('insecure', !ok);
  },

  /** One line on an event: what it does and which upgrades help. */
  eventInfo(e) {
    const helps = (e.preparedBy || []).map(p => p.hint || Sim.def(p.upgrade).name);
    return `${e.icon || '⚠'} ${e.name}: ${e.desc}.${helps.length ? ' Helps: ' + helps.join(', ') + '.' : ''}`;
  },

  renderForecast() {
    const list = Events.forecast();
    const shown = new Set();
    list.forEach((f, i) => {
      const p = this.el.fcPills[f.e.id];
      shown.add(f.e.id);
      const name = `${f.e.icon || '⚠'} ${f.e.name}`;
      let text, cls = '';
      if (f.kind === 'active') { text = f.left == null ? `${name} · fix it!` : `${name} · ${fmtDuration(Math.ceil(f.left))} left`; cls = f.e.friendly ? 'good' : 'bad'; }
      else if (f.kind === 'warning') { text = `${name} in ${fmtDuration(Math.ceil(f.left))}`; cls = 'warn incoming'; }
      else if (f.kind === 'meter') { text = `${name} ${Math.floor(f.value * 100)}%${isFinite(f.eta) ? ' · ~' + fmtDuration(f.eta) : ''}`; cls = 'warn'; }
      else { text = `${name} in ${fmtDuration(Math.ceil(f.left))}`; cls = f.soon ? 'warn' : ''; }
      if (p.textContent !== text) p.textContent = text;
      p.className = 'fc ' + cls;
      p.style.order = i;
      p.hidden = false;
    });
    for (const id in this.el.fcPills) if (!shown.has(id)) this.el.fcPills[id].hidden = true;
    this.el['fc-empty'].hidden = list.length > 0;
  },

  renderResponses() {
    for (const x of this.el.responseBtns) {
      const inst = Events.instance(x.e.id);
      const when = x.r.when || 'active';
      x.btn.hidden = !inst || (when !== 'both' && when !== inst.phase);
      if (x.btn.hidden) continue;
      const st = Events.responseState(x.e, x.r);
      x.btn.disabled = !st.ok;
      x.btn.classList.toggle('warning', inst.phase === 'warning');
      x.cost.textContent = st.label;
      const timing = inst.phase === 'warning' ? `hits in ${fmtDuration(Math.ceil(inst.left))}`
                   : inst.left == null ? 'until fixed' : `${fmtDuration(Math.ceil(inst.left))} left`;
      x.desc.textContent = `${x.e.name} · ${timing}${x.r.desc ? ' · ' + x.r.desc : ''}`;
      const cd = state.eventCooldowns[x.r.id] || 0;
      x.cd.style.width = x.r.cooldown ? Math.min(100, cd / x.r.cooldown * 100) + '%' : '0';
    }
  },

  /**
   * Action bar (task-24): cooldown taps, at most ACTIONS_SHOWN unless 'More' is open. Rank: a health tap the site
   * needs now, then ready taps, then ones cooling down or running, then ones staff already do (collapsed to a
   * 'staff ✓' line); ties go to the newest era's taps, then content order. The order holds still for a moment
   * after a touch so a button never moves under the thumb.
   */
  renderActions() {
    const shown = [];
    for (const a of TAPS) {
      const r = this.el.actionBtns[a.id];
      // A timed tap that staff keep running leaves the bar: nothing left to tap (the Team card says so)
      const avail = Sim.available(a) && !Sim.alwaysOn(a);
      if (!avail) { r.btn.hidden = true; continue; }
      const cd = state.cooldowns[a.id];
      const full = Sim.cooldownOf(a);
      r.cd.style.width = full ? Math.min(100, cd / full * 100) + '%' : '0';
      r.btn.disabled = cd > 0;
      r.btn.style.opacity = cd > 0 ? 0.6 : 1;
      const burst = a.onTap.find(op => op.op === 'burst');
      const heals = a.onTap.some(op => op.op === 'gain' && op.target === 'health');
      if (a.onTap.some(op => op.op === 'gain' && op.target === 'posts')) r.desc.textContent = `+${fmtNum(this.perPost())} visitors/s, for good`;
      if (heals) r.btn.classList.toggle('urgent', state.health < 25);
      if (burst) {
        const needs = burst.needs && burst.needs.subscribers && state.subscribers < burst.needs.subscribers;
        r.desc.textContent = needs ? 'Needs subscribers' : `+${fmtNum(Sim.burstSize(burst))} visitors/s for ${burst.duration}s`;
      }
      const left = a.onTap.some(op => op.op === 'mod') ? Sim.modLeft(a.id) : 0;
      if (a.onTap.some(op => op.op === 'mod')) {
        r.btn.classList.toggle('on', left > 0);
        r.desc.textContent = left > 0 ? `Running · ${Math.ceil(left)}s left` : a.desc;
      }
      const auto = Sim.autoRate(a);
      r.btn.classList.toggle('staffed', auto > 0);
      if (auto > 0) r.desc.textContent = `staff ✓ ${fmtNum(auto * 60)}/min`;
      const rank = heals && state.health < ACTION_HEAL_AT ? 0 : auto > 0 ? 3 : cd > 0 || left > 0 ? 2 : 1;
      shown.push({ a, r, rank });
    }

    // Re-rank only while the thumb is away from the bar (and at most a few times a second)
    const now = performance.now();
    if (!this.actionsOrder || (now - (this.actionsTapAt || -Infinity) > ACTION_HOLD_MS && now - (this.actionsOrderAt || 0) > ACTION_ORDER_MS)
        || shown.length !== this.actionsOrder.length || shown.some(x => !this.actionsOrder.includes(x.a.id))) {
      shown.sort((x, y) => x.rank - y.rank || y.a.era - x.a.era || TAPS.indexOf(x.a) - TAPS.indexOf(y.a));
      this.actionsOrder = shown.map(x => x.a.id);
      this.actionsOrderAt = now;
    }
    const pos = Object.fromEntries(this.actionsOrder.map((id, i) => [id, i]));
    const extra = Math.max(0, shown.length - ACTIONS_SHOWN);
    for (const x of shown) {
      const i = pos[x.a.id] ?? 0;
      x.r.btn.style.order = i;
      x.r.btn.hidden = !this.actionsMore && i >= ACTIONS_SHOWN;
    }
    if (!extra) this.actionsMore = false;
    const visible = this.actionsMore ? shown.length : Math.min(shown.length, ACTIONS_SHOWN);
    // Two to a row while few levers; three when five or more
    this.el.actions.classList.toggle('dense', visible > 4);
    this.el.actions.classList.toggle('expanded', !!this.actionsMore);

    const anyBiz = SLIDERS.some(a => Sim.available(a));
    this.el.moreBtn.hidden = !extra;
    const label = this.actionsMore ? 'Less ▴' : `More ▾ (${extra})`;
    if (this.el.moreBtn.textContent !== label) this.el.moreBtn.textContent = label;
    // A dot when a hidden tap is ready
    const readyHidden = !this.actionsMore && shown.some(x => x.r.btn.hidden && x.rank <= 1);
    this.el.moreBtn.classList.toggle('ready', readyHidden);
    this.el.bizBtn.hidden = !anyBiz;
    this.el.actionBar.hidden = !extra && !anyBiz;
  },

  /** Business panel: each setting's steps, its current numbers, and paid-ads cost and visitors. */
  renderBusiness() {
    let any = false;
    for (const a of SLIDERS) {
      const row = this.el.bizRows[a.id];
      row.card.hidden = !Sim.available(a);
      if (row.card.hidden) continue;
      any = true;
      const v = state.sliders[a.id];
      for (const s of row.steps) s.b.classList.toggle('on', Math.abs(s.v - v) < 1e-9);
      row.card.classList.toggle('on', v !== (a.start ?? a.min));
      let text;
      if (a.costPerSec > 0) {
        const paidAtMax = Sim.withSlider(a.id, a.max, () => Sim.stat('traffic.paid'));
        const costAtMax = Sim.withSlider(a.id, a.max, () => Sim.sliderCost(a));
        text = v > a.min
          ? `-${fmtMoney(Sim.sliderCost(a))}/s, +${fmtNum(Sim.stat('traffic.paid'))} visitors/s`
          : `${fmtMoney(costAtMax)}/s for +${fmtNum(paidAtMax)} visitors/s`;
      } else {
        const fmt = k => {
          const u = CONTENT.stats[k].unit, x = Sim.stat(k);
          return u === '$' ? fmtMoney(x) : u === 'share' ? `${+(x * 100).toPrecision(2)}%` : fmtNum(x);
        };
        text = a.show ? a.show.map(sh => `${fmt(sh.stat)} ${sh.label}`).join(' · ') : a.desc;
      }
      if (row.desc.textContent !== text) row.desc.textContent = text;
    }
    $('business').hidden = !any;
    $('biz-title').hidden = !any;
  },

  /** Visitors/s one more post brings in right now: search + backlinks, after reputation and spikes. */
  perPost() {
    const rep = Sim.reputationMult() * Sim.stat('traffic.spike');
    const w = Math.pow(state.posts + 1, Sim.stat('traffic.postPower')) - Sim.postWeight(); // posts have diminishing returns
    return (Sim.stat('traffic.perPost') * Sim.stat('traffic.organicMult') * state.audience
      + Sim.stat('traffic.referralPerPost') * Sim.stat('traffic.referralMult')) * w * rep;
  },

  /**
   * Open a traffic-map component's upgrades: switch to the tab of its most useful row (buyable first,
   * then the next one still to get) and scroll to it. Servers open the hosting cards once there are any to run.
   */
  openUpgrades(node) {
    let target = null;
    if (node.hosting && FLEET.some(m => Sim.hostingShown(m))) {
      const cards = HOSTING.filter(m => Sim.hostingShown(m)).map(m => this.el.hostCards[m.id].card);
      target = cards[cards.length - 1];
    } else {
      const rows = node.ups.map(id => Sim.def(id)).filter(d => d && Sim.available(d) && this.el.upgradeRows[d.id]);
      const d = rows.find(x => !this.cardDisabled(x)) || rows.find(x => !Sim.maxed(x.id) && !Sim.lockedUntil(x)) || rows[0];
      if (!d) return false;
      this.tab = tabOf(d); this.cardsAt = 0; this.renderCards();
      target = this.el.upgradeRows[d.id].btn;
    }
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    clearTimeout(this.flashTimer);
    this.flashed?.classList.remove('flash');
    void target.offsetWidth; // restart the animation on a second tap
    target.classList.add('flash');
    this.flashed = target;
    this.flashTimer = setTimeout(() => target.classList.remove('flash'), 1600);
    return true;
  },

  cardDisabled(d) { return Sim.maxed(d.id) || !!Sim.lockedUntil(d) || !!Sim.unmet(d) || state.money < Sim.upgradeCost(d.id); },

  /** What is holding the site back: the busiest resource once it's slowing visitors, or health when it's low. */
  currentBottleneck() {
    const L = Sim.last;
    if (L.topLoad > Sim.stat('latency.slowAt')) return L.bottleneck;
    if (state.health < 40) return 'health';
    return null;
  },

  /** What a hire is doing now, e.g. 'Now: write a post 4/min' (empty when not hired or not a hire). */
  staffStatus(d) {
    if (d.cat !== 'team' || !Sim.lvl(d.id)) return '';
    const parts = [];
    for (const m of d.effects || []) {
      if (m.stat.startsWith('auto.')) {
        const a = Sim.action(m.stat.slice(5));
        parts.push(Sim.alwaysOn(a) ? `${Sim.tapName(a).toLowerCase()} always on` : `${Sim.tapName(a).toLowerCase()} ${fmtNum(Sim.autoRate(a) * 60)}/min`);
      } else if (m.stat === 'staff.small' || m.stat === 'staff.big') {
        parts.push(`on call for ${m.stat.slice(6)} incidents, answers in ${fmtDuration(Math.ceil(Sim.stat('staff.respondDelay')))}`);
      } else if (m.stat.startsWith('staff.levels.')) {
        const cat = m.stat.slice('staff.levels.'.length), t = Sim.staffTarget(cat);
        parts.push(t ? `${t.name} Lv ${Sim.lvl(t.id) + 1} in ${fmtDuration(Sim.staffEta(cat))}` : `no ${cat} upgrade to level`);
      }
    }
    return parts.length ? 'Now: ' + parts.join(' · ') : '';
  },

  renderCards() {
    const bottleneck = this.currentBottleneck();
    const tabs = Object.fromEntries(UPGRADE_TABS.map(t => [t.id, { shown: false, buy: false, fix: false }]));
    for (const d of OWNABLE) {
      const r = this.el.upgradeRows[d.id];
      const tab = tabs[tabOf(d)];
      if (!Sim.available(d)) { r.btn.hidden = true; continue; }
      tab.shown = true;
      r.btn.hidden = tabOf(d) !== this.tab;
      const n = Sim.lvl(d.id), max = Sim.maxLevel(d);
      const maxed = Sim.maxed(d.id);
      const lockedEra = Sim.lockedUntil(d);
      const cost = Sim.upgradeCost(d.id);
      const next = Sim.nextTier(d);
      let name, desc;
      if (d.tiers) {
        name = `${d.name}: ${n ? d.tiers[n - 1].name : (d.baseName || 'None')}`;
        desc = next ? `Next: ${next.name}` : 'Top tier';
        // The preview shows numbers only: say what else the next tier does (e.g. less damage from data loss)
        if (next && !Sim.maxed(d.id) && Effects.preview(d)?.lines.length) desc += `: ${next.desc}`;
      } else if (d.kind === 'oneoff') {
        name = d.name + (n ? ' ✓' : '');
        const owned = Sim.rivals(d).find(x => Sim.lvl(x.id) > 0);
        desc = owned && !n ? `Replaces ${owned.name}. ${d.desc}` : d.desc;
      } else {
        name = `${d.name} (Lv ${n}${isFinite(max) ? '/' + max : ''})`;
        const ms = Sim.nextMilestone(d);
        desc = ms ? `${d.desc} · x${CONTENT.progression.milestoneMult} at Lv ${ms}` : d.desc;
      }
      const p = maxed ? null : Effects.preview(d);
      let effect = '';
      if (p) {
        // No number to show: a tier names its effect here; a plain row's desc already says it below
        const parts = p.lines.length ? p.lines.slice() : next ? [next.desc] : [];
        if (p.upkeep > 1e-9) parts.push(`${fmtMoney(p.upkeep)}/s upkeep`);
        effect = parts.join(' · ');
      }
      r.name.textContent = name;
      r.effect.textContent = effect;
      r.effect.hidden = !effect;
      r.desc.textContent = desc;
      r.desc.hidden = !desc || desc === effect;
      const fixes = !lockedEra && bottleneck != null && !!p && p.fixes.has(bottleneck);
      r.tag.textContent = fixes ? `Fixes your bottleneck (${RESOURCE_NAMES[bottleneck].toLowerCase()})` : '';
      r.tag.hidden = !fixes;
      r.btn.classList.toggle('fixes', fixes);
      const unmet = Sim.unmet(d);
      r.cost.textContent = maxed ? (d.kind === 'oneoff' ? 'OWNED' : 'MAX') : lockedEra ? `Era ${lockedEra}`
        : unmet ? `Needs ${unmet.upgrade ? Sim.def(unmet.upgrade).name : unmet.metric || unmet.stat}` : fmtMoney(cost);
      r.btn.disabled = this.cardDisabled(d);
      const status = this.staffStatus(d);
      r.status.textContent = status;
      r.status.hidden = !status;
      if (!r.btn.disabled) { tab.buy = true; if (fixes) tab.fix = true; }
    }
    for (const t of UPGRADE_TABS) {
      const b = this.el.tabBtns[t.id], s = tabs[t.id];
      b.btn.hidden = !s.shown;
      b.btn.classList.toggle('on', t.id === this.tab);
      b.btn.setAttribute('aria-selected', t.id === this.tab);
      b.dot.hidden = !s.buy || t.id === this.tab;
      b.dot.classList.toggle('fix', s.fix);
    }
    const note = UPGRADE_TABS.find(t => t.id === this.tab).note;
    this.el.tabNote.textContent = note || '';
    this.el.tabNote.hidden = !note;
  },
};
