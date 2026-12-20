#!/usr/bin/env node
'use strict';

/* ============================================================
   HEADLESS BALANCING BOT (task-17)
   ------------------------------------------------------------
   Plays the game in Node as fast as the CPU allows and reports how long
   (in game time) it takes to reach each era, for tuning CONTENT.

   The bot is an active player:
     - every tick it taps whatever is ready (write, share, newsletter),
       does maintenance when health is at or below 100 - 35, answers events
       (clear logs, renew, static mode when overloaded) and launches the next
       era as soon as the gate is met and it can pay;
     - it buys the best-value thing: for each candidate (the next level of each
       upgrade, a batch of servers to order or release, the on-demand cap up or
       down, serverless, the ads slider) it plays the next `horizon` seconds from
       the same snapshot and RNG with and without it, and takes the gain in $/s.
       Score = time to afford it + delivery time + cost / gain; lowest wins.
       It saves up for the winner.
     - lookahead is the cost, so gains are cached: every candidate is re-valued
       every `replan` seconds or FULL_EVERY purchases; in between only new
       candidates, and (every PARTIAL_GAP s) the next levels of upgrades bought.
     - while the era gate is met but the launch isn't affordable, it only buys
       what pays back before it could afford the launch.

   Report: game time to reach each era against the era's targetTime, purchases
   in each era, the longest gap between them, the longest wait for the next affordable
   thing (task-18: never > 5 min) and time the site was down.
     Longest gap: time between two purchases (the bot may choose to save up for a better one).
     Next buy: after each decision, the time until the cheapest useful candidate (one that
       adds income) is affordable at the current rate; the longest per era, measured while the
       site earns (not while it is down or bills leave only the trickle).
   Same seed, same run. The run stops at the time cap, the last era, or an era
   whose gate needs a metric the sim doesn't measure yet.

   --perks plays a later run with Founder Experience perks (task-20 prestige), e.g.
   --perks playbook=2,seed=1: compare its era times with a run without, to tune the
   'each run about twice as fast' rule (CONTENT.founder).

   Usage:  node tools/balance-bot.js [--hours 24] [--seed 1] [--runs 1] [--niche tech]
                                     [--horizon 30] [--replan 120] [--perks id=level,...] [--verbose] [--json]
   ============================================================ */
const { loadEngine } = require('./engine');

const DEFAULTS = { hours: 24, seed: 1, runs: 1, niche: 'tech', horizon: 30, replan: 120, perks: '', verbose: false, json: false };
const MAINTAIN_AT = 65;     // % health at or below which the bot does maintenance (the tap gives +35)
const FULL_EVERY = 10;      // purchases between full re-plans (each re-values every candidate)
const MAX_ACTS_AT_ONCE = 200; // purchases and switches in one tick before the bot lets a tick pass
const PARTIAL_GAP = 15;     // s of game time between re-valuations of upgrades just bought
const GAIN_EPS = 1e-4;      // $/s: smaller gains count as noise
const GAIN_EPS_SHARE = 0.002; // ... as do gains under this share of current income (stops toggles flapping)

function parseArgs(argv) {
  const o = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') { o.help = true; continue; }
    if (!a.startsWith('--')) throw new Error(`Unexpected argument ${a}`);
    const k = a.slice(2);
    if (!(k in DEFAULTS)) throw new Error(`Unknown option ${a}`);
    if (typeof DEFAULTS[k] === 'boolean') { o[k] = true; continue; }
    const v = argv[++i];
    if (v == null) throw new Error(`${a} needs a value`);
    o[k] = typeof DEFAULTS[k] === 'number' ? Number(v) : v;
    if (k === 'perks' && !/^([a-z]+=\d+)(,[a-z]+=\d+)*$/.test(v)) throw new Error('--perks takes id=level,id=level');
    if (typeof DEFAULTS[k] === 'number' && !(o[k] > 0)) throw new Error(`${a} must be a positive number`);
  }
  return o;
}

/** 'playbook=2,seed=1' -> { playbook: 2, seed: 1 } */
function parsePerks(str) {
  return Object.fromEntries((str || '').split(',').filter(Boolean).map(kv => { const [k, n] = kv.split('='); return [k, Number(n)]; }));
}

