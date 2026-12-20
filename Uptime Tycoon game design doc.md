# Uptime Tycoon game design doc

Dec 20, 2026 · @Paul

## Pitch and how to use this doc

Uptime Tycoon (working title) is a portrait mobile idle game. You grow one tiny static website into a global, multi-region SaaS platform over weeks of casual play. It blends three genres. From idle clicker tycoons it takes tapping, upgrades and progress while you are away. From startup simulators it takes naming your company, choosing what you sell and growing the business. From tower defence it takes waves: traffic spikes and attacks flow through your infrastructure, which either serves or drops them. Leave it alone too long and the site eventually crashes.

**Design pillars**

- **Always a bottleneck.** At any moment one resource (compute, bandwidth, database, code efficiency, marketing) is the limiting factor. Finding and fixing it is the game.
- **Each era is a new business.** A blog earns ad clicks, a store earns sales, a SaaS earns subscriptions. Each has its own revenue model and its own pressure points.
- **Real concepts, light touch.** Load balancers, caching, Kubernetes and DDoS attacks behave roughly like the real thing, so the game teaches a little without being a textbook.
- **Slow burn.** Reaching the final era should take weeks, not an hour. There is always a next goal 30 seconds to 5 minutes away.

**How the modules work**

Each module below is written so it can be pasted as a self-contained prompt to Claude or a coding agent. Paste the shared context block first, then one module. Build them in the order in the task breakdown near the end.

```markdown
SHARED CONTEXT (paste before any module)
We are building "Uptime Tycoon", a portrait mobile idle/incremental web game.
The player grows a static website into a global SaaS platform.
Core loop: visitors arrive -> infrastructure serves or drops their requests -> served visitors earn money -> money buys upgrades.
Genre blend: idle clicker tycoon + startup simulator (company name, niche, business model) + tower defence (traffic waves, attacks, bottlenecks).
Neglect causes decay (traffic outgrows capacity, disks fill, certs expire) and crashes: short outages pause income, long outages permanently lose customers.
Upgrades cost a one-off price plus small upkeep; a trickle income always keeps an untouched game earning a little.
Real services appear as parody brands the player can use (AWZ, Azzure, Goggle Cloud, Cloudflair, Stryp, PayPail, Shopifly).
Tech: a single web app that runs in a phone browser, saved to localStorage, all game content (upgrades, eras, events) defined as data, not code.
Keep code modular: sim engine, content data, UI and save system are separate files or sections.
Target: touch-first, 60fps, works offline once loaded.
```

## Module 1: Infrastructure and the phone dev loop

The game is a web app played in the phone’s browser, so the dev loop is: change code, publish, refresh on the phone. No app store, no Xcode, no Android Studio until the game is worth shipping.

**Three ways to run it, from least to most setup**

| Option | How it works | Edit to play | Best for |
| --- | --- | --- | --- |
| A. Claude-hosted page (recommended to start) | Claude builds the game as one HTML file and publishes it as a private link. You open the link on your phone and add it to the home screen. | Ask for a change, refresh the page | Iterating on gameplay from your phone, zero setup |
| B. Git repo + Cloudflare Pages or GitHub Pages | Code lives in a GitHub repo; every push auto-deploys to a free URL. | Push, wait \~30 s, refresh | Once the code outgrows one file, or you want history and branches |
| C. Local dev server | Vite runs on your laptop; the phone opens the laptop’s Wi-Fi address and hot-reloads on save. | Save file, phone updates instantly | Fast UI tweaking at your desk |
| Later: native wrapper | Capacitor wraps the same web app as an iOS/Android app. | Rebuild the app | Publishing to the stores |

**What the skeleton must include before any gameplay**

1. A fixed-tick game loop (10 ticks per second) separate from rendering, so the sim runs the same on any phone.
2. Save to localStorage every 10 seconds and on page hide, with a save version number so old saves can be migrated.
3. Export and import a save as a text string, so progress survives a cleared browser or a switch to option B.
4. Offline progress: on load, work out the time since the last save and simulate it (capped, see Module 6).
5. A hidden debug panel (tap the version number 5 times): game speed x1/x10/x100, add money, jump to any era, trigger any event, reset save.
6. The build version shown on screen, so you always know the refresh worked.
7. Portrait layout, tap targets at least 44 px, safe-area padding for notches, no pinch zoom.
8. All upgrades, eras and events loaded from a data file, so balancing is editing numbers, not code.

