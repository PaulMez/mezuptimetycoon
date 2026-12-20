'use strict';

/* ============================================================
   CONFIRM — two-tap confirm for sandboxed hosts
   ============================================================ */
/** Sandboxed hosts block confirm(): first tap arms the button, a second tap within 3s confirms. */
function confirmTap(btn, armedLabel) {
  if (btn.dataset.armed) { clearTimeout(+btn.dataset.armed); delete btn.dataset.armed; btn.textContent = btn.dataset.label; return true; }
  btn.dataset.label = btn.textContent;
  btn.textContent = armedLabel;
  btn.dataset.armed = setTimeout(() => { delete btn.dataset.armed; btn.textContent = btn.dataset.label; }, 3000);
  return false;
}
