'use strict';

/* ============================================================
   CONFIG
   ============================================================ */
const VERSION = '0.22.0';
const SAVE_KEY = 'uptimeTycoon.save';
const SAVE_VERSION = 1;
const SAVE_INTERVAL_MS = 10000;
const OFFLINE_CAP_MAX = 24 * 3600;  // designdoc Module 6: base cap is stat offline.cap (4h), upgrades extend it up to this
const AWAY_DIALOG_MIN = 60;         // s away before the 'while you were away' summary opens (shorter: a log line)
const TICK_RATE = 10;
const TICK_DT = 1 / TICK_RATE;
const MAX_TICKS_PER_FRAME = 250;