**Module 1 prompt**

```markdown
Build the skeleton for Uptime Tycoon as a single self-contained HTML file (inline JS and CSS, no build step).
Include: a fixed 10Hz sim tick separate from requestAnimationFrame rendering; a game state object;
localStorage save every 10s and on visibilitychange, with a saveVersion field and a migrate() stub;
export/import save as a base64 string; offline catch-up on load (cap 8 hours); a debug panel opened by
tapping the version label 5 times (speed x1/x10/x100, +money, jump era, reset); a content object holding
upgrades/eras/events as data. Placeholder gameplay: one "Serve a request" button that earns $1 and one
upgrade that earns $0.1/s per level with cost = 10 * 1.15^level. Portrait, mobile-first, 44px tap targets.
Acceptance: on a phone, close and reopen the page and the money keeps growing while away.
```

## Module 2: Core gameplay loop and simulation

The game is a throughput simulation. Demand (visitors) flows through a chain of resources, the weakest resource sets how much gets served, and only served visitors earn money.

*Diagram: The slowest part of your stack decides what you earn (core loop · traffic in, stack limits, revenue buys upgrades)*

Money flows back into upgrades that grow traffic and capacity. Waves and decay keep pushing load past what the stack can handle, so there is always a new bottleneck to fix.

**The loop, every tick**

1. **Traffic arrives.** Visitors per second = organic + paid + referral + direct, each driven by its own upgrades.
2. **Demand is calculated.** Each visitor makes requests, downloads data and hits the database. Code upgrades shrink these per-visitor costs.
3. **Capacity is checked.** Each resource has a capacity: compute (requests/s), bandwidth (MB/s), database (queries/s), storage (GB, fills over time).
4. **The bottleneck decides.** Load = demand / capacity for each resource. The highest load is the bottleneck and is highlighted in the UI.
5. **Latency and drops.** Under 70% load the site is fast. From 70 to 100% latency climbs and visitors start bouncing. Over 100%, the excess is dropped (shown as red errors).
6. **Revenue.** Served visitors convert through the current business model (ad views, product sales, subscriptions).
7. **Reputation.** Uptime and speed feed a reputation score that multiplies organic and referral traffic. Bad uptime slowly bleeds growth.

**Key formulas (starting point for balancing)**

```latex
\text{load}_r = \frac{\text{visitors/s} \times \text{cost per visitor}_r}{\text{capacity}_r} \qquad \text{served} = \text{visitors} \times \min\left(1, \frac{1}{\max_r \text{load}_r}\right) \times (1 - \text{bounce})
```

```latex
\text{revenue/s} = \text{served/s} \times \text{conversion rate} \times \text{value per conversion}
```

**Tapping (the active part)**

Early on you are the server. The big button changes meaning by era: “Write a blog post” (adds content, boosts organic), “Ship an order”, “Answer a support ticket”, “Deploy a fix”. Hiring staff automates each tap, which is the classic idle hand-off from clicking to watching. Tapping stays useful later through events (Module 5), where quick taps mitigate attacks or outages.

**Running costs**

Every upgrade has a one-off price plus a small upkeep, about 5 to 10% of the income it supports at full use. Separately, a trickle income (old blog posts, returning visitors, existing subscribers) always earns a little and always outweighs the upkeep of the starting setup. An untouched game therefore never stops earning entirely. Overbuilding cuts profit, but net income never drops below the trickle.

**Hosting models: how you pay changes the strategy**

The same capacity can be bought in different ways, each with real-life trade-offs. No model is best; the right mix depends on how steady or spiky your traffic is.

