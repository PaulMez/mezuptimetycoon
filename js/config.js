'use strict';

/* ============================================================
   CONFIG
   ============================================================ */
const VERSION = '0.13.0';
const SAVE_KEY = 'uptimeTycoon.save';
const SAVE_VERSION = 1;
const SAVE_INTERVAL_MS = 10000;
const OFFLINE_CAP_SECONDS = 8 * 3600; // designdoc Module 6 later lowers this to 4h base + upgrades
const TICK_RATE = 10;
const TICK_DT = 1 / TICK_RATE;
const MAX_TICKS_PER_FRAME = 250;
