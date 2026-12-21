'use strict';

/* ============================================================
   FIX THE BOTTLENECK (improvements.md 3.1): tapping the pulsing
   bottleneck node on the map opens this list of the upgrades that
   raise that resource, the biggest relief first, each with a buy button.
   The list refreshes while it is open; when a buy moves the bottleneck,
   Feel.celebrate() closes it so the map can show the win.
   ============================================================ */
const FIX_MAX = 6;            // rows shown
const FIX_REFRESH_MS = 500;   // live refresh while open

const FixUI = {
  res: null,    // the resource the open list fixes
  node: null,   // the map node it was opened from (for "all upgrades")
  at: 0,
  rows: {},     // upgrade id -> { btn, name, gain, lines, cost }

  init() {
    this.dlg = $('fix-dialog');
    this.list = $('fix-rows');
    $('close-fix').addEventListener('click', () => this.dlg.close());
    $('fix-all').addEventListener('click', () => { const n = this.node; this.dlg.close(); if (n) UI.openUpgrades(n); });
    this.dlg.addEventListener('close', () => { this.res = null; });
  },

  get open() { return !!this.res && this.dlg.open; },

  /** Upgrades you can get now that leave more room on resource r, most relief first (ties: cheapest first). */
  fixesFor(r) {
    const out = [];
    for (const d of OWNABLE) {
      if (!Sim.available(d) || Sim.maxed(d.id) || Sim.lockedUntil(d) || Sim.unmet(d)) continue;
      const p = Effects.preview(d), gain = p?.gain?.[r] || 0;
      if (gain > 0) out.push({ d, p, gain, cost: Sim.upgradeCost(d.id) });
    }
    out.sort((a, b) => (b.gain - a.gain) || (a.cost - b.cost));
    return out.slice(0, FIX_MAX);
  },

  show(r, node) {
    this.res = r;
    this.node = node || null;
    this.render();
    if (!this.dlg.open) this.dlg.showModal();
  },

  frame() {
    if (!this.open) return;
    const now = performance.now();
    if (now - this.at >= FIX_REFRESH_MS) this.render();
  },

  render() {
    this.at = performance.now();
    const r = this.res, L = Sim.last, name = RESOURCE_NAMES[r] || r;
    const load = L.loads?.[r] || 0;
    $('fix-title').textContent = `Bottleneck: ${name}`;
    $('fix-load').textContent = `${isFinite(load) ? Math.round(load * 100) + '%' : '∞'} full`;
    $('fix-load').className = 'fix-load ' + (load > 1 ? 'bad' : load > Sim.stat('latency.slowAt') ? 'warn' : 'good');
    const fixes = this.fixesFor(r);
    $('fix-hint').textContent = fixes.length
      ? `These raise ${name.toLowerCase()}, the biggest fix first.`
      : `Nothing you can buy right now raises ${name.toLowerCase()}.`;
    // Servers add compute and bandwidth: point at the hosting cards too
    const hosting = HOSTING_RESOURCES.includes(r) && FLEET.some(m => Sim.hostingShown(m));
    $('fix-all').textContent = hosting ? 'Order servers and see all upgrades' : 'See all upgrades for this part';
    $('fix-all').hidden = !this.node;

    const keep = new Set();
    for (const f of fixes) {
      const row = this.row(f.d);
      keep.add(f.d.id);
      const n = Sim.lvl(f.d.id);
      row.name.textContent = f.d.tiers ? `${f.d.name}: ${Sim.nextTier(f.d)?.name || ''}` : f.d.kind === 'oneoff' ? f.d.name : `${f.d.name} (to Lv ${n + 1})`;
      row.gain.textContent = isFinite(f.gain) ? `+${fmtNum(Math.round(f.gain * 100))}% ${name.toLowerCase()} room` : `Unblocks ${name.toLowerCase()}`;
      row.lines.textContent = f.p.lines.slice(0, 2).join(' · ');
      row.cost.textContent = fmtMoney(f.cost);
      row.btn.disabled = state.money < f.cost;
      this.list.appendChild(row.btn); // keeps order; moving a node keeps its listeners
    }
    for (const [id, row] of Object.entries(this.rows)) if (!keep.has(id)) row.btn.remove();
  },

  row(d) {
    if (this.rows[d.id]) return this.rows[d.id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'upgrade fixes fix-row';
    btn.innerHTML = '<div><div class="upgrade-name"></div><div class="fix-gain"></div><div class="upgrade-desc"></div></div><div class="upgrade-cost"></div>';
    btn.addEventListener('click', () => { if (Feel.bought(Sim.buy(d.id), btn)) { UI.cardsAt = 0; this.render(); } });
    return (this.rows[d.id] = {
      btn, name: btn.querySelector('.upgrade-name'), gain: btn.querySelector('.fix-gain'),
      lines: btn.querySelector('.upgrade-desc'), cost: btn.querySelector('.upgrade-cost'),
    });
  },
};