| Model | Upfront cost | Running cost | Time to add capacity | Pros | Cons | Unlocks |
| --- | --- | --- | --- | --- | --- | --- |
| Shared hosting | None | Very low, flat | Instant (plan upgrade) | Cheapest way to start | Tiny ceiling; “noisy neighbour” slowdowns you can’t control | 1 |
| VPS | None | Low, flat monthly | 1 minute | Cheap, predictable, full control | You patch and manage it; one machine, one point of failure | 2 |
| Rented dedicated server | Setup fee | Medium, flat monthly | 1 to 4 hours (provisioning) | Lots of power per dollar | Slow to add, idle capacity still billed | 3 |
| Cloud on-demand | None | Highest per unit, per second used | Seconds | Scales instantly, pay only while running, pairs with autoscaling | Expensive at steady load; surprise bills during spikes and attacks | 4 |
| Cloud reserved | Large commitment | Lower per unit, billed even if unused | Seconds (within the commitment) | Cheapest cloud for your steady baseline | Locked in; wasted money if traffic drops | 5 |
| Serverless and edge functions | None | Per request, zero when idle | Instant | No idle cost, absorbs spikes, no servers to manage | Cold-start latency; very costly at huge steady volume | 6 |
| Owned physical servers (colocation) | Very high (buy hardware) | Lowest per unit (power, space) | Days (order, ship, rack) | Cheapest at massive scale; hardware becomes an asset | Hardware failures are yours, needs staff, can’t flex for spikes | 7 |
| Own data centre | Huge build project | Lowest of all | Weeks per expansion | Endgame efficiency, sell spare capacity to others | Enormous cost, power and build-time limits | 9 |

**What this creates in play**

- **Baseline plus burst.** The best setup covers steady traffic with cheap reserved or owned servers and bursts with on-demand cloud or serverless, as real companies do.
- **Hardware delivery.** Owned and dedicated servers arrive after a countdown, so you have to buy before a forecast wave, not during it.
- **Hardware failure events** only hit owned and dedicated servers; on cloud the provider absorbs them (but provider outages hit you instead).
- **Spike bills.** On-demand and serverless costs jump during traffic waves and DDoS attacks. Earning more during a viral spike is fine; paying for attack traffic is not, which makes DDoS protection pay for itself.
- **Repatriation.** Late game, moving off the cloud back to owned hardware is a valid money-saving project, with a migration bar and downtime risk.

## Module 3: Progression eras

Nine eras take the player from a one-page blog to a global platform, each a new business with its own revenue model and a new main bottleneck. Upgrades from earlier eras keep working; each era adds a new layer on top rather than replacing the board.

| # | Era | Business | Earns from | New mechanics and unlocks | Main bottleneck | Advance when | Target time to reach |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Hello World | Personal static blog on shared hosting | Banner ad views | Tap to write posts, bandwidth, storage, basic SEO | Bandwidth | $500 earned | Start |
| 2 | Side Hustle | Static site selling e-books with a PayPail or Stryp button | Product sales | Conversion rate, pricing, image optimisation, first VPS (vertical scaling) | Compute | 100 sales | 20 min |
| 3 | Content Empire | CMS blog network | Affiliate links and ads | Database appears, page caching, plugins that bloat the code, content strategy, search algorithm updates | Database | 10,000 visitors a day | 2 hours |
| 4 | Online Store | Single store selling physical goods | Orders x basket size | Checkout, payment gateway, load balancer, multiple web servers (horizontal scaling), CDN, in-memory cache, Black Friday | Checkout writes | $10,000 a month | 1 day |
| 5 | Marketplace | Booking marketplace with a mobile app | Commission per booking | API gateway, message queues, background workers, read replicas, object storage, two-sided traffic | API and queue throughput | 1,000 active sellers | 3 days |
| 6 | SaaS Startup | B2B subscription tool | Monthly recurring revenue, minus churn | Login and multi-tenancy, splitting into microservices, containers, CI/CD, monitoring, uptime SLA, support tickets | Reliability (downtime causes churn) | $50,000 MRR | 1 week |
| 7 | Scale-up | Growth-stage SaaS | MRR, upsells, enterprise deals | Kubernetes and autoscaling, multiple availability zones, web firewall and DDoS protection, backups and disaster recovery, on-call | Attacks and incidents | 99.9% uptime for 7 days and $500,000 MRR | 2 weeks |
| 8 | Platform | Shopifly-style platform hosting other people’s stores | Platform fees + a cut of merchant sales | Multi-region, data residency, compliance audits, merchant traffic spikes you don’t control, app ecosystem | Data consistency across regions | 10,000 merchants | 3 weeks |
| 9 | Hyperscale | Global infrastructure company | All of the above + selling your own cloud services | Edge compute, own data centres, global anycast network, chaos engineering, IPO | Data-centre build time and power | IPO valuation target, then prestige | 4 to 6 weeks |

