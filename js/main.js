'use strict';

/* ============================================================
   BOOT
   ============================================================ */
const contentErrors = validateContent(CONTENT);
if (contentErrors.length) console.error('CONTENT has problems:\n' + contentErrors.join('\n'));

function boot(data) {
  Save.hotSave = data?.save;
  Save.init();
  UI.init();
  TrafficMap.init();
  SaveUI.init();
  DebugUI.init();
  SetupUI.init();
  FounderUI.init();
  AwayUI.init();
  FixUI.init();
  Feel.init();
  UI.applyStartup();
  Sim.tick();
  SetupUI.check();
  AwayUI.check();
  if (contentErrors.length) Sim.say(`Content error: ${contentErrors[0]}`);
  Loop.start();
}
// On the Claude host, wait for any snapshot carried across a republish before loading
if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data);
