'use strict';

/* ============================================================
   TRAFFIC MAP (designdoc Module 7): requests flow as dots from visitors
   through the stack (network/CDN, DNS or load balancer, servers, cache,
   database) to revenue. Green dots are served, amber slow (served late, or
   bounced), red dropped at the bottleneck. The bottleneck always pulses, with
   a BOTTLENECK tag once it slows visitors (improvements.md 3.1); tapping it opens
   the upgrades that fix it (js/fix.js), tapping any other component its upgrades.
   When a fix moves the bottleneck, sparks burst from the fixed part (burst()).

   Built for 60fps on a phone:
   - the static layer (lines, boxes, labels) is drawn to an offscreen canvas
     a few times a second, and each frame only copies it;
   - dots live in a fixed pool (no allocation per frame) and are drawn in one
     path per colour;
   - nothing is drawn while the map is scrolled off-screen.
   Reads Sim.last and state only; never changes the game.
   ============================================================ */
const MAP_BG_MS = 250;          // static layer refresh
const MAP_POOL = 320;           // most dots in flight
const MAP_COINS = 16;           // most coin pops in flight
const MAP_SPARKS = 36;          // sparks in a bottleneck-fixed burst
const MAP_DOT = 3.5;            // dot size (CSS px)
const MAP_TRIP = 2.4;           // seconds for a dot to cross the map at normal load
const MAP_COLORS = { good: '#3fb950', warn: '#d29922', bad: '#f85149', line: '#2a3440', pipe: '#2f81f7', grid: '#18202a', box: '#1a2129', boxTop: '#222c37', edge: '#33404d', text: '#e6edf3', muted: '#8b98a5', coin: '#f2cc60' };
const DOT_SERVED = 0, DOT_SLOW = 1, DOT_DROP = 2;
const DOT_FILL = [MAP_COLORS.good, MAP_COLORS.warn, MAP_COLORS.bad];

/**
 * Components, left to right. `col` groups nodes into a column (disk shares the data column).
 * ups: upgrade ids tapping it opens, most relevant first. res: the resource whose load it shows.
 */
const MAP_NODES = [
  { id: 'visitors', col: 'visitors', icon: '👥', ups: ['contentstrategy', 'seo', 'social', 'signup', 'adtarget'] },
  { id: 'edge',     col: 'edge',     icon: '🌐', res: 'bandwidth', ups: ['cdn', 'cdnregions', 'imageopt', 'gzip', 'bandwidth'] },
  { id: 'lb',       col: 'lb',       icon: '⚖️', ups: ['loadbalancer', 'apigateway', 'mq', 'workers', 'async'] },
  { id: 'servers',  col: 'servers',  icon: '🖥️', res: 'compute', ups: ['hosting', 'cpuram', 'lazyload', 'refactor', 'k8snodes', 'powergrid'], hosting: true },
  { id: 'cache',    col: 'cache',    icon: '⚡', ups: ['reddish', 'pagecache'] },
  { id: 'db',       col: 'data',     icon: '🗄️', res: 'database', ups: ['database', 'dbprimary', 'replicas', 'sharding', 'globaldb', 'syncnodes', 'queryopt', 'writetuning'] },
  { id: 'disk',     col: 'data',     icon: '💾', res: 'storage', ups: ['disk'] },
  { id: 'revenue',  col: 'revenue',  icon: '💰', ups: ['upsells', 'affiliatedeals', 'abtest', 'adlayout'] },
];
const MAP_NODE = Object.fromEntries(MAP_NODES.map(n => [n.id, n]));
/** The map node that shows each resource's load (the one to pulse when it is the bottleneck). */
const RESOURCE_NODE = { bandwidth: 'edge', compute: 'servers', database: 'db', writes: 'db', storage: 'disk',
                        queue: 'lb', replication: 'db', power: 'servers' };