Target times assume a casual player checking in a few times a day, with offline progress doing much of the work. The era 9 IPO triggers the prestige reset described in Module 6.

**Idea: business variants per era.** At each era start the player picks one of 2 to 3 variants, for example era 2 as e-books, a t-shirt shop or a consulting booking page. Each variant tweaks traffic, conversion and bottleneck, so repeat runs after prestige play differently.

## Module 4: Upgrade and button catalogue

Every button in the game is one of four kinds, and each upgrade below is a row in the content data file.

- **Tap actions:** the big button and event responses. Instant, free, manual.
- **Levelled upgrades:** buy again and again; cost grows each level (Module 6). Most of the catalogue.
- **One-off unlocks:** bought once, open a new mechanic (load balancer, CDN, Kubernetes).
- **Sliders and toggles:** ongoing choices such as ad spend per second or cache aggressiveness (faster, but stale content lowers conversion).

### Compute (serving requests)

| Upgrade | Era | Effect | Levels |
| --- | --- | --- | --- |
| Hosting plan (shared host > VPS > dedicated > bare metal) | 1 | Vertical scaling: bigger machine, more requests/s per server | 6 tiers |
| CPU and RAM upgrade | 2 | +capacity per server | Unlimited |
| Add web server | 4 | Horizontal scaling: +1 server; needs a load balancer | Unlimited |
| Load balancer | 4 | Spreads traffic over servers; one server failing no longer takes the site down | 1, then tiers |
| Multi-threading and async workers | 5 | Each server handles more requests at once | 10 |
| Background job queue | 5 | Slow work (emails, image resizing) moves off the request path | 1 + workers |
| Containers | 6 | Faster deploys, more servers per machine | 1 |
| Kubernetes cluster | 7 | Autoscaling: capacity follows demand, cutting both drops and upkeep | 1 + nodes |
| Serverless and edge functions | 9 | Capacity near users worldwide, lower latency | Unlimited |

### Network

| Upgrade | Era | Effect | Levels |
| --- | --- | --- | --- |
| Bandwidth plan | 1 | +MB/s | Unlimited |
| Gzip and minify | 1 | -data per visitor | 3 |
| Image optimisation | 2 | -data per visitor, faster loads | 5 |
| CDN | 4 | Serves static files from the edge: big cut to bandwidth and latency | 1 + regions |
| DNS and proxy provider (Cloudflair) | 4 | Caching, SSL and the base for DDoS protection | 1 + tiers |
| API gateway | 5 | Routing, rate limiting and auth for the app’s API | 1 + tiers |
| Multi-region | 8 | Copies of the stack in new regions; unlocks regional traffic | Per region |
| Anycast network | 9 | Traffic goes to the nearest region automatically | 1 |

### Data and storage

| Upgrade | Era | Effect | Levels |
| --- | --- | --- | --- |
| Disk space (HDD > SSD > NVMe) | 1 | +storage, faster reads | Unlimited + tiers |
| Database (flat files > SQL > managed DB) | 3 | +queries/s | Tiers |
| Page cache | 3 | Fewer DB queries per visitor | 5 |
| In-memory cache (Reddish) | 4 | Big cut to DB load | Unlimited |
| Read replicas | 5 | +read capacity | Unlimited |
| Object storage | 5 | Unlimited cheap storage for uploads | 1 |
| Database sharding | 7 | Splits the DB across machines; removes the write ceiling | Per shard |
| Backups (manual > nightly > point-in-time > cross-region) | 3 | Lowers data-loss damage from events | 4 tiers |

### Code and engineering

| Upgrade | Era | Effect | Levels |
| --- | --- | --- | --- |
| Refactor code | 1 | -compute per request | Unlimited |
| Lazy loading | 2 | -data per visitor | 3 |
| Query optimisation | 3 | -DB queries per visitor | 10 |
| Automated tests | 4 | -chance of bad-deploy events | 10 |
| CI/CD pipeline | 6 | Faster feature releases (+conversion), quicker rollbacks | 5 |
| Split into microservices | 6 | Each service scales on its own; a failure stays contained | Per service |
| Feature development | 6 | +conversion, -churn | Unlimited |

