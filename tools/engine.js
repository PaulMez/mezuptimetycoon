'use strict';

/* ============================================================
   HEADLESS ENGINE — load the sim in Node, without the UI
   ------------------------------------------------------------
   The game's scripts are classic browser scripts that share one global
   scope (see PUBLISH.md). This loader runs the DOM-free ones, in the same
   order as index.html, inside a fresh vm context, so tools and tests can
   drive Sim and Events with no browser, no DOM and no localStorage.

     const { loadEngine } = require('./engine');
     const eng = loadEngine({ seed: 1 });
     eng.reset({ niche: 'tech' });
     for (let i = 0; i < 600; i++) eng.Sim.tick();   // one minute of game time
     console.log(eng.state.money);

   Each loadEngine() call is a separate, independent game.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
// The sim engine and what it needs at run time: no ui/loop/save/startup/debug/main.
const ENGINE_FILES = ['js/config.js', 'js/content.js', 'js/state.js', 'js/format.js', 'js/sim.js', 'js/events.js'];

/** Small seeded PRNG (mulberry32): runs are repeatable for a given seed. */
function makeRng(seed) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.getState = () => a;
  rng.setState = s => { a = s >>> 0; };
  return rng;
}

/**
 * Load a fresh copy of the engine.
 * opts.seed: seed for Math.random inside the engine (default 1). opts.root: repo root.
 */
function loadEngine(opts = {}) {
  const root = opts.root || ROOT;
  const rng = makeRng(opts.seed ?? 1);
  const ctx = vm.createContext({ console, __rng: rng });
  vm.runInContext('Math.random = __rng;', ctx);
  for (const f of ENGINE_FILES) {
    const file = path.join(root, f);
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }
  // Top-level const/let live in the context's script scope, not on its global object: bridge them out.
  vm.runInContext(`globalThis.__engine = {
    get state() { return state; }, set state(v) { state = v; Sim.dirty(); },
    Sim, Events, CONTENT, METRIC_INFO, ROW, OWNABLE, TAPS, SLIDERS, HOSTING, FLEET, TICK_DT, VERSION,
    newState, validateContent, fmtNum, fmtMoney, fmtDuration,
  };`, ctx);
  const b = ctx.__engine;
  const eng = {
    ctx, rng,
    Sim: b.Sim, Events: b.Events, CONTENT: b.CONTENT, METRIC_INFO: b.METRIC_INFO, ROW: b.ROW, OWNABLE: b.OWNABLE, TAPS: b.TAPS,
    SLIDERS: b.SLIDERS, HOSTING: b.HOSTING, FLEET: b.FLEET, TICK_DT: b.TICK_DT, VERSION: b.VERSION,
    newState: b.newState, validateContent: b.validateContent,
    fmtNum: b.fmtNum, fmtMoney: b.fmtMoney, fmtDuration: b.fmtDuration,
    get state() { return b.state; },
    set state(v) { b.state = v; },
    /** Start a new run, as the setup screen does. founder: Founder Experience to carry in, e.g.
        { perks: { playbook: 2 } } (task-20 prestige); the run gets its perks and Seed money. */
    reset({ niche = 'tech', name = 'Bot Blog', domain = 'botblog.com', founder = null } = {}) {
      const s = b.newState();
      if (founder) Object.assign(s.founder, structuredClone(founder));
      b.state = s;
      b.Sim.startRun({ name, domain, niche });
      const st = b.state;
      b.Sim.messages = [];
      b.Sim.last = {};
      b.Events.fired = [];
      b.Events.rates = {};
      b.Events._prev = {};
      b.Sim.tick();
      return st;
    },
    /** Everything a run's future depends on: state, the engine's per-run caches and the RNG. */
    snapshot() {
      return { state: structuredClone(b.state), rates: { ...b.Events.rates }, prev: { ...b.Events._prev }, rng: rng.getState() };
    },
    restore(snap) {
      b.state = structuredClone(snap.state);
      b.Events.rates = { ...snap.rates };
      b.Events._prev = { ...snap.prev };
      rng.setState(snap.rng);
    },
  };
  return eng;
}

module.exports = { loadEngine, makeRng, ENGINE_FILES };
