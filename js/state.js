'use strict';

/* ============================================================
   GAME STATE
   ============================================================ */
const ROW = Object.fromEntries(CONTENT.upgrades.map(u => [u.id, u]));
const OWNABLE = CONTENT.upgrades.filter(u => u.kind === 'levelled' || u.kind === 'oneoff');
const TAPS = CONTENT.upgrades.filter(u => u.kind === 'tap');
const SLIDERS = CONTENT.upgrades.filter(u => u.kind === 'slider');
// Metrics tallied from revenue streams (e.g. sales), one counter each
const TALLIES = [...new Set(Object.values(CONTENT.revenueModels).filter(m => !m.planned && m.counts).map(m => m.counts))];

/** Rolling game day of served visitors and revenue, in windowBuckets slices. */
function newWindow() {
  const n = CONTENT.progression.windowBuckets;
  return { i: 0, t: 0, served: Array(n).fill(0), revenue: Array(n).fill(0) };
}

/** Servers and cloud settings (designdoc Module 2 hosting models). */
function newFleet() {
  return {
    units: Object.fromEntries(FLEET.map(m => [m.id, 0])), // delivered servers per model (online + in repair)
    orders: [],      // { model, remaining, total }: servers being provisioned or shipped
    repairs: [],     // { model, remaining }: failed servers, offline until repaired
    odCap: 0,        // on-demand: most instances autoscaling may run (0 = off)
    odActive: 0,     // on-demand instances running
    odBooting: [],   // seconds left for each instance starting up
    serverless: false,
    billAvg: 0,      // running average of the hosting bill, for spike warnings
    spiking: false,  // a spike bill warning is showing
  };
}

/** Founder Experience (task-20): what survives selling the company. */
function newFounder() {
  return {
    fx: 0,          // FX to spend
    earned: 0,      // FX earned over all runs
    runs: 0,        // companies sold
    perks: {},      // level per perk id (CONTENT.founder.perks)
    last: null,     // the last exit: { kind: 'ipo'|'acquisition', fx, era, time (s of game time), name }
    bestIpo: null,  // fastest run to an IPO (s of game time)
  };
}

function newState() {
  return {
    money: 0,
    totalEarned: 0,
    posts: 0,
    subscribers: 0,
    health: 100,
    reputation: CONTENT.stats['reputation.start'].base,  // 0..1
    logsGB: 0,    // storage used by logs (posts add theirs on top)
    audience: 1,  // multiplier on search traffic: grows while the site is up, outages past the grace period shrink it
    techDebt: 0,  // extra share of requests per visitor from posts since the last refactor
    outage: null, // while the site is down: { t (s down), cause, kept (share of customers left, this outage), lostSubs, lostAudience, lostStocks: { id: n } }
    uptime: 1,    // 0..1, rolling share of time the site was up (window: stat uptime.window)
    boosts: [],   // { source, channel, visitors, remaining }
    mods: [],     // timed modifiers (event responses): { source, name, effects, remaining (s, or null = until event `event` ends), event? }
    events: [],   // running events (js/events.js): { id, phase: 'warning'|'active', left (s, or null = until fixed), effects, forced? }
    eventTimers: {},    // next due time (simTime, s) per random/scheduled/countdown event id
    eventCooldowns: {}, // seconds left per event response id
    cooldowns: Object.fromEntries(TAPS.map(a => [a.id, 0])),
    autoTimers: Object.fromEntries(TAPS.map(a => [a.id, 0])),
    staff: Object.fromEntries(STAFF_CATS.map(c => [c, 0])), // progress (0..1) toward the next free level per category
    upgrades: Object.fromEntries(OWNABLE.map(u => [u.id, 0])),
    sliders: Object.fromEntries(SLIDERS.map(s => [s.id, s.start ?? s.min])),
    era: 1,
    tally: Object.fromEntries(TALLIES.map(k => [k, 0])), // conversions counted for gates: sales, orders, bookings
    stocks: Object.fromEntries(STOCKS.map(k => [k, 0])), // customers who stay (CONTENT.stocks): sellers, customers, merchants
    window: newWindow(),
    fleet: newFleet(),
    holds: {},     // seconds each 'for' condition of the current era's gate has held, by index
    simTime: 0,
    startup: null, // { name, domain, niche } from the setup screen; null until the player sets up a run
    runStarted: false, // Sim.startRun ran for this run (Seed money is paid once)
    founder: newFounder(), // Founder Experience: carried from run to run (Sim.sellCompany)
  };
}
let state = newState();
