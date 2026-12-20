'use strict';

/* ============================================================
   'WHILE YOU WERE AWAY' — the summary after an offline catch-up
   (designdoc Module 6): earnings, events that hit, and what crashed the site.
   Save.catchUp() leaves a report in Save.report; check() shows it once.
   ============================================================ */
const AwayUI = {
  init() {
    $('close-away').addEventListener('click', () => $('away-dialog').close());
  },

  /** Show the pending report, if any (short absences just keep the log line). */
  check() {
    const r = Save.report;
    if (!r || SetupUI.open) return;
    Save.report = null;
    if (r.away < AWAY_DIALOG_MIN && !r.crash && !r.events.length) return;
    this.open(r);
  },

  open(r) {
    const dlg = $('away-dialog');
    $('away-time').textContent = `You were gone ${fmtDuration(r.away)}.` + (r.wasCapped
      ? ` Offline progress covers the first ${fmtDuration(r.cap)}.` : '');

    const rows = [['Earned', `${r.earned >= 0 ? '+' : ''}${fmtMoney(r.earned)}`, r.earned >= 0 ? 'good' : 'bad']];
    if (r.posts > 0) rows.push([`${Sim.niche().post[0].toUpperCase()}${Sim.niche().post.slice(1)}s written`, `+${fmtNum(r.posts)}`, '']);
    if (Math.abs(r.subscribers) >= 1) rows.push(['Subscribers', fmtDelta(Math.trunc(r.subscribers)), r.subscribers >= 0 ? 'good' : 'bad']);
    for (const k of STOCKS) {
      const d = r.stocks?.[k] || 0, name = CONTENT.stocks[k].name;
      if (Math.abs(d) >= 1) rows.push([name[0].toUpperCase() + name.slice(1), fmtDelta(Math.trunc(d)), d >= 0 ? 'good' : 'bad']);
    }
    rows.push(['Reputation', `${Math.round(r.repFrom * 100)}% → ${Math.round(r.repTo * 100)}%`,
      r.repTo >= r.repFrom - 0.005 ? 'good' : 'bad']);
    rows.push(['Events', r.events.length ? r.events.map(([n, c]) => c > 1 ? `${n} x${c}` : n).join(', ') : 'None', '']);
    if (r.ongoing.length) rows.push(['Still happening', r.ongoing.join(', '), 'bad']);
    const box = $('away-rows');
    box.textContent = '';
    for (const [k, v, cls] of rows) {
      const row = document.createElement('div');
      row.className = 'away-row';
      const a = document.createElement('span'), b = document.createElement('b');
      a.textContent = k; b.textContent = v; if (cls) b.className = cls;
      row.append(a, b);
      box.appendChild(row);
    }

    const crash = $('away-crash');
    crash.className = 'away-crash ' + (r.crash ? 'crashed' : 'clean');
    crash.textContent = '';
    const line = t => { const p = document.createElement('p'); p.textContent = t; crash.appendChild(p); return p; };
    const c = r.crash;
    if (!c) line('✅ No crash: the site stayed up the whole time.');
    else {
      line(c.wasDown ? `🔴 The site was already down when you left: ${c.cause}.`
                     : `🔴 Crashed after ${fmtDuration(c.at)}: ${c.cause}.`).className = 'away-cause';
      line(`Down for ${fmtDuration(c.down)}. Main income paused (only the trickle came in) and reputation drained.`);
      if (c.down < c.grace) line(`Still inside the ${fmtDuration(c.grace)} grace period: no customers lost yet. Customers start leaving in ${fmtDuration(c.grace - c.down)}.`);
      else {
        const lost = [];
        const who = Sim.lostText(c);
        if (who) lost.push(who);
        if (c.lostAudience > 0.0005) lost.push(`${Math.round(c.lostAudience * 100)}% of your search audience`);
        line(`Past the ${fmtDuration(c.grace)} grace period customers left for good${lost.length ? ': ' + lost.join(', ') : ''}.`
          + (c.capped ? ` Losses stop at ${Math.round(c.maxLoss * 100)}% per outage.` : ''));
      }
      if (r.adsPaused) line('Paid ads were switched off when the site went down.');
      line(`${c.fix} to bring it back.`).className = 'away-fix';
    }
    $('close-away').textContent = c ? 'Fix it' : 'Back to work';
    if (!dlg.open) dlg.showModal();
  },
};
