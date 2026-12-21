'use strict';

/* ============================================================
   DEBUG PANEL — hidden; tap the version label 5 times
   ============================================================ */
const DebugUI = {
  taps: [],

  init() {
    const dlg = $('debug-dialog');
    $('version').addEventListener('click', () => {
      const now = Date.now();
      this.taps = this.taps.filter(t => now - t < DEBUG.tapWindowMs);
      this.taps.push(now);
      if (this.taps.length >= DEBUG.versionTaps) { this.taps = []; this.open(); }
    });

    const button = (parent, label, onClick) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'wide'; b.textContent = label;
      b.addEventListener('click', onClick);
      $(parent).appendChild(b);
      return b;
    };

    this.speedBtns = DEBUG.speeds.map(x => {
      const b = button('debug-speed', 'x' + x, () => { Sim.speed = x; this.refresh(); });
      b.dataset.speed = x;
      return b;
    });
    for (const m of DEBUG.money) button('debug-money', '+' + fmtMoney(m), () => { state.money += m; Sim.tick(); this.refresh(); });

    this.eraBtns = CONTENT.eras.map(e => {
      const b = button('debug-eras', `${e.id}. ${e.name}`, () => { Sim.setEra(e.id); this.refresh(); });
      b.dataset.era = e.id;
      return b;
    });
    button('debug-founder', '+20 FX', () => { state.founder.fx += 20; state.founder.earned += 20; Save.save(); this.refresh(); });
    button('debug-founder', 'Perks', () => { dlg.close(); FounderUI.show(); });
    button('debug-hosting', 'Hardware failure', () => { if (!Sim.hardwareFailure()) Sim.say('No dedicated or owned server online to fail'); this.refresh(); });
    button('debug-hosting', 'Finish orders', () => { Sim.finishFleet(); Sim.tick(); this.refresh(); });
    if (!CONTENT.events.length) $('debug-events').innerHTML = '<p class="hint">No events defined yet.</p>';
    for (const e of CONTENT.events) button('debug-events', e.name, () => { Sim.triggerEvent(e.id); dlg.close(); });

    for (const sec of DEBUG.away) button('debug-away', fmtDuration(sec), () => {
      dlg.close();
      Save.catchUp(sec);
      AwayUI.check();
    });

    $('debug-reset').addEventListener('click', () => {
      if (!confirmTap($('debug-reset'), 'Tap again to delete save')) return;
      Save.reset();
      Sim.speed = 1;
      Sim.say('Save reset.');
      Sim.tick();
      UI.applyStartup();
      dlg.close();
      SetupUI.check();
    });
    $('close-debug').addEventListener('click', () => dlg.close());
  },

  open() { this.refresh(); $('debug-dialog').showModal(); },

  refresh() {
    const era = Sim.era(state.era);
    const L = Sim.last, pct = v => isFinite(v) ? Math.round(v * 100) + '%' : '∞';
    const lines = [`v${VERSION} · speed x${Sim.speed} · era ${era.id} (${era.name}) · ${fmtMoney(state.money)} · ${fmtDuration(state.simTime)} played`];
    if (L.traffic) {
      lines.push('Traffic/s: ' + CHANNELS.map(c => `${c} ${fmtNum(L.traffic[c])}`).join(', ') + ` · rep ${pct(state.reputation)} (x${Sim.reputationMult().toFixed(2)})`);
      lines.push('Load: ' + RESOURCES.map(r => `${r} ${pct(L.loads[r])}`).join(', ') + ` · bottleneck ${L.bottleneck}`);
      lines.push(`Served ${fmtNum(L.served)}/s, bounced ${fmtNum(L.bounced)}/s, dropped ${fmtNum(L.dropped)}/s · ${isFinite(L.latency) ? Math.round(L.latency) + ' ms' : 'down'}`);
      lines.push('Streams/s: ' + Sim.streams().map(m => `${m.id} ${fmtMoney(L.streams?.[m.id] || 0)}`).join(', ')
        + ` · day: ${fmtNum(Sim.metric('visitorsPerDay'))} visitors, ${fmtMoney(Sim.windowSum('revenue'))}`);
      lines.push(`Revenue ${fmtMoney(L.revenue)}/s + trickle ${fmtMoney(L.trickle)}/s − upkeep+hosting ${fmtMoney(L.upkeepPaid)}/s (of ${fmtMoney(L.upkeep)}) − ads ${fmtMoney(L.adSpend)}/s = ${fmtMoney(L.income)}/s`);
      const f = state.fleet, h = L.hosting;
      lines.push(`Hosting ${fmtMoney(h.total)}/s (flat ${fmtMoney(h.flat)}, on-demand ${fmtMoney(h.ondemand)}, serverless ${fmtMoney(h.serverless)}) · `
        + FLEET.filter(m => f.units[m.id] || Sim.ordering(m.id)).map(m => `${m.id} ${Sim.online(m.id)}/${f.units[m.id]}+${Sim.ordering(m.id)}`).join(', ')
        + ` · od ${f.odActive}+${f.odBooting.length}/${f.odCap}`);
    }
    const o = state.outage;
    lines.push(`Decay: audience x${state.audience.toFixed(2)} · tech debt +${Math.round(state.techDebt * 100)}% req · disk ${pct(Sim.metric('storageLoad'))}`
      + ` · offline cap ${fmtDuration(Sim.offlineCap())} · grace ${fmtDuration(Sim.stat('crash.grace'))}`
      + (o ? ` · DOWN ${fmtDuration(o.t)} (${o.cause}), kept ${pct(o.kept)}` : ''));
    const evs = state.events.map(x => `${x.id} ${x.phase}${x.left != null ? ' ' + fmtDuration(x.left) : ''}`);
    const clocks = Object.entries(state.eventTimers).filter(([, t]) => t !== ONCE_DONE).map(([id, t]) => `${id} in ${fmtDuration(Math.max(0, t - state.simTime))}`);
    lines.push(`Events: ${evs.join(', ') || 'none'} · clocks: ${clocks.join(', ') || 'none'}`);
    $('debug-info').textContent = lines.join('\n');
    for (const b of this.speedBtns) b.classList.toggle('on', +b.dataset.speed === Sim.speed);
    for (const b of this.eraBtns) b.classList.toggle('on', +b.dataset.era === state.era);
  },
};
