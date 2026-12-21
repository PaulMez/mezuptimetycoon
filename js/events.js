'use strict';

/* ============================================================
   EVENT ENGINE — waves, threats and their responses (designdoc Module 5)
   ------------------------------------------------------------
   Pure game logic, no DOM. Everything an event does comes from its row in
   CONTENT.events (schema at the top of content.js). Life of an event:

     timer / threshold ──> warning (on the forecast strip, left counts down)
                       ──> active  (effects apply; left counts down, or null = until fixed)
                       ──> over    (response effects tied to it end; clocks restart)

   Running events live in state.events, clocks in state.eventTimers and
   response cooldowns in state.eventCooldowns, so they save and run offline.
   ============================================================ */
const ONCE_DONE = -1; // state.eventTimers value of a 'once' event that has happened this run

const Events = {
  fired: [],  // names of events that hit since the last reset (the 'while you were away' line)
  rates: {},  // smoothed change per second of each threshold event's metric (forecast ETAs)
  _prev: {},  // last metric reading per threshold event

  def(id) { return Sim.event(id); },
  instance(id) { return state.events.find(x => x.id === id); },
  roll(v) { return Array.isArray(v) ? v[0] + Math.random() * (v[1] - v[0]) : v; },
  mid(v) { return Array.isArray(v) ? (v[0] + v[1]) / 2 : v; },

  /** Factor from the preparedBy rows for one field ('warning', 'duration', 'severity'): pct per level, summed. */
  prepFactor(e, field) {
    let sum = 0;
    for (const p of e.preparedBy || []) if (p[field]) sum += p[field] * Sim.lvl(p.upgrade);
    // Unlimited levels (social media presence lengthens front-page spikes) must not make an event last for ever
    return Math.min(EVENT_PREP_MAX, Math.max(0, 1 + sum));
  },
  prevented(e) { return !!e.preventedBy?.length && e.preventedBy.every(c => Sim.meets(c)); },
  /** The event could happen now: its era is reached, its requirements hold and nothing prevents it. */
  eligible(e) { return e.era <= state.era && (e.requires || []).every(c => Sim.meets(c)) && !this.prevented(e); },

  warnScale(e) { return Sim.stat('events.warningMult') * this.prepFactor(e, 'warning'); },
  /** Rolled warning for a surprise; 0 for a meter. */
  rollWarning(e) { return e.warning === 'meter' ? 0 : this.roll(e.warning) * this.warnScale(e); },
  /** Steady lead time for clocks (scheduled waves, countdowns), so the forecast doesn't jitter. */
  lead(e) { return e.warning === 'meter' ? 0 : this.mid(e.warning) * this.warnScale(e); },
  rollDuration(e) { return e.duration == null ? null : this.roll(e.duration) * this.prepFactor(e, 'duration'); },
  /** How hard it hits: preparedBy severity, and for attacks and incidents stat events.threatSeverity. */
  severity(e) { return this.prepFactor(e, 'severity') * (e.threat ? Math.max(0, Sim.stat('events.threatSeverity')) : 1); },
  /** Effects with ranges rolled and severity applied (how far each is from neutral). */
  rollEffects(e) {
    const f = this.severity(e);
    return e.effects.map(m => {
      const v = this.roll(m.value);
      return { stat: m.stat, op: m.op, value: m.op === 'mult' ? 1 + (v - 1) * f : v * f };
    });
  },
  /** Mean-interval wait for a random event: minGap plus an exponential draw. */
  randomWait(t) { const gap = t.minGap || 0; return gap - Math.log(1 - Math.random()) * (t.meanInterval - gap); },

  /* --- lifecycle --- */
  /** Put an event on the forecast (warning) or straight into action. */
  start(e, { warning = this.rollWarning(e), forced = false } = {}) {
    if (this.instance(e.id)) return false;
    const inst = { id: e.id, phase: 'warning', left: warning, effects: this.rollEffects(e) };
    if (forced) inst.forced = true;
    state.events.push(inst);
    if (e.trigger.type === 'once') state.eventTimers[e.id] = ONCE_DONE; // however it started (debug panel too), not again this run
    if (warning > 0) Sim.say(`${e.icon || '⚠'} Incoming: ${e.name} in ${fmtDuration(Math.ceil(warning))}`);
    else this.activate(inst);
    return true;
  },

  activate(inst) {
    const e = this.def(inst.id);
    inst.phase = 'active';
    inst.left = this.rollDuration(e);
    inst.age = 0;
    this.fired.push(e.name);
    Sim.dirty();
    Sim.say(`${e.icon || '⚠'} ${e.name}! ${e.desc}`);
    // One-off damage when it hits (data loss, a breach), scaled by severity like its effects
    if (e.onHit) this.applyOps(e.onHit, this.severity(e));
    // Audits: pass or fail on what you have when it hits
    if (e.passWhen) {
      const pass = e.passWhen.every(c => Sim.meets(c));
      this.applyOps((pass ? e.onPass : e.onFail) || [], 1);
      Sim.say(`${e.icon || '⚠'} ${e.name}: ${pass ? 'passed! The deal is yours' : 'failed. The deal is lost'}`);
    }
  },
  /** Run 'scale' ops on state: x value, with severity f (how far from x1). Stocks and state fields. */
  applyOps(ops, f) {
    for (const op of ops) {
      if (op.op !== 'scale') continue;
      const k = Math.max(0, 1 + (op.value - 1) * f);
      if (STOCKS.includes(op.target)) state.stocks[op.target] *= k;
      else state[op.target] *= k;
    }
    Sim.dirty();
  },

  end(inst, why) {
    const e = this.def(inst.id);
    state.events = state.events.filter(x => x !== inst);
    state.mods = state.mods.filter(m => m.event !== inst.id);
    const t = e.trigger;
    if (t.type === 'random') delete state.eventTimers[e.id];            // the next one is drawn from now
    if (t.type === 'countdown') state.eventTimers[e.id] = state.simTime + t.every; // renewed: clock restarts
    Sim.dirty();
    Sim.say(why || (inst.phase === 'active' ? `${e.name} is over` : `${e.name} passed`));
  },

  /** Debug panel: fire an event now, ignoring era, requirements and threshold; a short warning. */
  trigger(id) {
    const e = this.def(id);
    if (!e) return false;
    if (this.prevented(e)) { Sim.say(`${e.name}: prevented`); return true; }
    if (this.instance(id)) { Sim.say(`${e.name} is already happening`); return true; }
    return this.start(e, { warning: Math.min(this.rollWarning(e), EVENT_DEBUG_WARNING), forced: true });
  },

  /** A sim mechanic fires an external event (a hardware failure with no load balancer): only if it could happen now. */
  fire(id) {
    const e = this.def(id);
    if (!e || this.instance(id) || !this.eligible(e)) return false;
    return this.start(e);
  },

  /* --- per tick --- */
  tick(dt) {
    for (const e of CONTENT.events) this.check(e, dt);
    for (const inst of state.events.slice()) {
      if (inst.phase === 'active') { inst.age = (inst.age || 0) + dt; this.staffRespond(inst); }
      if (!state.events.includes(inst) || inst.left == null) continue;
      inst.left -= dt;
      if (inst.left > 0) continue;
      if (inst.phase === 'warning') this.activate(inst); else this.end(inst);
    }
    for (const id in state.eventCooldowns) {
      state.eventCooldowns[id] -= dt;
      if (state.eventCooldowns[id] <= 0) delete state.eventCooldowns[id];
    }
  },

  /** Advance one event's trigger. */
  check(e, dt) {
    const t = e.trigger, now = state.simTime;
    const inst = this.instance(e.id);
    if (inst && this.prevented(e)) { this.end(inst, `${e.name}: prevented`); return; }
    // What it needed is gone (e.g. switched away from the provider): it stops, unless the debug panel fired it
    if (inst && !inst.forced && (e.requires || []).some(c => !Sim.meets(c))) { this.end(inst); return; }
    if (t.type === 'external') return; // fired by the sim (fire()), no clock of its own
    if (t.type === 'once') { this.checkOnce(e, inst); return; }
    const ok = this.eligible(e);

    if (t.type === 'threshold') {
      const m = Sim.metric(t.metric);
      if (this._prev[e.id] != null) {
        const r = (m - this._prev[e.id]) / dt;
        // A sudden drop (logs cleared, disk bought) resets the rate instead of dragging it negative
        this.rates[e.id] = r < 0 ? 0 : (this.rates[e.id] || 0) + (r - (this.rates[e.id] || 0)) * Math.min(1, dt / EVENT_RATE_SMOOTHING);
      }
      this._prev[e.id] = m;
      const hit = m >= t.gte;
      if (!inst) { if (hit && ok) this.start(e); }
      else if (!hit && !inst.forced) this.end(inst, `${e.name}: fixed`);
      return;
    }

    if (!ok) { delete state.eventTimers[e.id]; return; }
    if (inst) return;
    const due = state.eventTimers[e.id];
    if (due == null) {
      state.eventTimers[e.id] = now + (t.type === 'random' ? this.randomWait(t)
                                    : t.type === 'scheduled' ? (t.first ?? t.every) : t.every);
      return;
    }
    if (t.type === 'random') {
      if (now >= due) this.start(e); // the timer is redrawn when it ends
    } else if (now >= due - this.lead(e)) {
      this.start(e, { warning: Math.max(0, due - now) });
      if (t.type === 'scheduled') state.eventTimers[e.id] = due + t.every;
      else delete state.eventTimers[e.id];   // countdown: restarts when the event ends
    }
  },

  /** A scripted one-off (trigger 'once'): its clock is t.at until it starts, then ONCE_DONE for the rest of the run. */
  checkOnce(e, inst) {
    const t = e.trigger, now = state.simTime, due = state.eventTimers[e.id];
    if (due === ONCE_DONE || inst) return;
    if (due == null) state.eventTimers[e.id] = t.at;
    if (now < t.at - this.lead(e) || !this.eligible(e)) return;
    if (now <= t.at + EVENT_ONCE_LATE) this.start(e, { warning: Math.max(0, t.at - now) });
    else state.eventTimers[e.id] = ONCE_DONE; // long past it (an old save): skipped
  },

  /* --- on-call staff (designdoc Module 4 Team: DevOps engineer, SRE on-call) --- */
  /** Who answers event e for you: its incident tier, if someone is on call for it (null = you). */
  onCall(e) { return e.incident && Sim.stat('staff.' + e.incident) >= 1 ? e.incident : null; },
  /** Once an incident has run staff.respondDelay seconds, on-call staff tap its first response they can. */
  staffRespond(inst) {
    const e = this.def(inst.id);
    if (!this.onCall(e) || inst.age < Sim.stat('staff.respondDelay')) return;
    for (const r of e.responses || []) if (this.responseState(e, r).ok) { this.respond(e.id, r.id, true); return; }
  },

  /* --- responses --- */
  /** Can response r of event e be tapped now? { ok, label } — label explains why not. */
  responseState(e, r) {
    const inst = this.instance(e.id);
    if (!inst) return { ok: false, label: '' };
    const when = r.when || 'active';
    if (when !== 'both' && when !== inst.phase) return { ok: false, label: when === 'active' ? 'When it hits' : 'Too late' };
    if (r.duration === 'event' && state.mods.some(m => m.source === 'response:' + r.id)) return { ok: false, label: 'On' };
    const cd = state.eventCooldowns[r.id];
    if (cd > 0) return { ok: false, label: `${Math.ceil(cd)}s` };
    if (r.cost && state.money < r.cost) return { ok: false, label: fmtMoney(r.cost) };
    return { ok: true, label: r.cost ? fmtMoney(r.cost) : '' };
  },

  /** Tap response respId of event eventId. byStaff: on-call staff did it (the log line says so). */
  respond(eventId, respId, byStaff = false) {
    const e = this.def(eventId), r = e?.responses?.find(x => x.id === respId);
    if (!r || !this.responseState(e, r).ok) return false;
    const inst = this.instance(eventId);
    if (r.cost) state.money -= r.cost;
    if (r.cooldown) state.eventCooldowns[r.id] = r.cooldown;
    for (const op of r.ops || []) if (op.op === 'set') state[op.target] = op.value;
    if (r.effects) {
      state.mods.push({ source: 'response:' + r.id, name: r.name, effects: r.effects.map(m => ({ ...m })),
                        remaining: r.duration === 'event' ? null : r.duration, event: r.duration === 'event' ? e.id : undefined });
      Sim.dirty();
    }
    if (r.endsEvent) {
      const t = e.trigger;
      if (t.type === 'threshold' && !inst.forced && Sim.metric(t.metric) >= t.gte) Sim.say(`${r.name} wasn't enough: still ${e.name.toLowerCase()}`);
      else this.end(inst, byStaff ? `🧑‍🚒 On call: ${r.name} ✓ (${e.name})` : `${r.name} ✓`);
    } else Sim.say(byStaff ? `🧑‍🚒 On call: ${r.name} (${e.name})` : `${r.name}`);
    Sim.dirty();
    return true;
  },

  /* --- forecast strip --- */
  /** What the forecast strip shows, soonest first:
      { e, kind: 'active'|'warning'|'clock'|'meter', left?, soon?, value?, eta? } */
  forecast() {
    const out = [];
    for (const inst of state.events) out.push({ e: this.def(inst.id), kind: inst.phase, left: inst.left, inst });
    for (const e of CONTENT.events) {
      if (this.instance(e.id) || !this.eligible(e)) continue;
      const t = e.trigger;
      if (t.type === 'once') {
        const due = state.eventTimers[e.id];
        if (due != null && due !== ONCE_DONE) out.push({ e, kind: 'clock', left: due - state.simTime, soon: due - state.simTime <= this.lead(e) });
      } else if ((t.type === 'countdown' || (t.type === 'scheduled' && state.eventTimers[e.id] - state.simTime <= EVENT_FORECAST_HORIZON)) && state.eventTimers[e.id] != null) {
        const left = state.eventTimers[e.id] - state.simTime;
        out.push({ e, kind: 'clock', left, soon: left <= this.lead(e) });
      } else if (t.type === 'threshold' && t.warnAt != null) {
        const value = Sim.metric(t.metric);
        if (value >= t.warnAt) {
          const rate = this.rates[e.id] || 0;
          out.push({ e, kind: 'meter', value, eta: rate > 0 ? (t.gte - value) / rate : Infinity, soon: true });
        }
      }
    }
    const rank = { active: 0, warning: 1, meter: 2, clock: 3 };
    return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.left ?? a.eta ?? Infinity) - (b.left ?? b.eta ?? Infinity));
  },
};