### Growth and marketing

| Upgrade | Era | Effect | Levels |
| --- | --- | --- | --- |
| Write content (tap, then automated) | 1 | +organic traffic | Unlimited |
| SEO improvements | 1 | x organic traffic; speed and uptime boost it further | Unlimited |
| Social media presence | 2 | +referral traffic | Unlimited |
| Paid ads (slider) | 2 | Buy traffic at $ per visitor; diminishing returns | Slider |
| Conversion optimisation (A/B tests) | 2 | +conversion rate | 10 |
| Email list | 3 | Returning visitors, steady baseline traffic | Unlimited |
| Affiliate and referral program | 4 | +referral traffic, % of revenue as cost | 5 |
| PR and influencer campaigns | 5 | Short big traffic spikes (good if you have capacity) | Unlimited |
| Sales team | 7 | Enterprise deals: big MRR chunks that need high uptime | Unlimited |

### Reliability and security

| Upgrade | Era | Effect | Levels |
| --- | --- | --- | --- |
| SSL certificate | 1 | +trust and SEO; prevents the expiry event once automated | 2 |
| Monitoring and alerts | 4 | Events show up sooner, more time to respond | 5 |
| Status page | 6 | Less reputation loss during outages | 1 |
| Rate limiting and bot detection | 5 | Blocks scrapers and small attacks | 5 |
| Web firewall and DDoS protection | 7 | Absorbs attack traffic | Tiers |
| Multiple availability zones | 7 | Survive a data-centre failure | 1 + zones |
| Disaster recovery plan | 8 | Region outage becomes a short blip | 3 |
| Chaos engineering | 9 | Random small failures you trigger yourself; permanent -event damage | 5 |

### Team (the idle automation layer)

| Hire | Era | Effect |
| --- | --- | --- |
| Freelance writer | 1 | Automates “Write a post” |
| Virtual assistant | 2 | Automates order and email taps |
| Developer | 3 | Slowly levels code upgrades for free |
| Support agent | 4 | Automates support tickets, -churn |
| DevOps engineer | 5 | Auto-responds to small incidents |
| Marketer | 5 | Auto-manages the ad spend slider |
| SRE on-call | 7 | Auto-responds to big incidents, extends offline cap |
| CTO | 8 | Global multiplier on all engineering upgrades |

## Module 4b: Service providers (parody brands)

Real-world services appear as parody brands the player can sign up for. Each is a buy-or-build choice: a managed service is quick to set up and needs no staff but bills per use, while building it yourself is cheaper at scale but needs hires and upkeep.

### Hosting and cloud

| Brand | Based on | Role in game | Era | Trade-off |
| --- | --- | --- | --- | --- |
| GoGrandad | GoDaddy | Domains and shared hosting, the starting host | 1 | Cheap and slow, upsells everything |
| WordPresto | WordPress | One-tap blog CMS | 1 | Instant content, plugin bloat raises compute per request |
| Netlifty | Netlify, Vercel | Static hosting at the edge | 2 | Great for static sites, weak for heavy back ends |
| DigitalPuddle | DigitalOcean | Simple, cheap virtual servers | 2 | Easy and cheap, small catalogue |
| Herokoo | Heroku | Push-to-deploy app hosting | 3 | No ops needed, gets expensive fast |
| Cloudflair | Cloudflare | DNS, CDN, DDoS protection, edge workers | 3 | Free tier early, essential later |
| AWZ (Amazin Web Services) | AWS | The biggest catalogue: compute, storage, queues, everything | 4 | Most powerful; confusing bills (surprise invoice events) and the famous us-yeast-1 outages |
| Azzure | Azure | Enterprise cloud | 6 | Bonus to enterprise deals, slower deploys |
| Goggle Cloud | Google Cloud | Data and Kubernetes specialist | 6 | Cheaper Kubernetes; sometimes shuts down a service you rely on |

### Payments and commerce