/** "1d 2h 3m 4s", dropping leading zero units. */
function fmtTime(sec) {
  if (sec == null || !isFinite(sec)) return '—';
  sec = Math.round(sec);
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  if (d) return `${d}d ${h}h ${m}m`;
  if (h) return `${h}h ${m}m ${s}s`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

/* --- the active player's taps and event answers, once per tick --- */
function drive(eng) {
  const { Sim, Events, TAPS } = eng, st = eng.state;
  for (const inst of st.events.slice()) {
    const e = Sim.event(inst.id);
    for (const r of e.responses || []) {
      if (!Events.responseState(e, r).ok) continue;
      // Fixes (clear logs, renew) right away; effect responses (static mode) only while overloaded
      if (r.endsEvent || (r.effects && inst.phase === 'active' && Sim.last.load > 1)) Events.respond(e.id, r.id);
    }
  }
  for (const a of TAPS) {
    if (!Sim.available(a) || !Sim.ready(a.id)) continue;
    if (a.id === 'maintain' && st.health > MAINTAIN_AT) continue;
    if (a.onTap.some(op => op.needs?.subscribers > st.subscribers)) continue;
    Sim.doAction(a.id);
  }
}

/**
 * Servers a player would release: more than maintenance can keep patched (each adds health decay), or idle
 * ones whose bills eat all the revenue. One batch can look worthless to the lookahead in both cases (the site
 * stays down, or net income stays at the trickle), so these are rules, not buys.
 * Only in the real game, never inside a lookahead (there it would hide the cost of over-buying).
 */
function shedServers(eng) {
  const { Sim, FLEET } = eng, most = maintainable(eng);
  let n = 0;
  for (const m of FLEET) {
    if (!m.effects?.some(e => e.stat === 'health.decay')) continue;
    // Servers on order count too: they add their decay the moment they arrive
    while (decayWith(eng, m, Sim.ordering(m.id)) > most && Sim.canRelease(m.id) && Sim.releaseServer(m.id)) n++;
  }
  // Idle servers whose bills eat all the revenue (left from a spike): net income sits at the trickle whether
  // one batch goes or not, so the lookahead can't see the gain. Release a quarter while the load is low.
  const L = Sim.last;
  if (L.revenue != null && L.upkeepPaid >= L.revenue && !L.down && Math.max(L.loads.compute || 0, L.loads.bandwidth || 0) < 0.3) {
    for (const m of FLEET) {
      if (m.billing !== 'flat' || !(m.running > 0) || !Sim.canRelease(m.id)) continue;
      const k = Math.ceil((eng.state.fleet.units[m.id] + Sim.ordering(m.id)) / 4);
      for (let i = 0; i < k && Sim.releaseServer(m.id); i++) n++;
    }
  }
  return n;
}

/** Health/s maintenance can give (Infinity when there is no maintenance tap). */
function maintainable(eng) {
  const { Sim, TAPS } = eng;
  const fix = TAPS.find(a => a.id === 'maintain'), heal = fix?.onTap.find(op => op.target === 'health')?.value;
  return heal && Sim.available(fix) ? 0.9 * heal / Sim.cooldownOf(fix) : Infinity;
}

/** health.decay with `extra` more servers of model m online. */
function decayWith(eng, m, extra) {
  const { Sim } = eng, u = eng.state.fleet.units;
  if (!extra) return Sim.stat('health.decay');
  u[m.id] += extra; Sim.dirty();
  const d = Sim.stat('health.decay');
  u[m.id] -= extra; Sim.dirty();
  return d;
}

/** Advance `seconds` of game time with the tap policy running. */
let ticksPlayed = 0; // every tick the bot runs, lookahead included (the report shows the lookahead cost)
function play(eng, seconds) {
  const n = Math.round(seconds / eng.TICK_DT);
  ticksPlayed += n;
  for (let i = 0; i < n; i++) { drive(eng); eng.Sim.tick(); }
}

/* --- what the bot may buy or switch --- */
function candidates(eng, horizon) {
  const { Sim, OWNABLE, SLIDERS, FLEET } = eng, st = eng.state;
  const out = [];
  for (const d of OWNABLE) {
    if (!Sim.available(d) || Sim.maxed(d.id) || Sim.lockedUntil(d)) continue;
    const name = d.tiers ? Sim.nextTier(d).name : `${d.name} ${Sim.lvl(d.id) + 1}`;
    out.push({ id: d.id, label: name, cost: Sim.upgradeCost(d.id), horizon, buy: true, upgrade: true, apply: () => Sim.buy(d.id) });
  }
  for (const m of FLEET) {
    // In batches of a quarter of the fleet (at least 1): servers come and go with demand
    const owned = st.fleet.units[m.id] + Sim.ordering(m.id), k = Math.max(1, Math.ceil(owned / 4));
    // Valued as if they came online at once (a lookahead through a 45-minute delivery is too dear);
    // the delivery time is added to their score instead
    const delay = Array.isArray(m.delay) ? (m.delay[0] + m.delay[1]) / 2 : m.delay;
    // Not a batch that would bury maintenance under patching (servers with a health cost)
    const heavy = m.effects?.some(e => e.stat === 'health.decay') && decayWith(eng, m, Sim.ordering(m.id) + k) > maintainable(eng);
    if (m.era <= st.era && !heavy) out.push({ id: `server:${m.id}+`, label: `${k}x ${m.name}`, cost: m.upfront * k, horizon, delay, buy: true,
      apply: () => { for (let i = 0; i < k; i++) if (!Sim.orderServer(m.id)) return false; return true; },
      preview: () => { for (const o of eng.state.fleet.orders) if (o.model === m.id) o.remaining = 0; } });
    if (Sim.canRelease(m.id)) {
      const r = Math.min(k, owned);
      out.push({ id: `server:${m.id}-`, label: `Release ${r}x ${m.name}`, cost: 0, horizon,
        apply: () => { for (let i = 0; i < r; i++) if (!Sim.releaseServer(m.id)) return false; return true; } });
    }
  }
  const od = Sim.hostingOf('ondemand');
  if (od && od.era <= st.era) {
    // Steps of a quarter of the cap (at least 1), so a big fleet doesn't take a hundred re-plans
    const cap = st.fleet.odCap, step = Math.max(1, Math.ceil(cap / 4));
    out.push({ id: 'odcap+', label: `On-demand cap ${cap + step}`, cost: 0, horizon: od.spinUp + horizon, apply: () => Sim.setOnDemandCap(cap + step) });
    if (cap > 0) out.push({ id: 'odcap-', label: `On-demand cap ${cap - step}`, cost: 0, horizon, apply: () => Sim.setOnDemandCap(Math.max(0, cap - step)) });
  }
  const sl = Sim.hostingOf('serverless');
  if (sl && (sl.era <= st.era || st.fleet.serverless)) {
    out.push({ id: 'serverless', label: `Serverless ${st.fleet.serverless ? 'off' : 'on'}`, cost: 0, horizon, apply: () => Sim.toggleServerless() });
  }
  for (const d of SLIDERS) {
    if (!Sim.available(d)) continue;
    const v = st.sliders[d.id], next = v + d.step > d.max + 1e-9 ? d.min : v + d.step;
    out.push({ id: 'slider:' + d.id, label: `${d.name} ${next}`, cost: 0, horizon, apply: () => Sim.doAction(d.id) });
  }
  return out;
}

/**
 * Value candidates by lookahead from the current state: play `horizon` seconds with and without
 * each, from the same snapshot and RNG. Returns { rate ($/s without buying), gains: Map id -> $/s }.
 */
function evaluate(eng, cands, horizon) {
  const money0 = eng.state.money;
  const snap = eng.snapshot();
  const baseline = {}; // money at the end of each lookahead length, buying nothing
  const baseAt = h => {
    if (!(h in baseline)) { eng.restore(snap); play(eng, h); baseline[h] = eng.state.money; }
    return baseline[h];
  };
  const rate = (baseAt(horizon) - money0) / horizon;
  const gains = new Map();
  for (const c of cands) {
    const base = baseAt(c.horizon);
    eng.restore(snap);
    eng.state.money += c.cost;  // value it as if bought now, even if it isn't affordable yet
    if (!c.apply()) { gains.set(c.id, 0); continue; }
    c.preview?.();
    play(eng, c.horizon);
    // Instances only earn once started (their lookahead adds the spin-up): $/s over the time they ran
    gains.set(c.id, (eng.state.money - base) / horizon);
  }
  eng.restore(snap);
  return { rate, gains };
}

/** Seconds until the cheapest useful candidate (gain above noise) is affordable; Infinity if none. */
function nextAffordable(cands, gains, rate, money) {
  const eps = Math.max(GAIN_EPS, GAIN_EPS_SHARE * Math.abs(rate));
  let best = Infinity;
  for (const c of cands) {
    if (!(gains.get(c.id) > eps)) continue;
    const wait = c.cost <= money ? 0 : rate > 0 ? (c.cost - money) / rate : Infinity;
    if (wait < best) best = wait;
  }
  return best;
}

/**
 * Pick the best-value candidate: lowest time to afford + payback (cost / gain).
 * maxScore: ignore candidates that take longer than this.
 */
function pick(cands, gains, rate, money, maxScore = Infinity) {
  const eps = Math.max(GAIN_EPS, GAIN_EPS_SHARE * Math.abs(rate));
  let best = null;
  for (const c of cands) {
    const gain = gains.get(c.id);
    if (!(gain > eps)) continue;
    const wait = c.cost <= money ? 0 : rate > 0 ? (c.cost - money) / rate : Infinity;
    const score = wait + (c.delay || 0) + c.cost / gain;
    if (score > maxScore) continue;
    if (!best || score < best.score) best = { ...c, gain, wait, score };
  }
  return best;
}

/** The current era's gate needs a metric the sim doesn't measure yet (later milestones). */
function blockedBy(eng) {
  const conds = eng.Sim.era(eng.state.era).advanceWhen || [];
  const c = conds.find(c => c.metric && !eng.METRIC_INFO[c.metric]?.measured);
  return c ? c.metric : null;
}

/** Play one run. Returns { eras: [...], stop, simTime, realMs, final }. */
function runBot(opts) {
  const t0 = Date.now(), ticks0 = ticksPlayed;
  const eng = loadEngine({ seed: opts.seed });
  eng.reset({ niche: opts.niche, founder: { perks: parsePerks(opts.perks) } });
  const { Sim, CONTENT } = eng;
  const cap = opts.hours * 3600;
  const eras = CONTENT.eras.map(e => ({ id: e.id, name: e.name, target: e.targetTime, reachedAt: null, buys: 0, longestGap: 0, nextWait: 0, down: 0 }));
  eras[0].reachedAt = 0;
  let lastBuy = 0, target = null, stop = null;
  let gains = new Map(), rate = 0, nextFull = 0, buysSinceFull = 0, decide = true;
  let actsAt = -1, acts = 0, lastPartial = 0;
  const stale = new Set(); // upgrades bought since their gain was last measured
  const undo = new Set(); // switches that would undo one made since the last full re-plan
  const log = msg => { if (opts.verbose) console.log(`${fmtTime(eng.state.simTime).padStart(11)}  ${msg}`); };
  const cur = () => eras[eng.state.era - 1];
  const noteGap = () => { const e = cur(); e.longestGap = Math.max(e.longestGap, eng.state.simTime - lastBuy); };

  while (eng.state.simTime < cap) {
    let st = eng.state; // evaluate() restores a snapshot, which replaces the state object: re-read after it
    const gate = Sim.gate();
    if (!gate) { stop = `reached the last era (${st.era})`; break; }
    const blocked = blockedBy(eng);
    if (blocked) { stop = `era ${st.era} gate needs '${blocked}', which the sim doesn't measure yet`; break; }

    if (gate.canLaunch) {
      noteGap();
      Sim.advanceEra();
      const e = cur();
      e.reachedAt = st.simTime;
      lastBuy = st.simTime;
      target = null; nextFull = 0; decide = true;
      log(`*** Era ${e.id}: ${e.name} (launch cost ${eng.fmtMoney(gate.cost)})`);
      continue;
    }

    const shed = shedServers(eng);
    if (shed) { log(`Released ${shed} servers: more than maintenance can keep patched`); decide = true; }

    if (decide || st.simTime >= nextFull || (target && st.money >= target.cost)) {
      const cands = candidates(eng, opts.horizon);
      if (st.simTime >= nextFull || buysSinceFull >= FULL_EVERY) {
        ({ rate, gains } = evaluate(eng, cands, opts.horizon));
        nextFull = st.simTime + opts.replan;
        buysSinceFull = 0;
        st = eng.state;
        undo.clear(); stale.clear(); lastPartial = st.simTime;
      } else {
        // Between full re-plans only value what is new, and (batched, every PARTIAL_GAP s) the next
        // levels of upgrades just bought: until then they keep the last level's gain
        const restale = st.simTime - lastPartial >= PARTIAL_GAP;
        const fresh = cands.filter(c => !gains.has(c.id) || (restale && stale.has(c.id)));
        if (fresh.length) {
          const r = evaluate(eng, fresh, opts.horizon);
          rate = r.rate;
          st = eng.state;
          for (const [k, v] of r.gains) { gains.set(k, v); stale.delete(k); }
          lastPartial = st.simTime;
        }
      }
      // Gate met but the launch not affordable yet: only buy what pays back before then
      const maxScore = gate.ready ? Math.max(0, gate.cost - st.money) / Math.max(1e-9, rate) : Infinity;
      // The next affordable thing: a useful candidate, or the launch once the gate's conditions hold
      let wait = nextAffordable(cands, gains, rate, st.money);
      if (gate.ready) wait = Math.min(wait, maxScore);
      // Only while the business runs: not while the site is down or bills leave just the trickle
      // (those show in Down, and the shed rules above clear the bills)
      const earning = !Sim.last.down && rate > 2 * Sim.stat('income.trickle');
      if (earning && isFinite(wait)) cur().nextWait = Math.max(cur().nextWait, wait);
      target = pick(cands.filter(c => !undo.has(c.id)), gains, rate, st.money, maxScore);
      decide = false;
      if (target && st.money >= target.cost) {
        if (target.apply()) {
          if (target.buy) { noteGap(); cur().buys++; lastBuy = st.simTime; }
          buysSinceFull++;
          log(`${target.label} for ${eng.fmtMoney(target.cost)}  (+${eng.fmtMoney(target.gain)}/s, score ${fmtTime(target.score)})`);
        }
        const family = target.id.replace(/[+-]$/, '');
        if (target.upgrade) stale.add(target.id);
        else for (const k of [...gains.keys()]) if (k.replace(/[+-]$/, '') === family) gains.delete(k);
        // A switch isn't undone before the next full re-plan, so noise can't flip it back and forth
        if (/[+-]$/.test(target.id)) undo.add(family + (target.id.endsWith('+') ? '-' : '+'));
        else if (!target.buy) undo.add(target.id);
        target = null;
        // There may be more to buy right away; but never loop at one instant without the game moving on
        if (st.simTime !== actsAt) { actsAt = st.simTime; acts = 0; }
        decide = ++acts < MAX_ACTS_AT_ONCE;
        if (decide) continue;
      }
    }
    play(eng, eng.TICK_DT);
    if (Sim.last.down) cur().down += eng.TICK_DT;
  }
  if (!stop) stop = `time cap (${opts.hours}h of game time)`;
  noteGap();
  const st = eng.state;
  const levels = Object.fromEntries(Object.entries(st.upgrades).filter(([, n]) => n > 0));
  const servers = Object.fromEntries(Object.entries(st.fleet.units).filter(([, n]) => n > 0));
  return {
    version: eng.VERSION, seed: opts.seed, niche: opts.niche, eras, stop, simTime: st.simTime, realMs: Date.now() - t0,
    lookahead: (ticksPlayed - ticks0) / Math.max(1, st.simTime / eng.TICK_DT) - 1,
    final: {
      era: st.era, money: st.money, totalEarned: st.totalEarned, income: Sim.last.income, visitors: Sim.last.visitors,
      posts: st.posts, subscribers: st.subscribers, reputation: st.reputation, levels, servers,
      odCap: st.fleet.odCap, sliders: st.sliders,
    },
  };
}

/* --- report --- */
const median = xs => { const s = xs.slice().sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };

function report(results, opts) {
  const r0 = results[0];
  const lines = [];
  const seeds = results.length > 1 ? `seeds ${opts.seed}-${opts.seed + results.length - 1}` : `seed ${opts.seed}`;
  lines.push(`Uptime Tycoon v${r0.version}: balancing bot, ${seeds}, niche ${opts.niche}, horizon ${opts.horizon}s, re-plan ${opts.replan}s` +
    (opts.perks ? `, founder perks ${opts.perks}` : ''));
  lines.push('');
  const head = ['Era', 'Reached', 'Target', 'vs target', 'Buys', 'Longest gap', 'Next buy', 'Down'];
  if (results.length > 1) head.splice(2, 0, 'Range');
  const rows = [head];
  for (let i = 0; i < r0.eras.length; i++) {
    const got = results.map(r => r.eras[i].reachedAt).filter(t => t != null);
    if (!got.length) continue;
    const e = r0.eras[i];
    const t = median(got);
    const vs = e.target > 0 ? `${t <= e.target ? '' : '+'}${Math.round((t / e.target - 1) * 100)}%` : '';
    const buys = median(results.map(r => r.eras[i].buys));
    const gap = median(results.map(r => r.eras[i].longestGap));
    const down = median(results.map(r => r.eras[i].down));
    const wait = Math.max(...results.map(r => r.eras[i].nextWait)); // the worst run: the rule is 'never'
    const row = [`${e.id} ${e.name}`, fmtTime(t) + (got.length < results.length ? ` (${got.length}/${results.length})` : ''),
      e.target > 0 ? fmtTime(e.target) : '', vs, String(buys), fmtTime(gap), fmtTime(wait), fmtTime(down)];
    if (results.length > 1) row.splice(2, 0, `${fmtTime(Math.min(...got))} – ${fmtTime(Math.max(...got))}`);
    rows.push(row);
  }
  const w = head.map((_, c) => Math.max(...rows.map(r => r[c].length)));
  for (const r of rows) lines.push(r.map((v, c) => c === 0 ? v.padEnd(w[c]) : v.padStart(w[c])).join('   '));
  lines.push('');
  const stops = [...new Set(results.map(r => r.stop))];
  lines.push(`Stopped: ${stops.join('; ')}`);
  if (results.length === 1) {
    const f = r0.final, fm = r0;
    lines.push(`At the end (${fmtTime(fm.simTime)}): era ${f.era}, ${fmtMoneyPlain(f.money)} cash, ${fmtMoneyPlain(f.income)}/s, ` +
      `${f.visitors.toFixed(1)} visitors/s, ${f.posts} posts, ${Math.floor(f.subscribers)} subscribers, reputation ${Math.round(f.reputation * 100)}%`);
    lines.push(`Levels: ${Object.entries(f.levels).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
    if (Object.keys(f.servers).length || f.odCap) lines.push(`Servers: ${Object.entries(f.servers).map(([k, n]) => `${k} ${n}`).join(', ')}${f.odCap ? `, on-demand cap ${f.odCap}` : ''}`);
  }
  const real = results.reduce((s, r) => s + r.realMs, 0), sim = results.reduce((s, r) => s + r.simTime, 0);
  const look = median(results.map(r => r.lookahead));
  lines.push(`Played ${fmtTime(sim)} of game time in ${(real / 1000).toFixed(1)}s (${Math.round(sim / (real / 1000))}x; ` +
    `${Math.round(look)} lookahead ticks per game tick).`);
  return lines.join('\n');
}
function fmtMoneyPlain(n) { return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2 }); }

function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (opts.help) { console.log(require('fs').readFileSync(__filename, 'utf8').match(/Usage:[^\n]*\n[^\n]*/)[0]); return; }
  const check = loadEngine();
  const errs = check.validateContent(check.CONTENT);
  if (errs.length) { console.error('CONTENT has problems:\n' + errs.join('\n')); process.exit(1); }
  const niches = check.CONTENT.eras[0].variants.map(v => v.id);
  if (!niches.includes(opts.niche)) { console.error(`Unknown niche ${opts.niche}: one of ${niches.join(', ')}`); process.exit(2); }
  for (const [id, n] of Object.entries(parsePerks(opts.perks))) {
    const p = check.Sim.perk(id);
    if (!p) { console.error(`Unknown perk ${id}: one of ${check.CONTENT.founder.perks.map(x => x.id).join(', ')}`); process.exit(2); }
    if (n > check.Sim.perkMax(p)) { console.error(`Perk ${id} has at most ${check.Sim.perkMax(p)} levels`); process.exit(2); }
  }
  const results = [];
  for (let i = 0; i < opts.runs; i++) results.push(runBot({ ...opts, seed: opts.seed + i }));
  console.log(opts.json ? JSON.stringify(results.length === 1 ? results[0] : results, null, 2) : report(results, opts));
}

if (require.main === module) main();
module.exports = { runBot, evaluate, pick, nextAffordable, drive, play, candidates, parseArgs, fmtTime };
