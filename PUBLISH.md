# Publishing the game

The game is plain static files with no build step:

```
index.html        page markup; loads the files below in order
css/style.css     all styles
js/config.js      VERSION, save key, tick rate
js/content.js     CONTENT data (all balancing) + validateContent
js/state.js       newState() and the global state
js/sim.js         Sim: pure game logic, no DOM
js/events.js      Events: event engine (forecast, triggers, responses), no DOM
js/save.js        Save: localStorage, export/import, offline catch-up (to the first crash), claude.hot
js/format.js      number/money/duration formatting
js/ui.js          UI: renders state, forwards input to Sim
js/map.js         TrafficMap: the live traffic map canvas (dots, bottleneck pulse, tap to fix, fixed burst)
js/loop.js        fixed-step loop on requestAnimationFrame
js/confirm.js     two-tap confirm (sandboxed hosts block confirm())
js/startup.js     Startup, SetupUI, SaveUI
js/founder.js     FounderUI: prestige, the Founder Experience perk shop (task-20)
js/away.js        AwayUI: the 'while you were away' summary
js/fix.js         FixUI: the 'fix the bottleneck' list the pulsing map node opens (task-30)
js/debug.js       hidden debug panel
js/feel.js        Feel: synthesised sounds, haptics, crash alarm, bottleneck-fixed celebration (footer toggle)
js/main.js        boot()
tools/engine.js       Node: loads the sim engine headlessly (not deployed)
tools/balance-bot.js  Node: headless balancing bot (not deployed)
tools/urls.sh         prints the game's addresses and local server status (not deployed)
```

They are classic scripts (not ES modules) that share one global scope, so order matters:
a file may only use, at load time, names from files above it. Add a new file as a `<script src>`
tag in `index.html` in the right place, and add it to the artifact republish (below).

The sim engine (`config`, `content`, `state`, `format`, `sim`, `events`) must stay free of the DOM,
`window` and storage: `tools/engine.js` runs those files in Node, and CI runs a short bot game to check
it still works. UI, saving and the loop belong in the other files.

Bump `VERSION` in `js/config.js` for any change you want to see on the phone.

## A. GitHub Pages (auto-deploy, designdoc Module 1 option B)

- URL: https://paulmez.github.io/mezuptimetycoon/
- Every push to `main` runs `.github/workflows/pages.yml`: it checks each script parses, copies
  `index.html`, `css/` and `js/` into the site, tags asset URLs with `?v=<commit>` so a fresh page
  never runs stale cached scripts, and deploys. It takes about 30 s; watch it with `gh run list`.
- Pages is set to "GitHub Actions" as its source (repo Settings › Pages).
- Pages caches pages for up to 10 minutes. If the version label is old, pull to refresh again.

## B. Claude artifact (private phone link, Module 1 option A)

- Link: https://claude.ai/artifact/Cgtjfq8t93YAzzi27CDjHc (opens only for the owner while private)
- Artifact slug: `5ea66a60-905c-4bd9-aa82-e994c1d50abb`

To update it, republish **the same artifact** (a new one would leave the home-screen shortcut stale):
ask Claude to publish_files `index.html`, `css/style.css` and every `js/*.js` file to the slug above,
each with `as` equal to its repo path, with the current `base_version`.

Host notes:

- The viewer runs the page in a sandboxed frame, so `alert`/`confirm`/`prompt` and downloads are blocked.
  Destructive buttons (Import, Reset save) use a tap-twice confirm instead, and the save export uses Copy.
- localStorage works per browser but may be missing. Progress also goes through `window.claude.hot`
  snapshots, so a republish reload doesn't lose the game. On load, whichever save is newer wins.
- Saves don't move between hosts by themselves (each origin has its own localStorage): use
  Export on one and Import on the other.
- On the phone: open the link, then use Share › Add to Home Screen (iOS) or ⋮ › Add to Home screen (Android).

## Local

`tools/urls.sh` prints every address (localhost, LAN, Tailscale, Pages, artifact) and whether the
local server is up; `tools/urls.sh --start` starts it from the main checkout if it is down.

`python3 -m http.server 8090` from the repo root, then open http://localhost:8090/.
Opening `index.html` straight from disk (`file://`) also works, since there are no modules or fetches.

## Balancing bot

`node tools/balance-bot.js` plays the game headlessly as an active player who always buys the
best-value thing, as fast as the CPU allows, and prints the game time to reach each era against
the era's `targetTime`, with purchases and the longest gap between them per era.

```
node tools/balance-bot.js                       # one run, seed 1, up to 24h of game time
node tools/balance-bot.js --runs 5 --niche food # median and range over seeds 1-5
node tools/balance-bot.js --hours 2 --verbose   # log every purchase and era launch
node tools/balance-bot.js --json                # machine-readable result
```

Runs are repeatable: the same seed and content give the same result. Its own code is documented at
the top of the file. To drive the engine from another script, use `loadEngine()` from `tools/engine.js`.