| Brand | Based on | Role in game | Era | Trade-off |
| --- | --- | --- | --- | --- |
| PayPail | PayPal | Simple payment button | 2 | Easiest setup, higher fees, occasional frozen-account event |
| Stryp | Stripe | Card payments and subscriptions | 2 | Smooth checkout (+conversion), % fee per sale |
| Shopifly | Shopify | Hosted store in one tap | 2 | Fast launch, monthly fee plus a cut. Leaving it for your own store in era 4 is a milestone, and in era 8 you become its rival |

### Data, code and operations

| Brand | Based on | Role in game | Era | Trade-off |
| --- | --- | --- | --- | --- |
| Let’s Encrypty | Let’s Encrypt | Free auto-renewing SSL | 2 | Removes the SSL expiry event |
| GitHut | GitHub | Code hosting | 3 | Unlocks automated tests and CI/CD |
| BackBlaise | Backblaze | Cheap backup storage | 3 | Cheap, but restores take longer |
| Reddish | Redis | In-memory cache | 4 | Big cut to database load |
| MangoDB | MongoDB | Document database | 5 | Scales easily, occasional data bug events |
| DataDoggo | Datadog | Monitoring and dashboards | 5 | Earlier event warnings, priced per server |
| BeeperDuty | PagerDuty | On-call alerts | 6 | Faster incident response while you are offline |

### Growth

| Brand | Based on | Role in game | Era | Trade-off |
| --- | --- | --- | --- | --- |
| Goggle Ads | Google Ads | Paid search traffic | 2 | Visitors who buy, rising cost per click |
| MetaBook Ads | Meta ads | Social ads | 3 | Cheap clicks, lower conversion |
| MailMonkey | Mailchimp | Email newsletters | 3 | Returning visitors, steady baseline traffic |
| Twillow | Twilio | SMS and push notifications | 5 | Better retention |

**How providers play**

- **Pricing tiers:** free tier, then per-use bills that grow with traffic, then upfront commitments that cut the per-second cost.
- **Provider outages are events:** when a provider goes down, everything on it goes down. Spreading across two providers (multi-cloud, era 8) protects you.
- **Lock-in:** more services from one provider earns a loyalty discount but makes its outages hurt more.
- **Migrations:** switching providers is a project with a cost, a progress bar and a risk of downtime partway through.
- **Endgame:** in era 9 you sell your own cloud services to rival startups and become a provider yourself.

Parody names keep the game clear of real trademarks; check the final names before any public release.

## Module 5: Traffic waves, threats and decay

Events are the tower-defence layer. Traffic spikes and attacks arrive as waves you can see coming, and the infrastructure you built beforehand decides whether you cash in or crash. Most events are opportunities: a viral spike is the biggest payday in the game if you have the capacity.

**How waves work**

- **Forecast bar.** A strip at the top shows upcoming known waves (Black Friday in 2 hours, a product launch, a newsletter feature) so the player can prepare, the way tower defence shows the next wave.
- **Surprise waves.** Viral posts, bot floods and attacks arrive with only a few seconds of warning. Monitoring upgrades lengthen that warning.
- **Threats scale with fame.** Attackers only notice you once you are worth attacking. Security bought early does nothing yet but pays off later: that is the future-proofing choice.
- **Tap to respond.** During an event, response buttons appear (roll back, block IP range, add emergency servers, enable “under attack” mode). Hired staff do these automatically once unlocked.

