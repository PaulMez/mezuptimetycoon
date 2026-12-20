'use strict';

/* ============================================================
   UI — reads state, forwards input to Sim
   ============================================================ */
const $ = id => document.getElementById(id);

const RESOURCE_NAMES = { bandwidth: 'Bandwidth', compute: 'Compute', storage: 'Storage', health: 'Health' };

/** Resources a row's next purchase improves: raises capacity.X, lowers perVisitor.X, slows health decay. */
function resourcesFixedBy(d) {
  const t = Sim.nextTier(d);
  const effects = t ? t.effects : (d.effects || []);
  const out = new Set();
  for (const m of effects) {
    const up = m.op === 'mult' ? m.value > 1 : m.value > 0;
    const [group, name] = m.stat.split('.');
    if (group === 'capacity' && up) out.add(name);
    if (group === 'perVisitor' && !up) out.add(name);
    if (group === 'storage' && !up) out.add('storage');
    if (m.stat === 'health.decay' && !up) out.add('health');
  }
  return out;
}

/** 'Static site' -> 'static site', but keep acronyms: 'CMS blog' stays. */
const lowerFirst = t => /^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);

const UI = {
  el: {},

  init() {
    for (const id of ['money', 'income', 'visitors', 'dropped', 'status', 'subs', 'load-label', 'load-text', 'load-bar',
                      'health-text', 'health-bar', 'log', 'upgrades', 'actions', 'version', 'url-domain', 'site-name',
                      'era', 'era-title', 'era-earns', 'era-next', 'era-rows', 'era-launch']) this.el[id] = $(id);
    this.el['era-launch'].addEventListener('click', () => Sim.advanceEra());
    this.el.version.textContent = 'v' + VERSION;

    this.el.actionBtns = {};
    for (const a of CONTENT.upgrades) {
      if (a.kind !== 'tap' && a.kind !== 'slider') continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'action';
      btn.innerHTML = `<div class="cd"></div><div class="a-name"></div><div class="a-desc"></div>`;
      btn.querySelector('.a-name').textContent = a.name;
      btn.querySelector('.a-desc').textContent = a.desc;
      btn.addEventListener('click', () => Sim.doAction(a.id));
      this.el.actions.appendChild(btn);
      this.el.actionBtns[a.id] = { btn, cd: btn.querySelector('.cd'), name: btn.querySelector('.a-name'), desc: btn.querySelector('.a-desc') };
    }

    this.el.upgradeRows = {};
    for (const d of OWNABLE) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'upgrade';
      btn.innerHTML = `<div><div class="upgrade-name"></div><div class="upgrade-effect"></div></div><div class="upgrade-cost"></div>`;
      btn.addEventListener('click', () => Sim.buy(d.id));
      this.el.upgrades.appendChild(btn);
      this.el.upgradeRows[d.id] = {
        btn, name: btn.querySelector('.upgrade-name'),
        effect: btn.querySelector('.upgrade-effect'), cost: btn.querySelector('.upgrade-cost'),
      };
    }
  },

  /** Show the run's name, domain and niche wording. Call after setup, load, import or reset. */
  applyStartup() {
    const st = state.startup;
    this.el['url-domain'].textContent = st ? st.domain : 'yoursite.com';
    this.el['site-name'].textContent = st ? st.name : '';
    document.title = st ? `${st.name} · Uptime Tycoon` : 'Uptime Tycoon';
    this.el.actionBtns.write.name.textContent = `Write a ${Sim.niche().post}`;
  },

  /** Build the gate rows for the current era (once per era; render() only updates them). */
  buildEraRows(g) {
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
    for (const { c } of g ? g.rows : []) {
      const info = c.metric ? METRIC_INFO[c.metric] : { label: c.stat, fmt: 'count', measured: true };
      add().label.textContent = info.label[0].toUpperCase() + info.label.slice(1) + (c.for ? ` for ${fmtDuration(c.for)}` : '')
        + (info.measured ? '' : ' (coming soon)');
    }
    if (g) add().label.textContent = `Launch cost`;
    this.el.eraShown = state.era;
  },

  renderEra() {
    const era = Sim.era(state.era), g = Sim.gate();
    if (this.el.eraShown !== state.era) this.buildEraRows(g);
    this.el['era-title'].textContent = `Era ${era.id}/${CONTENT.eras.length} · ${era.name}`;
    this.el['era-earns'].textContent = Sim.streams().map(m => m.name).join(' + ');
    this.el.era.classList.toggle('ready', !!g?.canLaunch);
    this.el['era-launch'].hidden = !g;
    if (!g) { this.el['era-next'].textContent = `${era.business}. The final era.`; return; }
    this.el['era-next'].textContent = `Next: ${g.next.name}, ${lowerFirst(g.next.business)}`;
    const fmt = (c, v) => {
      const f = c.metric ? METRIC_INFO[c.metric].fmt : 'count';
      return f === 'money' ? fmtMoney(v) : f === 'pct' ? (v * 100).toFixed(1).replace(/\.0$/, '') + '%' : fmtNum(Math.floor(v));
    };
    const show = (r, ratio, met, text) => {
      r.value.textContent = text;
      r.bar.style.width = Math.min(100, Math.max(0, ratio) * 100) + '%';
      r.bar.style.background = met ? 'var(--good)' : 'var(--info)';
      r.row.classList.toggle('met', met);
    };
    g.rows.forEach((row, i) => {
      let text = `${fmt(row.c, row.value)} / ${fmt(row.c, row.target)}`;
      let ratio = row.target > 0 ? row.value / row.target : 1;
      if (row.c.for) { text += ` · held ${fmtDuration(row.held)}`; ratio = Math.min(ratio, row.held / row.c.for); }
      show(this.el.gateRows[i], ratio, row.met, (row.met ? '✓ ' : '') + text);
    });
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
    this.el.dropped.textContent = L.dropped > 0.05 ? `${fmtNum(L.dropped)}/s dropped` : '';
    this.el.dropped.className = 'stat-label bad';
    this.el.subs.textContent = `${fmtNum(Math.floor(state.subscribers))} subs · ${state.posts} posts · rep ${Math.round(state.reputation * 100)}%`;

    // Status
    let status = 'Healthy', cls = 'good';
    if (L.down) { status = 'DOWN'; cls = 'bad'; }
    else if (L.load > 1) { status = 'Overloaded'; cls = 'bad'; }
    else if (L.load > 0.7 || state.health < 40) { status = 'Slow'; cls = 'warn'; }
    this.el.status.textContent = status;
    this.el.status.className = 'stat-value ' + cls;

    // Meters: load of the bottleneck resource
    const loadPct = isFinite(L.load) ? L.load * 100 : 100;
    this.el['load-label'].textContent = `${RESOURCE_NAMES[L.bottleneck] || 'Server'} load`;
    let detail;
    if (L.bottleneck === 'storage') detail = `${Sim.storageUsed().toFixed(2)} / ${fmtNum(Sim.stat('capacity.storage'))} GB`;
    else detail = `${fmtNum(L.visitors)} / ${fmtNum(L.load > 0 ? L.visitors / L.load : Infinity)} visitors/s`;
    if (L.load > Sim.stat('latency.slowAt') && isFinite(L.latency)) detail += ` · ${Math.round(L.latency)} ms`;
    this.el['load-text'].textContent = L.down || !isFinite(L.load) ? 'offline' : `${Math.round(loadPct)}%  (${detail})`;
    this.el['load-bar'].style.width = Math.min(100, loadPct) + '%';
    this.el['load-bar'].style.background = loadPct > 100 ? 'var(--bad)' : loadPct > 70 ? 'var(--warn)' : 'var(--good)';
    this.el['health-text'].textContent = Math.ceil(state.health) + '%';
    this.el['health-bar'].style.width = state.health + '%';
    this.el['health-bar'].style.background = state.health < 25 ? 'var(--bad)' : state.health < 50 ? 'var(--warn)' : 'var(--good)';

    this.el.log.textContent = Sim.messages[Sim.messages.length - 1] || `${state.startup?.name || 'Your blog'} is live. Grow it!`;

    // Actions: taps and sliders
    for (const a of CONTENT.upgrades) {
      const r = this.el.actionBtns[a.id];
      if (!r) continue;
      r.btn.hidden = !Sim.available(a);
      if (a.kind === 'slider') {
        const v = state.sliders[a.id];
        const paidAtMax = Sim.withSlider(a.id, a.max, () => Sim.stat('traffic.paid'));
        r.btn.classList.toggle('on', v > a.min);
        r.desc.textContent = v > a.min
          ? `ON: -${fmtMoney(Sim.sliderCost(a))}/s, +${fmtNum(Sim.stat('traffic.paid'))} visitors/s`
          : `OFF: ${fmtMoney(a.costPerSec * a.max)}/s for +${fmtNum(paidAtMax)} visitors/s`;
        continue;
      }
      const cd = state.cooldowns[a.id];
      const full = Sim.cooldownOf(a);
      r.cd.style.width = full ? Math.min(100, cd / full * 100) + '%' : '0';
      r.btn.disabled = cd > 0;
      r.btn.style.opacity = cd > 0 ? 0.6 : 1;
      const burst = a.onTap.find(op => op.op === 'burst');
      if (a.onTap.some(op => op.op === 'gain' && op.target === 'health')) r.btn.classList.toggle('urgent', state.health < 25);
      if (burst) {
        const needs = burst.needs && burst.needs.subscribers && state.subscribers < burst.needs.subscribers;
        r.desc.textContent = needs ? 'Needs subscribers' : `+${fmtNum(Sim.burstSize(burst))} visitors/s for ${burst.duration}s`;
      }
    }

    this.renderEra();

    // Upgrades; flag the ones that fix the current bottleneck
    const bottleneck = L.load > 0.9 ? L.bottleneck : state.health < 40 ? 'health' : null;
    for (const d of OWNABLE) {
      const r = this.el.upgradeRows[d.id];
      r.btn.hidden = !Sim.available(d);
      if (r.btn.hidden) continue;
      const n = Sim.lvl(d.id), max = Sim.maxLevel(d);
      const maxed = Sim.maxed(d.id);
      const lockedEra = Sim.lockedUntil(d);
      const cost = Sim.upgradeCost(d.id);
      let name, effect;
      if (d.tiers) {
        const cur = n ? d.tiers[n - 1].name : (d.baseName || 'None');
        const next = Sim.nextTier(d);
        name = `${d.name}: ${cur}`;
        effect = next ? `Next: ${next.name} (${next.desc})` : 'Top tier';
      } else if (d.kind === 'oneoff') {
        name = d.name + (n ? ' ✓' : '');
        effect = d.desc;
      } else {
        name = `${d.name} (Lv ${n}${isFinite(max) ? '/' + max : ''})`;
        effect = d.desc;
      }
      r.name.textContent = name;
      const fixes = !maxed && !lockedEra && bottleneck != null && resourcesFixedBy(d).has(bottleneck);
      r.effect.textContent = effect;
      if (fixes) { const t = document.createElement('div'); t.className = 'tag'; t.textContent = 'Fixes your bottleneck'; r.effect.appendChild(t); }
      r.btn.classList.toggle('fixes', fixes);
      r.cost.textContent = maxed ? (d.kind === 'oneoff' ? 'OWNED' : 'MAX') : lockedEra ? `Era ${lockedEra}` : fmtMoney(cost);
      r.btn.disabled = maxed || !!lockedEra || state.money < cost;
    }
  },
};
