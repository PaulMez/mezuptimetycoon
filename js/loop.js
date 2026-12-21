'use strict';

/* ============================================================
   MAIN LOOP — fixed-step sim, rendering on requestAnimationFrame
   ============================================================ */
const Loop = {
  last: 0,
  acc: 0,
  start() { this.last = performance.now(); requestAnimationFrame(t => this.frame(t)); },
  frame(now) {
    const elapsed = Math.min((now - this.last) / 1000, 1);
    this.last = now;
    this.acc += SetupUI.open || !state.startup ? 0 : elapsed * Sim.speed; // the run starts once setup is done
    let ticks = 0;
    while (this.acc >= TICK_DT && ticks < MAX_TICKS_PER_FRAME) { Sim.tick(); this.acc -= TICK_DT; ticks++; }
    if (ticks === MAX_TICKS_PER_FRAME) this.acc = 0;
    UI.render();
    TrafficMap.frame(elapsed);
    Feel.frame();
    FixUI.frame();
    requestAnimationFrame(t => this.frame(t));
  },
};