const TrafficMap = {
  canvas: null, ctx: null, bg: null, bctx: null,
  w: 0, h: 0, dpr: 1,
  visible: true,
  layout: null,     // { cols, nodes: {id: rect}, boxes: [server box rects], routes, sig }
  bgAt: -Infinity,
  time: 0,
  spawnAcc: 0,
  dots: [], live: 0,
  coins: [], coinLive: 0,
  tapped: null,     // { id, t } brief highlight after a tap
  sparks: [], sparkLive: 0,
  fixedFlash: null, // { id, t } green ring on the part just fixed

  init() {
    this.canvas = $('map');
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.bg = document.createElement('canvas');
    this.bctx = this.bg.getContext('2d', { alpha: false });
    for (let i = 0; i < MAP_POOL; i++) this.dots.push({ route: 0, d: 0, stop: 0, kind: 0, speed: 0, dieT: 0, x: 0, y: 0 });
    for (let i = 0; i < MAP_COINS; i++) this.coins.push({ x: 0, y: 0, t: 0 });
    for (let i = 0; i < MAP_SPARKS; i++) this.sparks.push({ x: 0, y: 0, vx: 0, vy: 0, t: 0, c: 0 });
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.canvas);
    else window.addEventListener('resize', () => this.resize());
    if (window.IntersectionObserver) new IntersectionObserver(es => { this.visible = es[es.length - 1].isIntersecting; }).observe(this.canvas);
    this.canvas.addEventListener('click', e => this.tap(e));
    this.resize();
  },

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1); // 3x screens draw at 2x: same look, far fewer pixels
    const w = Math.round(r.width), h = Math.round(r.height);
    if (!w || !h || (w === this.w && h === this.h && dpr === this.dpr)) return;
    this.w = w; this.h = h; this.dpr = dpr;
    for (const c of [this.canvas, this.bg]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    this.layout = null;
    this.bgAt = -Infinity;
  },

  /* --- what is on the board --- */
  /** Server boxes: the shared host, each server you run (some in repair), on-demand instances, serverless. */
  serverBoxes() {
    const f = state.fleet, out = [];
    out.push({ kind: 'shared', up: true });
    for (const m of FLEET) {
      const n = f.units[m.id], broken = Sim.repairing(m.id);
      for (let i = 0; i < n; i++) out.push({ kind: m.id, up: i >= broken, repair: i < broken });
    }
    for (let i = 0; i < f.odActive; i++) out.push({ kind: 'ondemand', up: true, elastic: true });
    for (let i = 0; i < f.odBooting.length; i++) out.push({ kind: 'ondemand', up: false, boot: true, elastic: true });
    if (f.serverless) out.push({ kind: 'serverless', up: true, elastic: true, sl: true });
    return out;
  },
  shows(id, boxes) {
    if (id === 'lb') return Sim.lvl('loadbalancer') > 0 || state.era >= 4 || boxes.length > 1; // DNS round-robin until a load balancer
    if (id === 'cache' || id === 'db') return Sim.resourceActive('database');
    return true;
  },

  /** Place every component for the current canvas size and fleet; build the dot routes. */
  buildLayout(boxes) {
    const W = this.w, H = this.h, pad = 8;
    const nodes = MAP_NODES.filter(n => this.shows(n.id, boxes));
    const cols = [...new Set(nodes.map(n => n.col))];
    const colW = (W - pad * 2) / cols.length;
    const boxW = Math.min(64, colW * 0.74);
    const boxH = Math.max(30, Math.min(58, H * 0.24));
    const labelH = 24;                                  // name under each box
    const cy = (H - labelH) / 2 + 2;                    // the request line
    const colX = c => pad + colW * (cols.indexOf(c) + 0.5);
    const rects = {};
    const rect = (id, x, y, w, h) => (rects[id] = { id, x: x - w / 2, y: y - h / 2, w, h, cx: x, cy: y });
    const hasDb = nodes.some(n => n.id === 'db');
    for (const n of nodes) {
      const x = colX(n.col);
      if (n.id === 'servers') continue;
      if (n.id === 'db') rect('db', x, cy, boxW, boxH);
      else if (n.id === 'disk') {
        const h = boxH * 0.62;
        rect('disk', x, hasDb ? H - labelH - h / 2 - 2 : cy, boxW, hasDb ? h : boxH);
      } else rect(n.id, x, cy, boxW, boxH);
    }
    if (hasDb) { // keep the database clear of the disk below it
      const db = rects.db, disk = rects.disk, room = disk.y - labelH - 4;
      if (db.y + db.h > room) { const h = Math.max(24, room - db.y); db.h = h; db.cy = db.y + h / 2; }
    }

    // Server stack: up to `max` boxes, the last one '+N' when there are more
    const sx = colX('servers');
    const stackH = H - labelH - pad * 2;
    const max = Math.max(3, Math.min(8, Math.floor(stackH / 20)));
    const shown = boxes.length > max ? boxes.slice(0, max - 1).concat([{ kind: 'more', more: boxes.length - max + 1, up: false }]) : boxes;
    const gap = 4;
    const sh = Math.max(14, Math.min(boxH * 0.7, (stackH - gap * (shown.length - 1)) / shown.length));
    const total = sh * shown.length + gap * (shown.length - 1);
    let y0 = Math.max(pad, Math.min(cy - total / 2, H - labelH - total));
    const sboxes = shown.map((b, i) => ({ ...b, x: sx - boxW / 2, y: y0 + i * (sh + gap), w: boxW, h: sh, cx: sx, cy: y0 + i * (sh + gap) + sh / 2 }));
    rects.servers = { id: 'servers', x: sx - boxW / 2, y: y0, w: boxW, h: total, cx: sx, cy: y0 + total / 2 };

    // Routes: one per serving box, and with a database a cache-hit and a cache-miss branch of each
    const pt = id => [rects[id].cx, rects[id].cy];
    const head = [pt('visitors'), pt('edge')];
    if (rects.lb) head.push(pt('lb'));
    const targets = sboxes.filter(b => b.up && !b.more);
    if (!targets.length) targets.push(sboxes[0]);
    const routes = [];
    const make = (pts, tag, srv) => {
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const idx = {}; // waypoint index of each component on this route
      tag.forEach((t, i) => { idx[t] = i; });
      routes.push({ pts, cum, len: cum[cum.length - 1], idx, srv, miss: tag.includes('db') });
    };
    const headTags = rects.lb ? ['visitors', 'edge', 'lb'] : ['visitors', 'edge'];
    for (const b of targets) {
      const base = head.concat([[b.cx, b.cy]]), tags = headTags.concat(['servers']);
      if (hasDb) {
        make(base.concat([pt('cache'), pt('revenue')]), tags.concat(['cache', 'revenue']), b);
        make(base.concat([pt('cache'), pt('db'), pt('revenue')]), tags.concat(['cache', 'db', 'revenue']), b);
      } else make(base.concat([pt('revenue')]), tags.concat(['revenue']), b);
    }
    const hitRoutes = routes.filter(r => !r.miss), missRoutes = routes.filter(r => r.miss);
    return { cols, colW, nodes, rects, sboxes, routes, hitRoutes, missRoutes, hasDb, labelH,
             sig: `${W}x${H}|${cols.join()}|${shown.map(b => b.kind + (b.up ? 1 : 0) + (b.more || '')).join()}` };
  },

  /* --- numbers each component shows --- */
  loadOf(id) {
    const L = Sim.last.loads || {};
    if (id === 'db') return Math.max(L.database || 0, Sim.resourceActive('writes') ? L.writes || 0 : 0, Sim.resourceActive('replication') ? L.replication || 0 : 0);
    if (id === 'lb' && Sim.resourceActive('queue')) return L.queue || 0; // era 5: the API gateway and queue
    if (id === 'servers' && Sim.resourceActive('power')) return Math.max(L.compute || 0, L.power || 0);
    const r = MAP_NODE[id]?.res;
    return r ? L[r] || 0 : null;
  },
  /** Share of page views the cache answers without the database (from the database reads saved per visitor). */
  cacheHit() {
    const base = CONTENT.stats['perVisitor.database'].base;
    return Math.max(0, Math.min(0.95, 1 - Sim.stat('perVisitor.database') / base));
  },
  /** The component to pulse: the busiest resource (the bottleneck), or what took the site down. */
  hotNode() {
    const L = Sim.last;
    if (L.down) return (L.loads?.storage || 0) >= 1 ? 'disk' : 'servers';
    if (!L.loads || !(L.topLoad > 0)) return null;
    return RESOURCE_NODE[L.bottleneck] || null;
  },
  /** How loud the pulse is: 0 calm (the bottleneck has room), 1 slowing visitors, 2 full or down. */
  hotLevel() {
    const L = Sim.last;
    return L.down || L.topLoad > 1 ? 2 : L.topLoad > Sim.stat('latency.slowAt') ? 1 : 0;
  },
  /** Where dropped visitors stop: the busiest non-checkout resource (what L.dropped comes from). */
  dropNode() {
    const L = Sim.last;
    if (L.down) return 'edge';
    let best = 'servers', top = -1;
    for (const [r, id] of [['bandwidth', 'edge'], ['compute', 'servers'], ['database', 'db'], ['replication', 'db']]) {
      if (!Sim.resourceActive(r)) continue;
      const v = L.loads?.[r] || 0;
      if (v > top) { top = v; best = id; }
    }
    return best;
  },
  name(id) {
    switch (id) {
      case 'visitors': return 'Visitors';
      case 'edge': return Sim.lvl('cdn') ? 'CDN' : 'Network';
      case 'lb': return Sim.resourceActive('queue') ? 'API/queue' : Sim.lvl('loadbalancer') ? 'Load bal.' : 'DNS';
      case 'servers': return 'Servers';
      case 'cache': return 'Cache';
      case 'db': return Sim.lvl('database') ? 'Database' : 'Files';
      case 'disk': return 'Disk';
      case 'revenue': return 'Revenue';
    }
    return id;
  },
  value(id) {
    const L = Sim.last;
    if (id === 'visitors') return fmtNum(L.visitors || 0) + '/s';
    if (id === 'revenue') return fmtMoney(L.revenue || 0) + '/s';
    if (id === 'cache') return Math.round(this.cacheHit() * 100) + '% hit';
    if (id === 'lb' && !Sim.resourceActive('queue')) return Sim.lvl('loadbalancer') ? 'even' : Math.round(Math.min(1, Sim.stat('lb.spread')) * 100) + '% use';
    const v = this.loadOf(id);
    if (L.down && (id === 'servers' || id === 'edge')) return 'down';
    return v == null ? '' : isFinite(v) ? Math.round(v * 100) + '%' : '∞';
  },
  loadColor(v) { return v > 1 ? MAP_COLORS.bad : v > Sim.stat('latency.slowAt') ? MAP_COLORS.warn : MAP_COLORS.good; },

  /* --- static layer --- */
  drawBackground() {
    const c = this.bctx, lay = this.layout, R = lay.rects, L = Sim.last;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#0f1419';
    c.fillRect(0, 0, this.w, this.h);
    // Abstract style (designdoc Module 7, chosen 2026-12-21): a faint dot grid under a soft vignette, like a network diagram
    c.fillStyle = MAP_COLORS.grid;
    for (let gx = 12; gx < this.w; gx += 16) for (let gy = 12; gy < this.h; gy += 16) c.fillRect(gx - 0.75, gy - 0.75, 1.5, 1.5);
    const vg = c.createRadialGradient(this.w / 2, this.h / 2, Math.min(this.w, this.h) * 0.3, this.w / 2, this.h / 2, Math.max(this.w, this.h) * 0.75);
    vg.addColorStop(0, 'rgba(15,20,25,0)'); vg.addColorStop(1, 'rgba(8,11,14,0.7)');
    c.fillStyle = vg; c.fillRect(0, 0, this.w, this.h);

    // Pipes: every route, plus the logs line from the servers to the disk
    c.lineJoin = 'round'; c.lineCap = 'round';
    c.beginPath();
    for (const r of lay.routes) { c.moveTo(r.pts[0][0], r.pts[0][1]); for (let i = 1; i < r.pts.length; i++) c.lineTo(r.pts[i][0], r.pts[i][1]); }
    c.strokeStyle = L.down ? MAP_COLORS.bad : MAP_COLORS.pipe;
    c.globalAlpha = 0.12; c.lineWidth = 7; c.stroke();   // glow
    c.globalAlpha = 0.3; c.lineWidth = 3; c.stroke();
    c.globalAlpha = 1; c.strokeStyle = MAP_COLORS.line; c.lineWidth = 1.5; c.stroke(); // core
    c.strokeStyle = MAP_COLORS.line; c.lineWidth = 1.5;
    if (R.disk) {
      c.setLineDash([3, 4]);
      c.beginPath();
      c.moveTo(R.servers.cx + R.servers.w / 2, R.servers.y + R.servers.h - 4);
      c.lineTo(R.disk.x, R.disk.cy);
      c.stroke();
      c.setLineDash([]);
    }

    const box = (x, y, w, h, load, opts = {}) => {
      const g = c.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, MAP_COLORS.boxTop); g.addColorStop(1, MAP_COLORS.box);
      c.save(); c.shadowColor = 'rgba(0,0,0,0.55)'; c.shadowBlur = 8; c.shadowOffsetY = 2;
      c.fillStyle = g; this.round(c, x, y, w, h, Math.min(8, h / 3)); c.fill();
      c.restore();
      if (load != null && load > 0) { // load fills the box from the bottom
        const f = Math.min(1, isFinite(load) ? load : 1);
        c.save(); this.round(c, x, y, w, h, Math.min(8, h / 3)); c.clip();
        c.globalAlpha = 0.32; c.fillStyle = this.loadColor(load);
        c.fillRect(x, y + h * (1 - f), w, h * f);
        c.restore();
      }
      c.strokeStyle = opts.stroke || MAP_COLORS.edge; c.lineWidth = 1;
      if (opts.dash) c.setLineDash([3, 3]);
      this.round(c, x + 0.5, y + 0.5, w - 1, h - 1, Math.min(8, h / 3)); c.stroke();
      c.setLineDash([]);
      if (load != null && h >= 20) { // status strip along the top edge: green, amber or red by load
        c.save(); this.round(c, x, y, w, h, Math.min(8, h / 3)); c.clip();
        c.fillStyle = this.loadColor(load); c.globalAlpha = 0.9; c.fillRect(x, y, w, 2);
        c.restore();
      }
    };
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const fit = (text, size, maxW, weight = '') => {
      c.font = `${weight} ${size}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      const w = c.measureText(text).width;
      if (w > maxW) c.font = `${weight} ${Math.max(7, size * maxW / w)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    };
    const fs = Math.max(8, Math.min(11, lay.colW / 5));

    // Legend, top left: what the dot colours mean
    c.textAlign = 'left';
    c.font = '10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    let lx = 10;
    for (const [col, text] of [[MAP_COLORS.good, 'served'], [MAP_COLORS.warn, 'slow'], [MAP_COLORS.bad, 'dropped']]) {
      c.fillStyle = col; c.fillRect(lx, 9, 6, 6);
      c.fillStyle = MAP_COLORS.muted; c.fillText(text, lx + 9, 12.5);
      lx += 15 + c.measureText(text).width;
    }
    c.textAlign = 'center';

    for (const n of lay.nodes) {
      const r = R[n.id];
      if (n.id === 'servers') {
        const load = this.loadOf('servers');
        for (const b of lay.sboxes) {
          if (b.more) { box(b.x, b.y, b.w, b.h, null); c.fillStyle = MAP_COLORS.muted; fit(`+${b.more}`, Math.min(11, b.h * 0.6), b.w - 4, '600'); c.fillText(`+${b.more}`, b.cx, b.cy + 0.5); continue; }
          box(b.x, b.y, b.w, b.h, b.up && !L.down ? load : null, { stroke: b.repair ? MAP_COLORS.bad : b.elastic ? '#3d6b9e' : null, dash: b.boot || b.sl });
          const glyph = b.repair ? '✕' : b.boot ? '…' : b.sl ? 'λ' : b.h >= 22 ? n.icon : '';
          if (glyph) { c.fillStyle = b.repair ? MAP_COLORS.bad : MAP_COLORS.text; fit(glyph, Math.min(14, b.h * 0.55), b.w - 4); c.fillText(glyph, b.cx, b.cy + 0.5); }
        }
      } else {
        box(r.x, r.y, r.w, r.h, this.loadOf(n.id));
        const iconSize = Math.min(18, r.h * 0.42);
        fit(n.icon, iconSize, r.w - 4);
        c.fillStyle = MAP_COLORS.text;
        c.fillText(n.icon, r.cx, r.cy - (r.h > 34 ? r.h * 0.14 : 0));
        if (r.h > 34) { // the number sits inside a tall box, under the icon
          const v = this.value(n.id);
          fit(v, fs, r.w - 4, '600');
          c.fillStyle = MAP_COLORS.text;
          c.fillText(v, r.cx, r.cy + r.h * 0.26);
        }
      }
      // Name (and the number, for a short box) under it
      const under = r.y + r.h + 9;
      const label = this.name(n.id);
      fit(label, fs, lay.colW - 2);
      c.fillStyle = MAP_COLORS.muted;
      c.fillText(label, r.cx, under);
      if (n.id === 'servers' || r.h <= 34) {
        const v = this.value(n.id);
        fit(v, fs, lay.colW - 2, '600');
        const load = this.loadOf(n.id);
        c.fillStyle = load != null && load > Sim.stat('latency.slowAt') ? this.loadColor(load) : MAP_COLORS.text;
        c.fillText(v, r.cx, under + fs + 1);
      }
    }
  },
  round(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  },

  /* --- dots --- */
  /** Dots per second: grows with the log of visitors, so spikes show without flooding the screen. */
  spawnRate() {
    const v = Sim.last.visitors || 0;
    return v > 0 ? Math.min(60, 3 + 9 * Math.log10(1 + v)) : 0;
  },
  spawn() {
    if (this.live >= MAP_POOL) return;
    const L = Sim.last, lay = this.layout, v = L.visitors || 0;
    const pDrop = L.down ? 1 : v > 0 ? L.dropped / v : 0, pBounce = v > 0 ? L.bounced / v : 0;
    const roll = Math.random();
    const kind = roll < pDrop ? DOT_DROP : roll < pDrop + pBounce ? DOT_SLOW : -1;
    const stopAt = kind === DOT_DROP ? this.dropNode() : kind === DOT_SLOW ? 'servers' : null;
    // Cache hits skip the database; a visitor dropped at the database took a miss
    let pool = lay.routes;
    if (lay.hasDb) pool = stopAt === 'db' || Math.random() >= this.cacheHit() ? lay.missRoutes : lay.hitRoutes;
    const ri = lay.routes.indexOf(pool[(Math.random() * pool.length) | 0]);
    const route = lay.routes[ri];
    const dot = this.dots[this.live++];
    dot.route = ri;
    dot.d = 0;
    dot.dieT = 0;
    const slowAt = Sim.stat('latency.slowAt');
    dot.kind = kind >= 0 ? kind : L.load > slowAt ? DOT_SLOW : DOT_SERVED;
    dot.stop = stopAt && route.idx[stopAt] != null ? route.cum[route.idx[stopAt]] : route.len;
    // Slow pages travel slower; a little jitter keeps dots from marching in lockstep
    const slow = Math.max(0, Math.min(1, (L.load - slowAt) / (1 - slowAt)));
    dot.speed = (this.w / MAP_TRIP) * (0.85 + Math.random() * 0.3) / (1 + slow * 1.2);
  },
  kill(i) { // swap-remove: the pool stays packed
    const last = --this.live, a = this.dots[i];
    this.dots[i] = this.dots[last];
    this.dots[last] = a;
  },
  coin(x, y) {
    if (this.coinLive >= MAP_COINS) return;
    const c = this.coins[this.coinLive++];
    c.x = x + (Math.random() - 0.5) * 10; c.y = y; c.t = 0;
  },
  place(dot, route) {
    const { pts, cum } = route, d = Math.min(dot.d, route.len);
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1], t = seg > 0 ? (d - cum[i - 1]) / seg : 1;
    dot.x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
    dot.y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
  },

  /** One animation frame: dt is real seconds (the map runs in real time at any game speed). */
  frame(dt) {
    if (!this.ctx || !this.visible || document.hidden || Sim.last.demand == null) return;
    if (!this.w) { this.resize(); if (!this.w) return; }
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const now = performance.now();
    if (now - this.bgAt >= MAP_BG_MS || !this.layout) {
      const boxes = this.serverBoxes();
      const lay = this.buildLayout(boxes);
      if (!this.layout || lay.sig !== this.layout.sig) {
        // Routes changed (a server arrived, an era added the database): dots carry on along the new ones
        for (let i = 0; i < this.live; i++) this.dots[i].route %= lay.routes.length;
      }
      this.layout = lay;
      this.drawBackground();
      this.bgAt = now;
    }
    const lay = this.layout;

    // Spawn, move, retire
    this.spawnAcc = Math.min(this.spawnAcc + this.spawnRate() * dt, 8);
    while (this.spawnAcc >= 1) { this.spawn(); this.spawnAcc -= 1; }
    const rev = lay.rects.revenue;
    for (let i = this.live - 1; i >= 0; i--) {
      const dot = this.dots[i], route = lay.routes[dot.route];
      if (dot.dieT > 0) { // stopped: fall and fade
        dot.dieT += dt;
        if (dot.dieT > 0.6) this.kill(i);
        continue;
      }
      dot.d += dot.speed * dt;
      if (dot.d >= dot.stop) {
        dot.d = dot.stop;
        this.place(dot, route);
        if (dot.stop >= route.len && dot.kind !== DOT_DROP) { if (Math.random() < 0.35) this.coin(rev.cx, rev.y); this.kill(i); }
        else dot.dieT = 1e-6;
        continue;
      }
      this.place(dot, route);
    }

    // Draw: static layer, the bottleneck pulse, dots, coins
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.bg, 0, 0);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const hot = this.hotNode();
    if (hot && lay.rects[hot]) this.drawPulse(c, lay.rects[hot], this.hotLevel());
    if (this.fixedFlash) {
      const r = lay.rects[this.fixedFlash.id], f = this.fixedFlash;
      f.t += dt;
      if (!r || f.t >= 1.2) this.fixedFlash = null;
      else {
        const k = f.t / 1.2, grow = 3 + k * 18;
        c.strokeStyle = MAP_COLORS.good; c.lineWidth = 3 * (1 - k) + 1; c.globalAlpha = 1 - k;
        this.round(c, r.x - grow, r.y - grow, r.w + grow * 2, r.h + grow * 2, Math.min(12, r.h / 3) + grow); c.stroke();
        c.globalAlpha = 1;
      }
    }
    if (this.tapped) {
      const r = lay.rects[this.tapped.id];
      this.tapped.t -= dt;
      if (!r || this.tapped.t <= 0) this.tapped = null;
      else {
        c.strokeStyle = MAP_COLORS.text; c.lineWidth = 2; c.globalAlpha = Math.min(1, this.tapped.t * 3);
        this.round(c, r.x - 2, r.y - 2, r.w + 4, r.h + 4, Math.min(10, r.h / 3 + 2)); c.stroke();
        c.globalAlpha = 1;
      }
    }
    // Dots: a soft halo then a round core, one path per colour and layer
    const s = MAP_DOT, TAU = Math.PI * 2;
    for (let k = 0; k < 3; k++) {
      c.fillStyle = DOT_FILL[k];
      for (const [scale, alpha] of [[1.1, 0.22], [0.5, 1]]) {
        c.globalAlpha = alpha;
        c.beginPath();
        for (let i = 0; i < this.live; i++) {
          const dot = this.dots[i];
          if (dot.kind !== k) continue;
          const z = (dot.dieT > 0 ? s * (1 - dot.dieT / 0.6) : s) * scale, y = dot.y + dot.dieT * 14;
          c.moveTo(dot.x + z, y); c.arc(dot.x, y, z, 0, TAU);
        }
        c.fill();
      }
    }
    c.globalAlpha = 1;
    if (this.sparkLive) {
      const cols = [MAP_COLORS.good, MAP_COLORS.coin, MAP_COLORS.text];
      for (let i = this.sparkLive - 1; i >= 0; i--) {
        const p = this.sparks[i];
        p.t += dt;
        if (p.t >= 1) { const last = --this.sparkLive; this.sparks[i] = this.sparks[last]; this.sparks[last] = p; continue; }
        p.vy += 90 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        c.globalAlpha = 1 - p.t; c.fillStyle = cols[p.c];
        c.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
      }
      c.globalAlpha = 1;
    }
    if (this.coinLive) {
      c.fillStyle = MAP_COLORS.coin;
      for (let i = this.coinLive - 1; i >= 0; i--) {
        const co = this.coins[i];
        co.t += dt;
        if (co.t >= 0.8) { const last = --this.coinLive; this.coins[i] = this.coins[last]; this.coins[last] = co; continue; }
        c.globalAlpha = 1 - co.t / 0.8;
        c.beginPath(); c.arc(co.x, co.y - 4 - co.t * 18, 2.5, 0, Math.PI * 2); c.fill();
      }
      c.globalAlpha = 1;
    }
  },

  /**
   * The bottleneck pulse: an outline that breathes, and once it slows visitors a ring that ripples
   * outwards plus a BOTTLENECK tag, so it reads at a glance. Calm (level 0): a soft amber breathe only.
   */
  drawPulse(c, r, level) {
    const col = level === 2 ? MAP_COLORS.bad : MAP_COLORS.warn;
    const rad = Math.min(9, r.h / 3);
    const speed = level ? 5 : 2.2, s = Math.abs(Math.sin(this.time * speed));
    c.strokeStyle = col;
    c.globalAlpha = level ? 0.45 + 0.55 * s : 0.25 + 0.35 * s; c.lineWidth = level ? 2.5 : 1.5;
    this.round(c, r.x - 1, r.y - 1, r.w + 2, r.h + 2, rad); c.stroke();
    c.globalAlpha = (level ? 0.4 : 0.18) * s; c.lineWidth = 6;
    this.round(c, r.x - 4, r.y - 4, r.w + 8, r.h + 8, rad + 3); c.stroke();
    if (level) {
      const k = (this.time * (level === 2 ? 1.4 : 1)) % 1, grow = 4 + k * 14; // ripple, about once a second
      c.globalAlpha = 0.55 * (1 - k); c.lineWidth = 2;
      this.round(c, r.x - grow, r.y - grow, r.w + grow * 2, r.h + grow * 2, rad + grow); c.stroke();
      // Tag above the box: it says what this is and that a tap helps
      const text = 'BOTTLENECK', fs = 8;
      c.font = `700 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      const tw = c.measureText(text).width + 8, th = fs + 5;
      const tx = Math.max(2, Math.min(this.w - tw - 2, r.cx - tw / 2)), ty = Math.max(2, r.y - th - 6);
      c.globalAlpha = 0.85 + 0.15 * s; c.fillStyle = col;
      this.round(c, tx, ty, tw, th, th / 2); c.fill();
      c.fillStyle = '#0f1419'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(text, tx + tw / 2, ty + th / 2 + 0.5);
    }
    c.globalAlpha = 1;
  },

  /** The bottleneck moved off this resource: sparks and a green ring on the part that was fixed. */
  burst(resource) {
    const id = RESOURCE_NODE[resource], r = this.layout?.rects[id];
    if (!r) return;
    this.fixedFlash = { id, t: 0 };
    while (this.sparkLive < MAP_SPARKS) {
      const p = this.sparks[this.sparkLive++], a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 80;
      p.x = r.cx; p.y = r.cy; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v - 40; p.t = Math.random() * 0.3; p.c = (Math.random() * 3) | 0;
    }
  },

  /* --- tap a component --- */
  tap(e) {
    if (!this.layout) return;
    const b = this.canvas.getBoundingClientRect();
    const x = e.clientX - b.left, y = e.clientY - b.top;
    const lay = this.layout;
    let best = null, bestD = Infinity;
    for (const n of lay.nodes) { // nearest component in the tapped column (generous targets for thumbs)
      const r = lay.rects[n.id];
      if (Math.abs(x - r.cx) > lay.colW / 2) continue;
      const dy = Math.max(0, r.y - y, y - (r.y + r.h + lay.labelH));
      if (dy < bestD) { bestD = dy; best = n; }
    }
    if (!best || bestD > 28) return;
    this.tapped = { id: best.id, t: 0.6 };
    Feel.tapped(true);
    // The pulsing bottleneck opens the fixes for it, best first; other parts open their upgrades
    const L = Sim.last;
    if (!L.down && best.id === this.hotNode() && RESOURCE_NODE[L.bottleneck] === best.id) FixUI.show(L.bottleneck, best);
    else UI.openUpgrades(best);
  },
};
