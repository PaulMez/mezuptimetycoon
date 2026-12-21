'use strict';

/* ============================================================
   STARTUP SETUP — name, domain and niche at the start of a run
   ============================================================ */
const Startup = {
  /** "Byte Bakery!" -> "bytebakery" */
  slug(name) {
    return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  },
  /** A random idea from the 🎲 list, avoiding `not` when there's a choice. */
  randomName(not = '') {
    const all = CONTENT.setup.names, pool = all.filter(n => n !== not);
    const list = pool.length ? pool : all;
    return list[Math.floor(Math.random() * list.length)];
  },
  suggestDomain(name) { const s = this.slug(name); return s ? s + CONTENT.setup.domainSuffix : ''; },

  /** Tidy a typed domain; returns '' if it can't be made valid. */
  normalizeDomain(raw) {
    let d = String(raw || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[\/?#].*$/, '');
    if (d && !d.includes('.')) d += CONTENT.setup.domainSuffix;
    const labels = d.split('.');
    const ok = d.length <= CONTENT.setup.domainMax && labels.length >= 2 && labels.every(l => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(l)) && /^[a-z]{2,}$/.test(labels[labels.length - 1]);
    return ok ? d : '';
  },

  /** Validate a saved startup object; null if it's missing or unusable. */
  clean(st) {
    if (!st || typeof st !== 'object') return null;
    const name = String(st.name || '').trim().slice(0, CONTENT.setup.nameMax);
    const domain = this.normalizeDomain(st.domain);
    if (!name || !domain) return null;
    const vs = CONTENT.eras[0].variants;
    const niche = vs.some(v => v.id === st.niche) ? st.niche : vs[0].id;
    return { name, domain, niche };
  },
};

const SetupUI = {
  open: false,
  niche: null,
  domainEdited: false,

  init() {
    const name = $('setup-name'), domain = $('setup-domain');
    name.maxLength = CONTENT.setup.nameMax;
    domain.maxLength = CONTENT.setup.domainMax;
    this.nicheBtns = CONTENT.eras[0].variants.map(n => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'niche';
      b.innerHTML = '<div class="niche-name"></div><div class="niche-desc"></div><div class="niche-mods"></div>';
      b.querySelector('.niche-name').textContent = n.name;
      b.querySelector('.niche-desc').textContent = n.desc;
      b.addEventListener('click', () => this.pick(n.id));
      $('setup-niches').appendChild(b);
      b.dataset.niche = n.id;
      return b;
    });
    name.addEventListener('input', () => { if (!this.domainEdited) domain.value = Startup.suggestDomain(name.value); this.err(''); });
    domain.addEventListener('input', () => { this.domainEdited = domain.value.trim() !== ''; this.err(''); });
    $('setup-shuffle').addEventListener('click', () => {
      this.fillRandom(name.value);
      this.err('');
    });
    $('setup-form').addEventListener('submit', (e) => { e.preventDefault(); this.submit(); });
    // FX left to spend (task-20): the perk shop, then back here (FounderUI reopens setup on close)
    $('setup-founder').addEventListener('click', () => { this.open = false; $('setup').hidden = true; FounderUI.show(); });
  },

  /** "+20% $ per visitor · -10% search traffic" */
  describeEffects(effects = []) {
    const label = k => CONTENT.setup.effectLabels[k] || k;
    return effects.map(m => {
      if (m.op === 'add') return `${m.value >= 0 ? '+' : ''}${fmtNum(m.value)} ${label(m.stat)}`;
      const pct = m.op === 'pct' ? m.value : m.value - 1;
      return `${pct >= 0 ? '+' : '-'}${Math.round(Math.abs(pct) * 100)}% ${label(m.stat)}`;
    }).join(' · ');
  },

  pick(id) {
    this.niche = id;
    for (const b of this.nicheBtns) b.classList.toggle('on', b.dataset.niche === id);
  },

  err(text) { $('setup-err').textContent = text; },

  /** Put a random name and its domain in the form, so Launch works with one tap (task-25). */
  fillRandom(not = '') {
    const name = $('setup-name');
    name.value = Startup.randomName(not);
    name.placeholder = name.value;
    this.domainEdited = false;
    $('setup-domain').value = Startup.suggestDomain(name.value);
    $('setup-domain').placeholder = $('setup-domain').value;
  },

  show() {
    const st = state.startup;
    if (st) {
      $('setup-name').value = st.name;
      $('setup-domain').value = st.domain;
      this.domainEdited = true;
    } else if (!$('setup-name').value.trim()) this.fillRandom(); // keep what was typed before a trip to the Founder shop
    this.pick(st?.niche || CONTENT.eras[0].variants[0].id);
    // Niche know-how (task-20) makes the variants better: show them as this run will get them
    for (const b of this.nicheBtns) b.querySelector('.niche-mods').textContent = this.describeEffects(Sim.nicheEffects(CONTENT.eras[0].variants.find(v => v.id === b.dataset.niche)));
    const f = state.founder, cash = Sim.stat('start.cash');
    $('setup-founder').hidden = !(f.fx > 0);
    $('setup-founder').textContent = `Spend Founder Experience (${f.fx} FX)`;
    $('setup-hint').textContent = f.runs > 0
      ? `Startup #${f.runs + 1}. Your Founder Experience comes with you${cash > 0 ? `, and ${fmtMoney(cash)} of seed money` : ''}.`
      : 'Every empire starts as a tiny blog on cheap shared hosting. Keep this name, or make it yours.';
    this.err('');
    this.open = true;
    $('setup').hidden = false;
  },

  submit() {
    // A cleared field falls back to the name shown as its placeholder (task-25)
    const name = ($('setup-name').value.trim() || $('setup-name').placeholder.trim()).replace(/\s+/g, ' ');
    if (!name) { this.err('Give your startup a name.'); $('setup-name').focus(); return; }
    const domain = Startup.normalizeDomain($('setup-domain').value || Startup.suggestDomain(name));
    if (!domain) { this.err('Domains use letters, numbers and hyphens, like bytebakery.com'); $('setup-domain').focus(); return; }
    const seed = !state.runStarted && Sim.stat('start.cash') > 0;
    Sim.startRun({ name: name.slice(0, CONTENT.setup.nameMax), domain, niche: this.niche || CONTENT.eras[0].variants[0].id }); // the niche's effects feed the stats
    this.open = false;
    $('setup').hidden = true;
    $('setup-name').value = $('setup-domain').value = ''; // the next run gets a fresh random name
    document.activeElement?.blur?.();
    Loop.last = performance.now(); Loop.acc = 0;
    UI.applyStartup();
    Sim.messages = [];
    Sim.say(`${state.startup.name} is live at ${domain}.${seed ? ` ${fmtMoney(state.money)} of seed money in the bank.` : ''} Write your first ${Sim.niche().post}!`);
    Sim.tick();
    Save.save();
  },

  /** Ask for setup if this run doesn't have one yet (new game, reset, or a save from before setup existed). */
  check() { if (!state.startup && !$('founder-dialog').open) this.show(); },
};

const SaveUI = {
  init() {
    const dlg = $('save-dialog'), text = $('save-text'), msg = $('save-msg');
    const show = (m) => { msg.textContent = m; };
    $('save-btn').addEventListener('click', () => {
      Save.save();
      $('save-info').textContent = 'Your game saves automatically on this phone every 10s. Export a copy to keep it safe or move it to another browser.';
      text.value = ''; show('');
      dlg.showModal();
    });
    $('export-btn').addEventListener('click', () => { text.value = Save.exportString(); text.select(); show('Exported. Copy it somewhere safe.'); });
    $('copy-btn').addEventListener('click', async () => {
      if (!text.value) text.value = Save.exportString();
      try { await navigator.clipboard.writeText(text.value); show('Copied to clipboard.'); }
      catch (e) { text.select(); show('Select the text and copy it manually.'); }
    });
    $('import-btn').addEventListener('click', () => {
      if (!text.value.trim()) { show('Paste a save first.'); return; }
      if (!confirmTap($('import-btn'), 'Tap again to replace game')) return;
      try { Save.importString(text.value); Sim.messages = []; Sim.say('Save imported.'); Sim.tick(); UI.applyStartup(); dlg.close(); SetupUI.check(); }
      catch (e) { show('That save could not be read: ' + e.message); }
    });
    $('close-save').addEventListener('click', () => dlg.close());
  },
};