| Event | From era | What happens | Warning | Prepared by | Tap response |
| --- | --- | --- | --- | --- | --- |
| Front-page spike (“hug of death”) | 1 | 10x to 50x traffic for 2 to 5 minutes | Few seconds | Bandwidth, CDN, caching | Enable static mode |
| Search algorithm update | 3 | Organic traffic jumps or falls 30% for a day | None | Site speed, content quality | None, it is a long event |
| Bad deploy | 3 | Error rate climbs until fixed | None | Automated tests, CI/CD | Roll back |
| Disk full | 1 | Site goes down once storage hits 100% | Storage meter | Disk upgrades, object storage | Clear logs (temporary) |
| SSL certificate expires | 2 | Visitors see a warning, conversion halves | Countdown | Auto-renew upgrade | Renew (costs money) |
| Black Friday or launch day | 4 | 5x to 20x traffic for an hour, 2x conversion | Hours, on the forecast bar | Horizontal scaling, autoscaling | Add emergency servers |
| Scraper and bot flood | 5 | Fake traffic eats capacity, earns nothing | Short | Rate limiting, bot detection | Block IP range |
| Database corruption | 5 | Data lost since last backup, reputation hit | None | Backup tier | Restore from backup |
| DDoS attack | 6 | Huge junk traffic for minutes to an hour; grows with your fame | Short | Firewall, DDoS protection, proxy provider | “Under attack” mode |
| Data-centre outage | 7 | One zone or region goes dark | None | Multiple zones, multi-region, disaster recovery | Fail over |
| Security breach | 7 | Big reputation and churn hit, fines | None | Security tiers, audits | Incident response |
| Enterprise customer audit | 8 | Pass for a large MRR deal, fail and lose it | Days | Compliance, uptime history | None |

**Decay: neglect crashes the site**

If the player stops tending the site, things slowly go wrong on their own. This keeps the idle game from being fully hands-off and gives every return visit something to fix.

- Organic traffic keeps growing, so capacity that was fine yesterday is the bottleneck today.
- Storage fills with logs, uploads and database growth.
- Tech debt builds with each feature release, slowly raising compute per request until you refactor.
- Certificates, domains and software versions expire.
- Attack frequency rises as revenue rises.

A crash has two stages:

- **Short outage (within the grace period):** the site is down and main revenue pauses. Reputation drains, but no customers are lost, and one fix brings everything back. The grace period starts at about 15 minutes and is extended by upgrades (status page, BeeperDuty alerts, SRE on-call).
- **Long outage (past the grace period):** customers start leaving for good. Subscribers churn, merchants leave the platform, and the organic traffic baseline drops and must be regrown. Losses are capped at 25% of customers per absence, so returning to a disaster is painful but never hopeless.

The trickle income keeps flowing during an outage. Autoscaling, auto-renew and staff push the crash point further out, which is how late-game players earn longer idle stretches.

## Module 6: Pacing, economy and idle progress

The economy uses standard idle-game curves (exponential costs, milestone multipliers, a prestige reset) and is tuned so a full run to era 9 takes 4 to 6 weeks of casual play.

**Cost and output curves**

```latex
\text{cost}(n) = \text{base} \times g^{n} \qquad g = 1.07 \text{ to } 1.15
```

- Output grows linearly per level, with x2 milestone bonuses at levels 10, 25, 50 and 100. Milestones give a visible “aim for this” target.
- A cheap growth rate (1.07) suits things you buy many of (servers, content). A steep one (1.15) suits strong multipliers (SEO, code refactors).
- Each era’s costs start about 1,000x higher than the previous era’s, and its income makes the old era’s upgrades feel cheap again. That is the satisfying “I outgrew this” moment.

**Pacing rules**

- Always show the next goal and how long it will take at the current rate. Never more than about 5 minutes to the next affordable thing while actively playing.
- Era gates mix money with a skill condition (uptime, sellers, MRR) so players can’t just wait their way through.
- A run to the next era should get about 2 to 3x longer each era (see the era table), with offline progress covering most of the late-game wait.

**Offline progress**

- On return, simulate the time away at full speed until the first crash point (Module 5), then the site is down: the trickle income continues, and once the outage outlasts the grace period, customers start leaving. A “while you were away” summary shows earnings, events that hit, and what caused the crash.
- Base offline cap 4 hours, extended by upgrades (SRE on-call, autoscaling) up to 24 hours.
- Events resolve offline using whatever defences and staff the player has; unprotected events count as losses.

**Prestige: exit and start again**

At the era 9 IPO, or optionally earlier at an acquisition offer from era 6, the player sells the company. They keep Founder Experience points that give permanent bonuses (start with more cash, cheaper hires, better variants) and start a new startup with a new name and niche. Each run should reach era 9 roughly twice as fast as the last, so prestige feels like progress, not a do-over.

**Balancing tool**

Build a headless version of the sim that a simple bot plays (always buying the best value upgrade) at very high speed. It reports time to reach each era, so pacing changes can be checked in seconds instead of weeks of playtesting.

