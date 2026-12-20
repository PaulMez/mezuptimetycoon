'use strict';

/* ============================================================
   FOUNDER EXPERIENCE — prestige (designdoc Module 6 'Exit and start again', task-20)
   Selling the company (acquisition offer from era 6, or the era 9 IPO) ends the run;
   this dialog shows what it paid and lets the player spend Founder Experience (FX)
   on perks that last for every later run, then starts the next startup.
   ============================================================ */
const FounderUI = {
  init() {
    const dlg = $('founder-dialog');
    $('founder-go').addEventListener('click', () => dlg.close());
    // However it closes (button, Escape), a sold company goes on to the setup screen
    dlg.addEventListener('close', () => { if (!state.startup) SetupUI.check(); });
    this.rows = FOUNDER_PERKS.map(p => {
      const row = document.createElement('div');
      row.className = 'perk';
      row.innerHTML = '<div class="perk-info"><div class="perk-name"></div><div class="perk-desc"></div><div class="perk-now"></div></div><button type="button" class="small perk-buy"></button>';
      row.querySelector('.perk-desc').textContent = p.desc;
      const btn = row.querySelector('.perk-buy');
      btn.addEventListener('click', () => { if (Feel.bought(Sim.buyPerk(p.id), btn)) { this.refresh(); Save.save(); } });
      $('founder-perks').appendChild(row);
      return { p, name: row.querySelector('.perk-name'), now: row.querySelector('.perk-now'), btn };
    });
  },

  /** Sell the company now, then show what it paid. */
  sell() {
    const name = state.startup?.name;
    const run = Sim.sellCompany();
    if (!run) return;
    Feel.launched(true);
    Save.save();
    UI.applyStartup();
    Sim.tick();
    this.show(run, name);
  },

  /** What a perk gives at its current level, in plain words. */
  current(p) {
    const n = Sim.perkLevel(p.id);
    if (!n) return 'Not owned yet';
    if (p.tiers) return p.tiers[Math.min(n, p.tiers.length) - 1].desc;
    if (p.id === 'playbook' || (p.effects && p.effects.some(m => m.stat === 'revenue.mult'))) return `Lv ${n}: x${fmtNum(Sim.stat('revenue.mult'))} revenue`;
    if (p.effects?.some(m => m.stat === 'cost.team')) return `Lv ${n}: hires cost ${Math.round((1 - Sim.stat('cost.team')) * 100)}% less`;
    if (p.variant) return `Lv ${n}: upside +${Math.round(p.variant.upside * n * 100)}%, downside -${Math.min(100, Math.round(p.variant.downside * n * 100))}%`;
    return `Lv ${n}`;
  },

  refresh() {
    const f = state.founder;
    $('founder-fx').textContent = `${f.fx} FX to spend · ${f.earned} earned over ${f.runs} ${f.runs === 1 ? 'company' : 'companies'}`;
    for (const r of this.rows) {
      const n = Sim.perkLevel(r.p.id), max = Sim.perkMax(r.p), cost = Sim.perkCost(r.p);
      r.name.textContent = r.p.name + (n ? ` · Lv ${n}${max < Infinity ? '/' + max : ''}` : '');
      r.now.textContent = this.current(r.p);
      r.btn.textContent = n >= max ? 'Maxed' : `${cost} FX`;
      r.btn.disabled = n >= max || cost > f.fx;
    }
    $('founder-go').textContent = state.startup ? 'Close' : 'Start your next startup';
    $('founder-note').textContent = state.startup ? 'Perks work at once; Seed money pays out when your next run starts.' : '';
  },

  /** Open the dialog; run: the exit just made (from sell()), to headline it. */
  show(run = null, name = '') {
    const f = state.founder;
    let head = 'Perks you keep for every startup you found.';
    if (run) {
      const who = name || 'your company';
      head = run.kind === 'ipo'
        ? `🔔 ${who} went public in ${fmtDuration(run.time)}! +${run.fx} FX.`
        : `You sold ${who} in era ${run.era} after ${fmtDuration(run.time)}. +${run.fx} FX.`;
      if (run.kind === 'ipo' && f.bestIpo === run.time && f.runs > 1) head += ' Your fastest IPO yet.';
      head += ' Spend it, then found your next startup.';
    }
    $('founder-head').textContent = head;
    this.refresh();
    const dlg = $('founder-dialog');
    if (!dlg.open) dlg.showModal();
  },
};