## Module 7: Graphics and UI

The screen centres on a live traffic map: requests flow as dots from visitors through your infrastructure, so bottlenecks and spikes are visible, not just numbers. Visual style is on hold until the inspiration references arrive; the layout below is a working draft.

**Startup setup screen (start of each run)**

- Name your startup and pick a domain (for example `bytebakery.com`).
- Choose what you sell from the era 1 variants, which sets your starting niche and flavour text.
- The name and niche appear everywhere: the browser-bar mock at the top of the map, fake reviews, news headlines during events.

**Main screen, portrait, top to bottom**

1. **Status bar:** cash, net $/s, visitors/s, uptime %, site status (Healthy, Slow, Down).
2. **Forecast strip:** upcoming waves and their countdowns.
3. **Traffic map (about half the screen):** visitors on the left, your stack in the middle (proxy, load balancer, servers, cache, database), revenue coins on the right. Green dots are served, amber are slow, red are dropped. The bottleneck component pulses. Tap a component to open its upgrades.
4. **Big action button:** the era’s tap action, with event responses replacing it during waves.
5. **Tab bar:** Build (compute, network, data), Code, Grow, Secure, Team, Stats.

**UI rules**

- Each upgrade card shows its cost, its effect in plain numbers (“+120 req/s”) and whether it fixes the current bottleneck.
- Numbers use short notation: 1.2K, 3.4M, 5.6B, then aa, ab and so on.
- Haptic tap feedback, satisfying sounds for purchases, and a clear alarm for crashes.
- One-handed play: everything important within thumb reach in the bottom two thirds.

**Waiting on you:** visual references (games, apps, art styles), colour mood, and whether the map should be abstract (nodes and lines), pixel art, or isometric server rooms.

## Build plan

Seven milestones, each ending with something playable on your phone. Gameplay comes before graphics, so the fun is proven before the art is built.

**M0: Phone skeleton (Module 1)**

- [ ] Single-file web app published as a private link, opened on the phone and added to the home screen
- [ ] Game loop, save and load, offline catch-up, debug panel, version label

**M1: Era 1 playable (Modules 2 and 4)**

- [ ] Startup setup screen (name, domain, niche)
- [ ] Traffic, capacity, bottleneck and revenue sim for bandwidth, compute and storage
- [ ] Tap button plus the era 1 upgrades from the data file
- [ ] Plain list UI with the status bar and bottleneck indicator

**M2: Waves and decay (Module 5)**

- [ ] Forecast strip and the front-page spike, disk full and SSL expiry events
- [ ] Decay over time and the soft crash, with the “while you were away” summary

**M3: Eras 2 to 4 (Module 3)**

- [ ] Era gates, conversion and product sales, the database, load balancer, CDN and caching
- [ ] First hires automating taps

**M4: Traffic map and graphics pass (Module 7)**

- [ ] Live traffic map with flowing request dots and a pulsing bottleneck
- [ ] Visual style from your inspiration references

**M5: Balancing tool (Module 6)**

- [ ] Headless bot that plays the sim fast and reports time to each era
- [ ] Tune costs so eras 1 to 4 hit their target times

**M6: Eras 5 to 9 and prestige**

- [ ] Remaining eras, security tier, multi-region, IPO and Founder Experience
- [ ] Move to a Git repo with auto-deploy (option B) if the single file gets unwieldy

## Open questions

**Decided**

- **Running costs:** one-off price plus small upkeep; trickle income means an untouched game always earns a little (Module 2).
- **Crashes:** both kinds. Short outages pause income, long outages lose customers for good (Module 5).
- **Brands:** real services appear as parody brands the player can use (Module 4b).

**Still open**

1. **Realism level:** should each upgrade card explain its concept in one line (“what is a load balancer”), or stay pure game?
2. **Branching:** one fixed path through the nine eras, or business variants per era that change how each run plays?
3. **Session target:** is a typical check-in 2 minutes on the train or 20 minutes on the couch?
4. **Endgame goal:** a personal project to play and tinker with, or something to publish on the app stores later? This decides how soon to move to option B and a native wrapper.
5. **Visual references:** which games or apps should it look and feel like?
