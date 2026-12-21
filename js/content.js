'use strict';

/* ============================================================
   CONTENT DATA — all balancing lives here, not in code
   ------------------------------------------------------------
   Balancing = editing the numbers below. The sim never hard-codes a
   game number; validateContent() checks this object at boot.

   MODIFIER  { stat, op, value }  — how anything changes a number
     op 'add'  : + value                  levelled rows: value * level
     op 'pct'  : x (1 + value), the pcts on one stat are summed first
                                          levelled rows: value * level
     op 'mult' : x value                  levelled rows: value ^ level
     final stat = (base + Σadd) * (1 + Σpct) * Πmult
     In events, value may be [min, max]: rolled when the event fires.
     In sliders, effects scale with the setting.

   stats     Every number the sim reads: 'group.name': { base, unit, desc, max? }.
             max: the most the stat can reach after modifiers (shares such as conversion rates).

   upgrades  One row per button (designdoc Module 4). Common fields:
               id, name, kind, era (first era it shows), cat (tab), desc
               planned: 'task-NN' -> defined, but hidden until that task builds its mechanic
             kind 'tap'      instant, free, manual. cooldown (s), onTap: [ops]
                             { op:'gain', target:'posts'|'health', value, max? }
                             { op:'burst', channel, duration, min?, perOrganic?, perSubscriber?,
                               scaleStat?, needs?: { subscribers }, needsMsg? }
                             { op:'mod', duration, effects }  modifiers for duration s (tapping again
                               while it runs restarts the clock, it doesn't stack)
                             channel: 'organic'|'referral'|'direct'|'paid', the traffic source
                             the burst counts as (reputation multiplies organic and referral)
                             A stat 'cooldown.<id>' scales the cooldown; 'auto.<id>' taps it
                             automatically (taps per second): staff, no cooldown. A timed 'mod' tap
                             is always on once staff tap it at least once per duration.
             kind 'levelled' buy again and again. cost(n) = baseCost * growth^n, n = levels owned.
                             growth 1.07 (things you buy many of) to 1.15 (strong multipliers) in eras 1-4 (validated).
                             add and pct effects x2 at each of progression.milestones (10, 25, 50, 100).
                             maxLevel (omit = unlimited), upkeep ($/s per level), effects
                             OR tiers: [{ name, era?, cost, upkeep, desc, effects }]:
                             level n uses tiers[n-1] only (tiers replace, not stack);
                             baseName names level 0.
             kind 'oneoff'   bought once. cost, upkeep ($/s), effects
             onBuy (levelled/oneoff): [{ op:'set', target, value }] run on each purchase
                             (e.g. a refactor clears tech debt). target: one of BUY_TARGETS.
                             levelled and oneoff rows may have
                               requires: [conditions] that must hold before it can be bought
                               group: rows sharing a group are alternatives: buying one removes the
                                      others (no refund), e.g. payment providers
             kind 'slider'   ongoing setting min..max by step; tapping cycles it. start (default min).
                             costPerSec and effects scale with the setting; costStat: a stat that
                             multiplies the cost. labels: one name per setting (min first).
                             show: [{ stat, label }] numbers the button shows (a price slider's $).
             cat 'team'      hires (designdoc Module 4 Team table): levelled rows whose effects are staff
                             stats: 'auto.<tap id>' (taps per second) or 'staff.levels.<cat>' (free levels
                             per second of the cheapest levelled, untiered, ungrouped row of that cat that
                             can be bought now; rows with noStaff: true are skipped, e.g. ones with a downside),
                           or 'staff.small' / 'staff.big' (on call: they answer events marked incident).
             upkeep ($/s) is charged every tick, but never more than the revenue that
             tick: net income never drops below the trickle (designdoc Module 2).
             validateContent() checks income.trickle beats the starting setup's upkeep.

   eras      id, name, business, earnsFrom, revenueModel, bottleneck,
             targetTime (s from run start), advanceWhen: [conditions] (all must hold),
             revenueModel: a key of revenueModels. Streams layer: in era n the site earns from
             the models of eras 1..n together, so earlier upgrades keep paying.
             variants: [{ id, name, desc, post, effects }] (startup setup screen, task-07)
               effects may mark the niche's drawback downside: true (the Niche know-how perk shrinks those)
               post: what one piece of content is called in this niche (flavour text)
               The era 1 variant picked at setup is the run's niche; its effects always apply.
             CONDITION { metric, gte } or { stat, gte }, optional for: seconds it must hold.
             Metrics are listed in METRIC_INFO below.
             Leaving era n also costs launchCost(n) = launchBase * costStep^(n-1) (the money half
             of every gate; the condition list is the skill half). An era's own launchCost ($)
             overrides the formula (tuned with tools/balance-bot.js).

   revenueModels  id: one of three kinds, or { name, planned: 'task-NN' }.
             per visitor { name, conversion, value, counts? }: revenue/s = served/s x stat[conversion] x stat[value].
                       counts: a metric that tallies conversions (e.g. 'sales' for the era 2 gate).
                       A resource with caps: <this id> caps these conversions (failed checkouts earn nothing).
             recurring { name, stock, value }: revenue/s = stocks[stock] x stat[value] (a month) / one game month.
                       Subscriptions: the stock grows and churns (see stocks); paused while the site is down.
             spare     { name, spare: 'compute', conversion, value }: selling your own cloud. revenue/s =
                       spare fixed capacity (servers you run minus demand) x stat[conversion] (share that
                       sells, at most 1) x stat[value] (price, as a share of what a unit earns your own site:
                       the other streams' revenue / demand), so it keeps pace however big the site is.

   resources id: { name, short? (chip label), era, caps?, per?, fleet? }: what the throughput sim loads each tick.
             Each needs a stat capacity.<id>. Three kinds:
               site     demand = visitors x perVisitor.<id>; over 100% visitors are dropped
               caps     caps: a revenue model id, per: stat (units per conversion). demand = its conversions x per;
                        over 100% the excess conversions fail (orders, bookings), everyone else is still served
               fleet    fleet: true. demand = owned servers online x their hosting model's `power`; over 100%
                        those servers only give the share of their capacity there is power for

   stocks    id: { name, era, join, churn, traffic? }: customers who stay (designdoc Module 3 eras 5-8).
             From its era: grows by fresh served/s (not direct visitors: they already know you) x stat[join], loses stat[churn] of itself a month, x (1 +
             stocks.repChurn x (1 - reputation)) (a slow, flaky site churns faster). traffic: a stat of
             direct visitors/s each one brings (two-sided marketplaces). Long outages lose them like subscribers.

   progression  costStep (era n content costs ~costStep^(n-1) x era 1's: the ~1,000x step),
             launchBase ($ to leave era 1), milestones + milestoneMult (levelled output steps), daySeconds (one game day: 'a day' and 'a month' metrics
             read the last game day), windowBuckets (slices of that rolling day).

   events    The event engine (designdoc Module 5): waves you can see coming on the forecast strip.
             id, name, era (first era it can happen), icon (forecast strip), desc
             trigger:   { type:'random', meanInterval, minGap? }   surprise: next one is minGap + an
                          exponential wait with mean (meanInterval - minGap) after the last ends
                        | { type:'threshold', metric, gte, warnAt? }  fires while metric >= gte and
                          ends by itself once it drops below; warnAt = forecast shows it from here
                        | { type:'countdown', every }   a clock that restarts when the event ends
                          (renewals); always on the forecast strip
                        | { type:'scheduled', every, first? }  known waves on a fixed cadence
                        | { type:'external' }   fired by a sim mechanic (hosting failures.event)
                        | { type:'once', at }   a scripted one-off: hits at `at` s into the run, once per run
                          (on the forecast strip from the start; a save loaded long past it just skips it)
             requires:  conditions that must all hold before the event can happen at all
             warning:   seconds, [min, max] or 'meter' (the forecast shows the metric instead)
                        Random and scheduled events sit on the forecast strip for this long before
                        they hit; a countdown turns amber this long before. x stat events.warningMult.
             duration:  seconds, [min, max] or null (until fixed: a response, or the threshold clears)
             effects:   modifiers active while it runs. [min, max] values are rolled when it is forecast.
             preparedBy: [{ upgrade, warning?, duration?, severity?, hint? }]: upgrades that change
                        the event. warning/duration/severity are pcts per level, summed per field
                        (severity scales how far each effect is from neutral). Hint-only rows just
                        tell the player what helps.
             preventedBy: conditions that stop it entirely (checked when it would be forecast or hit)
             responses: tap buttons shown while it runs:
                        { id, name, desc?, cost?, cooldown?, when?: 'active'|'warning'|'both',
                          endsEvent?, effects?, duration?: seconds | 'event', ops?: [{ op:'set', target, value }] }
                        effects last `duration` s, or until the event ends with 'event'.
                        endsEvent on a threshold event ends it only if the metric is back below gte.
             friendly:  true = good news (a free wave): the forecast strip shows it in green, not red
             threat:    true = an attack or incident: stat events.threatSeverity scales its effects and onHit
             incident:  'small'|'big': staff with stat staff.<small|big> >= 1 tap its first usable response
                        once it has run staff.respondDelay seconds (designdoc Module 4 Team: DevOps, SRE)
             onHit:     [{ op:'scale', target, value }] once when it hits: target x value (severity applies,
                        like effects). target: one of HIT_TARGETS (reputation, audience or a stock)
             passWhen:  conditions checked when it hits: all hold -> onPass ops run, else onFail (audits)
             CONDITION may also be { upgrade, gte } (levels owned).

   decay     (designdoc Module 5 'Decay') lives in stats: growth.organic (the search audience grows
             while the site is up), techDebt.* (each post adds compute per request until a refactor),
             storage.perVisitor (logs fill the disk), crash.* (the two-stage crash) and offline.cap.
             Expiries are countdown events (SSL, domain).

   hosting   Hosting models (designdoc Module 2): the same capacity bought different ways.
             targetLoad: the load elastic models (on-demand, serverless) scale to keep, below latency.slowAt
             spikeBill: { window (s, the running average of the bill), jump (x that average), min ($/s) }:
                        when the bill jumps that far the log warns of a spike bill
             models: [{ id, name, brand, era (unlocks), billing, desc, pros, cons, ... }]
               billing 'plan'      the starting shared host: its capacity is the capacity.* stats, grown by the
                                   upgrade row named in plan, times stat shared.speed (the 'noisy' event
                                   slows it while you still lean on shared hosting)
               billing 'flat'      servers bought one at a time. upfront ($ per server), running ($/s per server,
                                   billed while you own it, busy or idle), delay (s or [min, max] until it is online),
                                   capacity: { compute, bandwidth } per server, effects (modifiers per server online,
                                   e.g. management burden on health.decay), refund (share of upfront back on release),
                                   locked (true = can't be released), failures: { mtbf, repair } (s): hardware
                                   failure eligibility; each server online fails on average every mtbf seconds and
                                   is offline for repair seconds; event: an external event fired by each failure
               requires    conditions to turn it on (on-demand needs a load balancer)
               upStat      a stat multiplying its capacity: a provider outage (AWZ us-yeast-1) sets it to 0
               power       (flat) MW each server draws: the 'fleet' resource power (own data centres)
               billing 'ondemand'  instances start themselves to hold targetLoad, up to the cap the player sets.
                                   running ($/s per instance while it runs, x stat ondemand.costMult), spinUp (s,
                                   x stat ondemand.spinUpMult: containers, Kubernetes), capacity per instance
               billing 'serverless' takes whatever load is left above targetLoad, no limit. perRequest ($),
                                   coldBounce (share of its visitors who leave on a cold start), coldLatency (ms)
             Hosting bills count with upkeep: never more than the revenue that tick (net >= trickle).

   setup     Startup setup screen (task-07): names (🎲 ideas), domainSuffix (added to a bare
             domain), nameMax / domainMax (characters), effectLabels (short stat names shown
             on the niche cards).
   ============================================================ */
const CONTENT = {
  stats: {
    // Traffic (visitors/s) = organic + paid + referral + direct, then x traffic.spike
    'traffic.searchBase': { base: 0.5,  unit: 'visitors/s', desc: 'Search traffic with zero posts' },
    'traffic.perPost':    { base: 0.1,  unit: 'visitors/s', desc: 'Search traffic per post (posts ^ postPower)' },
    'traffic.postPower':  { base: 0.5,  unit: 'x',          desc: 'Diminishing returns on posts: traffic grows with posts to this power' },
    'traffic.organicMult':{ base: 1,    unit: 'x',          desc: 'Multiplier on search traffic (SEO, SSL)' },
    'traffic.paid':       { base: 0,    unit: 'visitors/s', desc: 'Visitors bought with ads' },
    'traffic.referralBase':{ base: 0.1, unit: 'visitors/s', desc: 'Visitors from links on other sites' },
    'traffic.referralPerPost':{ base: 0.02, unit: 'visitors/s', desc: 'Backlink traffic each post earns' },
    'traffic.referralMult':{ base: 1,   unit: 'x',          desc: 'Multiplier on referral traffic (affiliate program)' },
    'traffic.directBase': { base: 0.1,  unit: 'visitors/s', desc: 'Visitors who type the address' },
    'traffic.perSubscriber':{ base: 0.01, unit: 'visitors/s', desc: 'Returning visits each subscriber makes' },
    'traffic.spike':      { base: 1,    unit: 'x',          desc: 'Multiplier on all traffic (events)' },
    // Reputation 0..1: drifts toward the share of visitors served well, and multiplies organic and referral
    'reputation.start':   { base: 0.5,  unit: 'share',      desc: 'Reputation of a new site' },
    'reputation.minMult': { base: 0.5,  unit: 'x',          desc: 'Organic/referral multiplier at 0 reputation' },
    'reputation.maxMult': { base: 1.5,  unit: 'x',          desc: 'Organic/referral multiplier at full reputation' },
    'reputation.gainRate':{ base: 1 / 600, unit: '/s',      desc: 'How fast reputation climbs (share of the gap per s)' },
    'reputation.lossRate':{ base: 1 / 120, unit: '/s',      desc: 'How fast reputation falls (share of the gap per s)' },
    // Latency: fast below slowAt load; from slowAt to 100% latency climbs and visitors bounce
    'latency.base':       { base: 80,   unit: 'ms',         desc: 'Page load time when the site is fast' },
    'latency.slowMult':   { base: 10,   unit: 'x',          desc: 'Latency multiplier at 100% load' },
    'latency.slowAt':     { base: 0.7,  unit: 'share',      desc: 'Load where latency starts climbing' },
    'latency.maxBounce':  { base: 0.3,  unit: 'share',      desc: 'Share of visitors who bounce at 100% load' },
    // Capacity and per-visitor cost per resource. Load = visitors/s x per-visitor cost / capacity.
    'capacity.bandwidth': { base: 3,    unit: 'MB/s',       desc: 'Data the hosting plan can push' },
    'perVisitor.bandwidth':{ base: 1,   unit: 'MB',         desc: 'Data each visitor downloads' },
    'capacity.compute':   { base: 20,   unit: 'req/s',      desc: 'Requests the server can handle' },
    'perVisitor.compute': { base: 2,    unit: 'req',        desc: 'Requests each visitor makes' },
    'capacity.storage':   { base: 1,    unit: 'GB',         desc: 'Disk space; load = posts + logs / capacity' },
    'storage.perPost':    { base: 0.002,unit: 'GB',         desc: 'Disk each post uses' },
    'storage.perVisitor': { base: 0.000005, unit: 'GB',     desc: 'Log data each served visitor writes' },
    // Era 3: the database. Reads per visitor; caches cut them
    'capacity.database':  { base: 1000, unit: 'queries/s',  desc: 'Queries the database can answer (flat files to start)' },
    'perVisitor.database':{ base: 4,    unit: 'queries',    desc: 'Database reads each visitor causes' },
    // Era 4: checkout writes. Every order writes to the database; caches don't help, only a bigger primary and leaner writes
    'capacity.writes':    { base: 300,   unit: 'writes/s',   desc: 'Writes the database primary can commit' },
    'perOrder.writes':    { base: 4,    unit: 'writes',     desc: 'Writes each order makes (stock, order, payment, email)' },
    // Servers and load balancing (eras 2 and 4)
    'servers.computeMult':{ base: 1,    unit: 'x',          desc: 'Multiplier on the compute of the shared host and every server (CPU and RAM)' },
    'lb.spread':          { base: 0.7,  unit: 'share',      desc: 'Share of its capacity each server after the biggest gives (DNS round-robin; 1 with a load balancer)' },
    'lb.healthChecks':    { base: 0,    unit: 'flag',       desc: '1 = dead servers are pulled out of rotation automatically' },
    'site.up':            { base: 1,    unit: 'x',          desc: '0 while the site is down (events)' },
    'shared.speed':       { base: 1,    unit: 'x',          desc: 'Share of its capacity the shared host delivers (noisy neighbours)' },
    'uptime.window':      { base: 86400, unit: 's',         desc: 'Uptime % is a rolling average over about this long' },
    // Money
    // revenue/s = served/s x conversion x value (designdoc Module 2)
    'revenue.conversion': { base: 0.5,  unit: 'share',      desc: 'Share of served visitors who convert (era 1: see an ad)' },
    'revenue.value':      { base: 0.2,  unit: '$',          desc: 'Money per conversion (era 1: per ad view)' },
    'income.trickle':     { base: 0.01, unit: '$/s',        desc: 'Old posts and returning readers: always earned' },
    'revenue.mult':       { base: 1,    unit: 'x',          desc: 'Multiplier on every revenue stream (events)' },
    // Revenue models of later eras (they add to ad views, see revenueModels)
    'sales.conversion':   { base: 0.02, unit: 'share',      desc: 'Era 2: share of served visitors who buy an e-book', max: 0.15 },
    'sales.price':        { base: 12,   unit: '$',          desc: 'Era 2: e-book price' },
    'affiliate.conversion':{ base: 0.04, unit: 'share',     desc: 'Era 3: share of served visitors who buy through an affiliate link', max: 0.08 },
    'affiliate.value':    { base: 5,    unit: '$',          desc: 'Era 3: commission per affiliate purchase' },
    'orders.conversion':  { base: 0.03, unit: 'share',      desc: 'Era 4: share of served visitors who place an order', max: 0.15 },
    'orders.basket':      { base: 120,   unit: '$',          desc: 'Era 4: average basket size' },
    'ads.costMult':       { base: 1,    unit: 'x',          desc: 'Multiplier on what paid ads cost (rising cost per click)' },
    // Audience
    'newsletter.signupRate':{ base: 0.01, unit: 'share',    desc: 'Share of served visitors who subscribe', max: 0.02 },
    'newsletter.churn':   { base: 1 / 1800, unit: '/s',     desc: 'Share of subscribers who unsubscribe each second' },
    'burst.share':        { base: 1,    unit: 'x',          desc: 'Size of social share bursts' },
    // Health
    'health.decay':       { base: 0.25, unit: '%/s',        desc: 'Site health lost per second' },
    'health.capFloor':    { base: 0.4,  unit: 'share',      desc: 'Capacity left at 0% health (before DOWN)' },
    // Tap modifiers
    'cooldown.write':     { base: 1,    unit: 'x',          desc: 'Multiplier on the Write a post cooldown' },
    'auto.write':         { base: 0,    unit: 'taps/s',     desc: 'Posts written automatically' },
    // Staff (the Team tab): taps done for you, and free levels of one upgrade category
    'auto.newsletter':    { base: 0,    unit: 'taps/s',     desc: 'Newsletters sent automatically' },
    'auto.inbox':         { base: 0,    unit: 'taps/s',     desc: 'Buyer emails answered automatically' },
    'auto.tickets':       { base: 0,    unit: 'taps/s',     desc: 'Support tickets answered automatically' },
    'staff.levels.code':  { base: 0,    unit: 'levels/s',   desc: 'Free levels of code upgrades the developers ship' },
    // Flags
    'ssl.autoRenew':      { base: 0,    unit: 'flag',       desc: '1 = SSL renews itself (stops the expiry event)' },
    'domain.autoRenew':   { base: 0,    unit: 'flag',       desc: '1 = Domain renews itself (stops the expiry event)' },
    // Decay (designdoc Module 5): neglect slowly pushes the site toward a crash
    'growth.organic':     { base: 0.1 / 3600, unit: 'x/s',  desc: 'Search audience growth while the site is up (+10% an hour)' },
    'techDebt.perPost':   { base: 0.002, unit: 'share',     desc: 'Extra requests per visitor each post adds until you refactor' },
    'techDebt.max':       { base: 1,    unit: 'share',      desc: 'Most tech debt can add to requests per visitor' },
    // Crashes: within the grace period income pauses and reputation drains; past it customers leave
    'crash.grace':        { base: 15 * 60, unit: 's',       desc: 'Outage length before customers start leaving' },
    'crash.churnRate':    { base: 0.1 / 3600, unit: '/s',   desc: 'Share of customers lost per second past the grace period' },
    'crash.maxLoss':      { base: 0.25, unit: 'share',      desc: 'Most customers one outage can lose' },
    'offline.cap':        { base: 4 * 3600, unit: 's',      desc: 'Longest time away that is simulated (up to OFFLINE_CAP_MAX)' },
    // Events
    'events.warningMult': { base: 1,    unit: 'x',          desc: 'Multiplier on event warning time (monitoring)' },
    'site.secure':        { base: 1,    unit: 'x',          desc: '0 while the SSL certificate is expired (events)' },

    /* ---------- Eras 5-9 (designdoc Modules 3-5) ---------- */
    // Era 5: a booking marketplace. Buyers book (commission), sellers list (a stock that brings its own visitors)
    'bookings.conversion':{ base: 0.05, unit: 'share',      desc: 'Era 5: share of served visitors who book' },
    'bookings.commission':{ base: 3000, unit: '$',          desc: 'Era 5: your commission per booking' },
    'perBooking.jobs':    { base: 6,    unit: 'jobs',       desc: 'Background jobs each booking queues (emails, SMS, payment, calendar, search index)' },
    'capacity.queue':     { base: 2000, unit: 'jobs/s',     desc: 'Jobs the API and queue can get through (cron jobs on the web server to start)' },
    'sellers.signup':     { base: 3e-5, unit: 'share',      desc: 'Era 5: share of served visitors who sign up as sellers' },
    'sellers.churn':      { base: 1,    unit: '/month',     desc: 'Era 5: share of sellers who leave each month' },
    'traffic.perSeller':  { base: 2,    unit: 'visitors/s', desc: 'Visitors each seller brings with their listings (two-sided traffic)' },
    // Era 6: SaaS subscriptions (MRR, minus churn)
    'saas.signup':        { base: 0.02, unit: 'share',      desc: 'Era 6: share of served visitors who end a trial as paying customers' },
    'saas.price':         { base: 5e4,  unit: '$',          desc: 'Era 6: subscription price per customer a month' },
    'saas.churn':         { base: 0.04, unit: '/month',     desc: 'Era 6: share of customers who cancel each month' },
    // Era 8: a platform hosting other people's stores
    'merchants.signup':   { base: 2e-3, unit: 'share',      desc: 'Era 8: share of served visitors who open a store on your platform' },
    'merchants.fee':      { base: 1e6,  unit: '$',          desc: 'Era 8: platform fees and your cut of sales per merchant a month' },
    'merchants.churn':    { base: 0.03, unit: '/month',     desc: 'Era 8: share of merchants who leave each month' },
    'traffic.perMerchant':{ base: 0.002, unit: 'visitors/s', desc: 'Shoppers each merchant brings (traffic you don\'t control)' },
    'perVisitor.replication':{ base: 0, unit: 'syncs',      desc: 'Cross-region syncs each visitor causes (each region adds some)' },
    'capacity.replication':{ base: 1e9, unit: 'syncs/s',    desc: 'Cross-region syncs the data layer can keep consistent' },
    // Era 9: selling your own cloud, power for your own data centres, the IPO
    'cloud.price':        { base: 0.3,  unit: 'x',          desc: 'Era 9: what rivals pay for a spare req/s, as a share of what one earns your own site' },
    'cloud.sold':         { base: 0.5,  unit: 'share',      desc: 'Era 9: share of your spare capacity that rivals rent' },
    'capacity.power':     { base: 150,  unit: 'MW',         desc: 'Power your own data centres can draw' },
    'valuation.multiple': { base: 10,   unit: 'x',          desc: 'Valuation = yearly revenue x this (IPO)' },
    // Founder Experience perks (task-20): carried from run to run
    'start.cash':         { base: 10,   unit: '$',          desc: 'Cash in the bank when a run starts (Seed money; $10 fills the first minute with buys, task-31)' },
    'cost.team':          { base: 1,    unit: 'x',          desc: 'Multiplier on the price of every hire (Team tab)' },
    'gate.holdMult':      { base: 1,    unit: 'x',          desc: "Multiplier on how long an era goal must hold ('for' conditions)" },
    // Stocks: a slow, flaky site churns faster
    'stocks.repChurn':    { base: 2,    unit: 'x',          desc: 'Extra churn at 0 reputation (x1 at full reputation)' },
    // Attacks (designdoc Module 5): junk traffic loads every resource and earns nothing
    'traffic.junk':       { base: 0,    unit: 'x',          desc: 'Bot and attack traffic, per real visitor (events)' },
    'security.filter':    { base: 0,    unit: 'share',      desc: 'Share of bot and attack traffic blocked before it reaches you' },
    'events.threatSeverity':{ base: 1,  unit: 'x',          desc: 'Multiplier on the damage attacks and incidents do' },
    'awz.up':             { base: 1,    unit: 'x',          desc: '0 while AWZ is down (us-yeast-1 outage): AWZ capacity' },
    // Cloud tooling: containers and Kubernetes make autoscaling quicker and cheaper
    'ondemand.spinUpMult':{ base: 1,    unit: 'x',          desc: 'Multiplier on how long an on-demand instance takes to start' },
    'ondemand.costMult':  { base: 1,    unit: 'x',          desc: 'Multiplier on what an on-demand instance costs while it runs' },
    // On-call staff (the Team tab): they answer incidents for you
    'staff.small':        { base: 0,    unit: 'flag',       desc: '1 = small incidents (bad deploys, bot floods, dead servers) are answered for you' },
    'staff.big':          { base: 0,    unit: 'flag',       desc: '1 = big incidents (DDoS, outages, breaches) are answered for you' },
    'staff.respondDelay': { base: 30,   unit: 's',          desc: 'How long on-call staff take to answer an incident' },
  },

  upgrades: [
    // --- Tap actions (the action bar) and sliders (settings in the Business panel) ---
    { id: 'write', kind: 'tap', era: 1, cat: 'growth', name: 'Write a blog post', desc: '+permanent search traffic',
      cooldown: 4, onTap: [{ op: 'gain', target: 'posts', value: 1 }] },
    { id: 'share', kind: 'tap', era: 1, cat: 'growth', name: 'Share on social', desc: 'Traffic burst for 20s',
      cooldown: 25, onTap: [{ op: 'burst', channel: 'referral', duration: 20, min: 3, perOrganic: 2, scaleStat: 'burst.share' }] },
    { id: 'newsletter', kind: 'tap', era: 1, cat: 'growth', name: 'Send newsletter', desc: 'Subscribers visit for 30s',
      cooldown: 60, onTap: [{ op: 'burst', channel: 'direct', duration: 30, perSubscriber: 0.01, needs: { subscribers: 1 },
                              needsMsg: 'No subscribers yet. Get visitors first.' }] },
    { id: 'maintain', kind: 'tap', era: 1, cat: 'reliability', name: 'Do maintenance', desc: '+35% site health',
      cooldown: 3, onTap: [{ op: 'gain', target: 'health', value: 35, max: 100 }] },
    { id: 'ads', kind: 'slider', era: 1, cat: 'growth', name: 'Paid ads', desc: 'Toggle: buy visitors',
      min: 0, max: 1, step: 1, costPerSec: 0.15, costStat: 'ads.costMult', effects: [{ stat: 'traffic.paid', op: 'add', value: 2 }] },

    // --- Network ---
    { id: 'bandwidth', kind: 'levelled', era: 1, cat: 'network', name: 'Bandwidth plan', desc: '+2 MB/s bandwidth',
      baseCost: 5, growth: 1.15, upkeep: 0.01, effects: [{ stat: 'capacity.bandwidth', op: 'add', value: 2 }] },
    { id: 'netport', kind: 'levelled', era: 3, cat: 'network', name: 'Faster network port', desc: '+300 MB/s bandwidth',
      baseCost: 1e5, growth: 1.1, upkeep: 2, effects: [{ stat: 'capacity.bandwidth', op: 'add', value: 300 }] },
    { id: 'gzip', kind: 'levelled', era: 1, cat: 'network', name: 'Gzip and minify', desc: '-12% data per visitor',
      baseCost: 40, growth: 1.15, maxLevel: 3, upkeep: 0, effects: [{ stat: 'perVisitor.bandwidth', op: 'mult', value: 0.88 }] },

    // --- Compute ---
    // The shared hosting plan. Bigger machines (VPS, dedicated, cloud, owned) are hosting models: see CONTENT.hosting
    { id: 'hosting', kind: 'levelled', era: 1, cat: 'compute', name: 'Shared hosting plan', baseName: 'GoGrandad Shared Basic',
      tiers: [
        { name: 'GoGrandad Shared Plus',     era: 1, cost: 60,    upkeep: 0.02, desc: '+20 req/s',
          effects: [{ stat: 'capacity.compute', op: 'add', value: 20 }] },
        { name: 'GoGrandad Shared Business', era: 1, cost: 400,   upkeep: 0.08, desc: '+60 req/s',
          effects: [{ stat: 'capacity.compute', op: 'add', value: 60 }] },
      ] },

    // --- Data and storage ---
    { id: 'disk', kind: 'levelled', era: 1, cat: 'data', name: 'Disk space', desc: '+1 GB storage',
      baseCost: 20, growth: 1.07, upkeep: 0.005, effects: [{ stat: 'capacity.storage', op: 'add', value: 1 }] },
    { id: 'storagearray', kind: 'levelled', era: 3, cat: 'data', name: 'Storage array', desc: '+100 GB storage',
      baseCost: 1e5, growth: 1.1, upkeep: 1, effects: [{ stat: 'capacity.storage', op: 'add', value: 100 }] },
    { id: 'logrotate', kind: 'oneoff', era: 3, cat: 'data', name: 'Log rotation', desc: 'Old logs are zipped and pruned: -80% log data per visitor',
      cost: 2e5, upkeep: 1, effects: [{ stat: 'storage.perVisitor', op: 'mult', value: 0.2 }] },

    // --- Code and engineering ---
    { id: 'refactor', kind: 'levelled', era: 1, cat: 'code', name: 'Refactor code', desc: '-3% requests per visitor, clears tech debt',
      baseCost: 40, growth: 1.15, upkeep: 0, effects: [{ stat: 'perVisitor.compute', op: 'mult', value: 0.97 }],
      onBuy: [{ op: 'set', target: 'techDebt', value: 0 }] },
    { id: 'wordpresto', kind: 'oneoff', era: 1, cat: 'code', name: 'WordPresto CMS',
      desc: 'Posts take half the time, but plugins add +25% requests per visitor',
      cost: 75, upkeep: 0.01, effects: [
        { stat: 'cooldown.write', op: 'pct', value: -0.5 },
        { stat: 'perVisitor.compute', op: 'pct', value: 0.25 },
      ] },

    // --- Growth and marketing ---
    { id: 'seo', kind: 'levelled', era: 1, cat: 'growth', name: 'SEO tweaks', desc: '+3% search traffic',
      baseCost: 15, growth: 1.15, maxLevel: 25, upkeep: 0.005, effects: [{ stat: 'traffic.organicMult', op: 'pct', value: 0.03 }] },
    { id: 'adlayout', kind: 'levelled', era: 1, cat: 'growth', name: 'Better ad placement', desc: '+3% $ per ad view',
      baseCost: 25, growth: 1.15, maxLevel: 25, upkeep: 0, effects: [{ stat: 'revenue.value', op: 'pct', value: 0.03 }] },
    { id: 'signup', kind: 'levelled', era: 1, cat: 'growth', name: 'Newsletter signup form', desc: '+50% signups',
      baseCost: 20, growth: 1.15, upkeep: 0, effects: [{ stat: 'newsletter.signupRate', op: 'pct', value: 0.5 }] },
    { id: 'social', kind: 'levelled', era: 1, cat: 'growth', name: 'Social media presence', desc: '+3% share bursts',
      baseCost: 30, growth: 1.15, maxLevel: 25, upkeep: 0.005, effects: [{ stat: 'burst.share', op: 'pct', value: 0.03 }] },
    { id: 'adtarget', kind: 'levelled', era: 1, cat: 'growth', name: 'Ad targeting', desc: '+10% visitors per ad $',
      baseCost: 30, growth: 1.15, maxLevel: 25, upkeep: 0, effects: [{ stat: 'traffic.paid', op: 'pct', value: 0.1 }] },

    // --- Reliability and security ---
    { id: 'ssl', kind: 'levelled', era: 1, cat: 'reliability', name: 'SSL certificate', baseName: 'No SSL',
      tiers: [
        { name: 'SSL certificate', cost: 50,  upkeep: 0.005, desc: '+10% search traffic (trust)',
          effects: [{ stat: 'traffic.organicMult', op: 'pct', value: 0.1 }] },
        { name: 'Auto-renewing SSL', cost: 150, upkeep: 0.01, desc: 'Never expires',
          effects: [{ stat: 'traffic.organicMult', op: 'pct', value: 0.1 }, { stat: 'ssl.autoRenew', op: 'add', value: 1 }] },
      ] },
    { id: 'domainrenew', kind: 'oneoff', era: 1, cat: 'reliability', name: 'Domain auto-renew', desc: 'The domain never expires',
      cost: 80, upkeep: 0.002, effects: [{ stat: 'domain.autoRenew', op: 'add', value: 1 }] },
    { id: 'autoupdate', kind: 'levelled', era: 1, cat: 'reliability', name: 'Auto-updates', desc: '-20% health decay',
      baseCost: 40, growth: 1.15, maxLevel: 4, upkeep: 0, effects: [{ stat: 'health.decay', op: 'pct', value: -0.2 }] },

    // --- Team (the idle automation layer, designdoc Module 4): hires do taps or level upgrades for you ---
    { id: 'writer', kind: 'levelled', era: 1, cat: 'team', name: 'Freelance writer', desc: 'Writes a post every 60s (each level)',
      baseCost: 100, growth: 1.15, upkeep: 0.02, effects: [{ stat: 'auto.write', op: 'add', value: 1 / 60 }] },
    { id: 'assistant', kind: 'levelled', era: 2, cat: 'team', name: 'Virtual assistant',
      desc: 'Keeps buyer emails answered and sends a newsletter every 2 min (each level)',
      baseCost: 4000, growth: 1.15, upkeep: 0.4, effects: [
        { stat: 'auto.inbox', op: 'add', value: 1 / 50 }, { stat: 'auto.newsletter', op: 'add', value: 1 / 120 }] },
    { id: 'developer', kind: 'levelled', era: 3, cat: 'team', name: 'Developer',
      desc: 'Ships a free level of your cheapest code upgrade every 10 min (each level)',
      baseCost: 3e5, growth: 1.15, upkeep: 5, effects: [{ stat: 'staff.levels.code', op: 'add', value: 1 / 600 }] },
    { id: 'support', kind: 'levelled', era: 4, cat: 'team', name: 'Support agent',
      desc: 'Keeps support tickets answered; -15% customers lost in long outages (each level)',
      baseCost: 6e7, growth: 1.15, maxLevel: 5, upkeep: 300, effects: [
        { stat: 'auto.tickets', op: 'add', value: 1 / 50 }, { stat: 'crash.churnRate', op: 'pct', value: -0.15 }] },

    /* ---------- Era 2: Side Hustle (e-book sales; costs ~1,000x era 1) ---------- */
    { id: 'sale', kind: 'tap', era: 2, cat: 'growth', name: 'Run a sale', desc: '45s: +80% buyers, -20% price',
      cooldown: 120, onTap: [{ op: 'mod', duration: 45, effects: [
        { stat: 'sales.conversion', op: 'pct', value: 0.8 }, { stat: 'sales.price', op: 'pct', value: -0.2 },
        { stat: 'orders.conversion', op: 'pct', value: 0.8 }, { stat: 'orders.basket', op: 'pct', value: -0.2 }] }] },
    { id: 'inbox', kind: 'tap', era: 2, cat: 'growth', name: 'Answer buyer emails', desc: '60s: +15% buyers (quick replies sell)',
      cooldown: 20, onTap: [{ op: 'mod', duration: 60, effects: [
        { stat: 'sales.conversion', op: 'pct', value: 0.15 }, { stat: 'orders.conversion', op: 'pct', value: 0.1 }] }] },
    { id: 'price', kind: 'slider', era: 2, cat: 'growth', name: 'Pricing', desc: 'Tap to change your prices',
      min: -2, max: 2, step: 1, start: 0, costPerSec: 0,
      labels: ['Bargain', 'Cheap', 'Standard', 'Premium', 'Luxury'],
      show: [{ stat: 'sales.price', label: 'each' }, { stat: 'sales.conversion', label: 'buy' }],
      effects: [{ stat: 'sales.price', op: 'pct', value: 0.25 }, { stat: 'sales.conversion', op: 'pct', value: -0.15 },
                { stat: 'orders.basket', op: 'pct', value: 0.15 }, { stat: 'orders.conversion', op: 'pct', value: -0.1 }] },
    // Payment providers (designdoc Module 4b): one at a time, buying another replaces it
    { id: 'paypail', kind: 'oneoff', era: 2, cat: 'growth', group: 'payments', name: 'PayPail button',
      desc: 'Easiest setup: +15% buyers, but 5% fees and the odd frozen account',
      cost: 600, upkeep: 0, effects: [{ stat: 'sales.conversion', op: 'pct', value: 0.15 }, { stat: 'sales.price', op: 'pct', value: -0.05 }] },
    { id: 'stryp', kind: 'oneoff', era: 2, cat: 'growth', group: 'payments', name: 'Stryp checkout',
      desc: 'Smooth card checkout: +35% buyers, 3% fees',
      cost: 8000, upkeep: 0, effects: [
        { stat: 'sales.conversion', op: 'pct', value: 0.35 }, { stat: 'sales.price', op: 'pct', value: -0.03 },
        { stat: 'orders.conversion', op: 'pct', value: 0.1 }, { stat: 'orders.basket', op: 'pct', value: -0.03 }] },
    { id: 'shopifly', kind: 'oneoff', era: 2, cat: 'growth', group: 'payments', name: 'Shopifly store',
      desc: 'A hosted store in one tap: +60% buyers, but a monthly fee and an 8% cut',
      cost: 30000, upkeep: 4, effects: [
        { stat: 'sales.conversion', op: 'pct', value: 0.6 }, { stat: 'sales.price', op: 'pct', value: -0.08 },
        { stat: 'orders.conversion', op: 'pct', value: 0.25 }, { stat: 'orders.basket', op: 'pct', value: -0.08 }] },
    { id: 'abtest', kind: 'levelled', era: 2, cat: 'growth', name: 'A/B tests', desc: '+10% buyers (every product)',
      baseCost: 3000, growth: 1.15, maxLevel: 10, upkeep: 0.2, effects: [
        { stat: 'sales.conversion', op: 'pct', value: 0.1 }, { stat: 'affiliate.conversion', op: 'pct', value: 0.1 },
        { stat: 'orders.conversion', op: 'pct', value: 0.1 }] },
    { id: 'googleads', kind: 'levelled', era: 2, cat: 'growth', name: 'Goggle Ads campaigns', desc: '+200% visitors from paid ads, +100% ad cost',
      baseCost: 2500, growth: 1.15, maxLevel: 10, upkeep: 0, effects: [{ stat: 'traffic.paid', op: 'pct', value: 2 }, { stat: 'ads.costMult', op: 'pct', value: 1 }] },
    { id: 'imageopt', kind: 'levelled', era: 2, cat: 'network', name: 'Image optimisation', desc: '-10% data per visitor',
      baseCost: 2000, growth: 1.15, maxLevel: 5, upkeep: 0.1, effects: [{ stat: 'perVisitor.bandwidth', op: 'mult', value: 0.9 }] },
    { id: 'lazyload', kind: 'levelled', era: 2, cat: 'code', name: 'Lazy loading', desc: '-8% data and -4% requests per visitor',
      baseCost: 5000, growth: 1.15, maxLevel: 3, upkeep: 0, effects: [
        { stat: 'perVisitor.bandwidth', op: 'mult', value: 0.92 }, { stat: 'perVisitor.compute', op: 'mult', value: 0.96 }] },
    { id: 'cpuram', kind: 'levelled', era: 2, cat: 'compute', name: 'CPU and RAM upgrade', desc: '+5% compute on every server (vertical scaling)',
      baseCost: 2000, growth: 1.1, upkeep: 0.3, effects: [{ stat: 'servers.computeMult', op: 'pct', value: 0.05 }] },

    /* ---------- Era 3: Content Empire (the database appears; costs ~1,000x era 2) ---------- */
    { id: 'guestpost', kind: 'tap', era: 3, cat: 'growth', name: 'Pitch a guest post', desc: 'Backlink burst for 40s',
      cooldown: 120, onTap: [{ op: 'burst', channel: 'referral', duration: 40, min: 30, perOrganic: 3 }] },
    { id: 'cachettl', kind: 'slider', era: 3, cat: 'data', name: 'Cache aggressiveness', desc: 'Tap: longer caching',
      min: 0, max: 3, step: 1, costPerSec: 0,
      labels: ['Off', 'Short', 'Long', 'Aggressive'],
      show: [{ stat: 'perVisitor.database', label: 'queries' }, { stat: 'affiliate.conversion', label: 'buy' }],
      // Faster, but stale pages (old prices, sold-out stock) lose some buyers (designdoc Module 4 sliders)
      effects: [{ stat: 'perVisitor.database', op: 'mult', value: 0.8 }, { stat: 'perVisitor.compute', op: 'mult', value: 0.92 },
                { stat: 'affiliate.conversion', op: 'pct', value: -0.05 }, { stat: 'orders.conversion', op: 'pct', value: -0.05 }] },
    { id: 'database', kind: 'levelled', era: 3, cat: 'data', name: 'Database', baseName: 'Flat files',
      tiers: [
        { name: 'SQL on the web server', era: 3, cost: 5e4, upkeep: 5, desc: '+3K queries/s',
          effects: [{ stat: 'capacity.database', op: 'add', value: 3000 }] },
        { name: 'Dedicated database server', era: 3, cost: 2e6, upkeep: 60, desc: '+25K queries/s, +200 writes/s',
          effects: [{ stat: 'capacity.database', op: 'add', value: 25000 }, { stat: 'capacity.writes', op: 'add', value: 200 }] },
        { name: 'Managed database (AWZ)', era: 4, cost: 5e7, upkeep: 2000, desc: '+300K queries/s, +2.5K writes/s',
          effects: [{ stat: 'capacity.database', op: 'add', value: 300000 }, { stat: 'capacity.writes', op: 'add', value: 2500 }] },
      ] },
    { id: 'pagecache', kind: 'levelled', era: 3, cat: 'data', name: 'Page cache', desc: '-15% database queries per visitor',
      baseCost: 1e5, growth: 1.15, maxLevel: 5, upkeep: 2, effects: [
        { stat: 'perVisitor.database', op: 'mult', value: 0.85 }, { stat: 'perVisitor.compute', op: 'mult', value: 0.95 }] },
    { id: 'dbmemory', kind: 'levelled', era: 3, cat: 'data', name: 'Database memory', desc: '+1K queries/s (more of the data in RAM)',
      baseCost: 2e5, growth: 1.12, upkeep: 2, effects: [{ stat: 'capacity.database', op: 'add', value: 1000 }] },
    { id: 'queryopt', kind: 'levelled', era: 3, cat: 'code', name: 'Query optimisation', desc: '-8% database queries per visitor',
      baseCost: 3e5, growth: 1.15, maxLevel: 10, upkeep: 0, effects: [{ stat: 'perVisitor.database', op: 'mult', value: 0.92 }] },
    { id: 'plugins', kind: 'levelled', era: 3, cat: 'code', name: 'CMS plugins', noStaff: true, // a trade-off: staff leave it to you
      desc: '+15% affiliate buyers, but +10% requests and +10% queries per visitor',
      baseCost: 2e5, growth: 1.15, upkeep: 1, effects: [
        { stat: 'affiliate.conversion', op: 'pct', value: 0.15 },
        { stat: 'perVisitor.compute', op: 'pct', value: 0.1 }, { stat: 'perVisitor.database', op: 'pct', value: 0.1 }] },
    { id: 'contentstrategy', kind: 'levelled', era: 3, cat: 'growth', name: 'Content strategy', desc: '+5% traffic per post',
      baseCost: 4e5, growth: 1.15, maxLevel: 25, upkeep: 2, effects: [
        { stat: 'traffic.perPost', op: 'pct', value: 0.05 }, { stat: 'traffic.referralPerPost', op: 'pct', value: 0.05 }] },
    { id: 'nichesite', kind: 'levelled', era: 3, cat: 'growth', name: 'Niche site', desc: '+1 search visitor/s and +0.5% search traffic (another blog in your network)',
      baseCost: 1e5, growth: 1.07, upkeep: 1, effects: [{ stat: 'traffic.searchBase', op: 'add', value: 1 }, { stat: 'traffic.organicMult', op: 'pct', value: 0.005 }] },
    { id: 'affiliatedeals', kind: 'levelled', era: 3, cat: 'growth', name: 'Better affiliate deals', desc: '+3% commission',
      baseCost: 3e5, growth: 1.12, upkeep: 0, effects: [{ stat: 'affiliate.value', op: 'pct', value: 0.03 }] },
    { id: 'mailmonkey', kind: 'oneoff', era: 3, cat: 'growth', name: 'MailMonkey email list',
      desc: '+100% signups, subscribers visit 50% more often', cost: 1.5e5, upkeep: 8, effects: [
        { stat: 'newsletter.signupRate', op: 'pct', value: 1 }, { stat: 'traffic.perSubscriber', op: 'pct', value: 0.5 }] },
    { id: 'metabook', kind: 'levelled', era: 3, cat: 'growth', name: 'MetaBook Ads', desc: 'Cheap clicks: +1,000% ad visitors, +400% ad cost',
      baseCost: 5e5, growth: 1.15, maxLevel: 10, upkeep: 0, effects: [{ stat: 'traffic.paid', op: 'pct', value: 10 }, { stat: 'ads.costMult', op: 'pct', value: 4 }] },

    /* ---------- Era 4: Online Store (horizontal scaling, CDN, checkout writes; costs ~1,000x era 3) ---------- */
    { id: 'tickets', kind: 'tap', era: 4, cat: 'reliability', name: 'Answer support tickets',
      desc: '60s: reputation climbs 2x faster, +5% orders', cooldown: 20, onTap: [{ op: 'mod', duration: 60, effects: [
        { stat: 'reputation.gainRate', op: 'pct', value: 1 }, { stat: 'orders.conversion', op: 'pct', value: 0.05 }] }] },
    { id: 'loadbalancer', kind: 'levelled', era: 4, cat: 'compute', name: 'Load balancer', baseName: 'None (DNS round-robin)',
      tiers: [
        { name: 'Load balancer', era: 4, cost: 5e7, upkeep: 500, desc: 'Every server gives full capacity; dead ones are pulled out',
          effects: [{ stat: 'lb.spread', op: 'add', value: 0.3 }, { stat: 'lb.healthChecks', op: 'add', value: 1 }] },
        { name: 'Global load balancer', era: 4, cost: 3e9, upkeep: 8000, desc: '+10% server compute, +5% orders (no lost carts)',
          effects: [{ stat: 'lb.spread', op: 'add', value: 0.3 }, { stat: 'lb.healthChecks', op: 'add', value: 1 },
                    { stat: 'servers.computeMult', op: 'pct', value: 0.1 }, { stat: 'orders.conversion', op: 'pct', value: 0.05 }] },
      ] },
    { id: 'cdn', kind: 'oneoff', era: 4, cat: 'network', name: 'Cloudflair CDN',
      desc: 'Static files from the edge: -60% data and -20% requests per visitor, faster pages',
      cost: 1e8, upkeep: 1000, effects: [
        { stat: 'perVisitor.bandwidth', op: 'mult', value: 0.4 }, { stat: 'perVisitor.compute', op: 'mult', value: 0.8 },
        { stat: 'latency.base', op: 'pct', value: -0.3 }] },
    { id: 'cdnregions', kind: 'levelled', era: 4, cat: 'network', name: 'CDN regions', desc: '-8% data per visitor, faster pages',
      requires: [{ upgrade: 'cdn', gte: 1 }],
      baseCost: 2e8, growth: 1.15, maxLevel: 10, upkeep: 200, effects: [
        { stat: 'perVisitor.bandwidth', op: 'mult', value: 0.92 }, { stat: 'latency.base', op: 'pct', value: -0.03 }] },
    { id: 'reddish', kind: 'levelled', era: 4, cat: 'data', name: 'Reddish in-memory cache', desc: '-20% database reads (not checkout writes)',
      baseCost: 8e7, growth: 1.15, maxLevel: 10, upkeep: 300, effects: [{ stat: 'perVisitor.database', op: 'mult', value: 0.8 }] },
    { id: 'dbprimary', kind: 'levelled', era: 4, cat: 'data', name: 'Bigger database primary', desc: '+400 writes/s (until sharding in era 7)',
      baseCost: 3e7, growth: 1.12, upkeep: 400, effects: [{ stat: 'capacity.writes', op: 'add', value: 400 }] },
    { id: 'writetuning', kind: 'levelled', era: 4, cat: 'code', name: 'Batch and index writes', desc: '-10% writes per order',
      baseCost: 1.5e8, growth: 1.15, maxLevel: 10, upkeep: 0, effects: [{ stat: 'perOrder.writes', op: 'mult', value: 0.9 }] },
    { id: 'hostedcheckout', kind: 'oneoff', era: 4, cat: 'growth', name: 'Stryp hosted checkout',
      desc: 'Payment happens on Stryp\'s page: -25% writes per order, +10% orders, 2.9% fee',
      cost: 2e8, upkeep: 0, effects: [
        { stat: 'perOrder.writes', op: 'pct', value: -0.25 }, { stat: 'orders.conversion', op: 'pct', value: 0.1 },
        { stat: 'orders.basket', op: 'pct', value: -0.029 }] },
    { id: 'listings', kind: 'levelled', era: 4, cat: 'growth', name: 'Marketplace listing', desc: '+200 shoppers/s and +1% referral traffic (your products on another marketplace)',
      baseCost: 3e7, growth: 1.07, upkeep: 50, effects: [{ stat: 'traffic.directBase', op: 'add', value: 200 }, { stat: 'traffic.referralMult', op: 'pct', value: 0.01 }] },
    { id: 'upsells', kind: 'levelled', era: 4, cat: 'growth', name: 'Upsells and bundles', desc: '+3% basket size',
      baseCost: 1e8, growth: 1.07, upkeep: 0, effects: [{ stat: 'orders.basket', op: 'pct', value: 0.03 }] },
    { id: 'affiliateprogram', kind: 'levelled', era: 4, cat: 'growth', name: 'Affiliate program',
      desc: '+50% referral traffic, pays out 3% of revenue',
      baseCost: 1.5e8, growth: 1.15, maxLevel: 5, upkeep: 0, effects: [
        { stat: 'traffic.referralMult', op: 'pct', value: 0.5 }, { stat: 'revenue.mult', op: 'pct', value: -0.03 }] },
    { id: 'monitoring', kind: 'levelled', era: 4, cat: 'reliability', name: 'Monitoring and alerts', desc: '+20% warning before waves',
      baseCost: 6e7, growth: 1.15, maxLevel: 5, upkeep: 100, effects: [{ stat: 'events.warningMult', op: 'pct', value: 0.2 }] },

    /* ---------- Era 5: Marketplace (API and queue throughput; costs ~1,000x era 4) ----------
       Bookings queue background jobs: past the queue's capacity bookings fail (like checkout writes).
       Sellers are a stock that brings its own visitors. Upkeep runs ~1e-5 of the price per second. */
    { id: 'outreach', kind: 'tap', era: 5, cat: 'growth', name: 'Seller outreach', desc: '60s: +100% seller signups',
      cooldown: 90, onTap: [{ op: 'mod', duration: 60, effects: [{ stat: 'sellers.signup', op: 'pct', value: 1 }] }] },
    { id: 'pr', kind: 'tap', era: 5, cat: 'growth', name: 'PR campaign', desc: 'Press and influencers: a big burst for 60s',
      cooldown: 300, onTap: [{ op: 'burst', channel: 'referral', duration: 60, min: 1000, perOrganic: 4 }] },
    { id: 'apigateway', kind: 'levelled', era: 5, cat: 'network', name: 'API gateway', baseName: 'None (the app calls the servers)',
      tiers: [
        { name: 'API gateway', era: 5, cost: 3e10, upkeep: 3e5, desc: '+100% queue throughput, blocks 10% of bot traffic',
          effects: [{ stat: 'capacity.queue', op: 'pct', value: 1 }, { stat: 'security.filter', op: 'add', value: 0.1 }] },
        { name: 'API gateway with auth and rate limits', era: 6, cost: 3e13, upkeep: 3e8, desc: '+300% queue throughput, blocks 20% of bot traffic',
          effects: [{ stat: 'capacity.queue', op: 'pct', value: 3 }, { stat: 'security.filter', op: 'add', value: 0.2 }] },
      ] },
    { id: 'mq', kind: 'oneoff', era: 5, cat: 'compute', name: 'Message queue (AWZ Simple Queue)',
      desc: 'Slow work moves off the request path: +50M jobs/s, -10% requests per visitor',
      cost: 2e10, upkeep: 2e5, effects: [{ stat: 'capacity.queue', op: 'add', value: 5e7 }, { stat: 'perVisitor.compute', op: 'pct', value: -0.1 }] },
    { id: 'workers', kind: 'levelled', era: 5, cat: 'compute', name: 'Background workers', desc: '+20M jobs/s',
      requires: [{ upgrade: 'mq', gte: 1 }],
      baseCost: 1e10, growth: 1.12, upkeep: 1e5, effects: [{ stat: 'capacity.queue', op: 'add', value: 2e7 }] },
    { id: 'async', kind: 'levelled', era: 5, cat: 'code', name: 'Multi-threading and async workers',
      desc: '+30% compute on every server, +20% queue throughput',
      baseCost: 5e10, growth: 1.5, maxLevel: 10, upkeep: 0, effects: [
        { stat: 'servers.computeMult', op: 'pct', value: 0.3 }, { stat: 'capacity.queue', op: 'pct', value: 0.2 }] },
    { id: 'replicas', kind: 'levelled', era: 5, cat: 'data', name: 'Read replicas', desc: '+20M queries/s',
      baseCost: 2e10, growth: 1.15, upkeep: 2e5, effects: [{ stat: 'capacity.database', op: 'add', value: 2e7 }] },
    { id: 'objectstorage', kind: 'oneoff', era: 5, cat: 'data', name: 'Object storage (AWZ Bucket)',
      desc: 'Uploads and logs go to cheap storage: +1M GB, and logs no longer fill your disk',
      cost: 4e10, upkeep: 1e5, effects: [{ stat: 'capacity.storage', op: 'add', value: 1e6 }, { stat: 'storage.perVisitor', op: 'mult', value: 0 }] },
    { id: 'mangodb', kind: 'oneoff', era: 5, cat: 'data', name: 'MangoDB document store',
      desc: 'Scales easily: +5M queries/s, +500 writes/s, but the odd data bug',
      cost: 6e10, upkeep: 4e5, effects: [{ stat: 'capacity.database', op: 'add', value: 5e6 }, { stat: 'capacity.writes', op: 'add', value: 500 }] },
    { id: 'backups', kind: 'levelled', era: 5, cat: 'reliability', name: 'Backups', baseName: 'None',
      tiers: [
        { name: 'Nightly backups (BackBlaise)', era: 5, cost: 1e10, upkeep: 5e4, desc: '-25% damage from data loss', effects: [] },
        { name: 'Point-in-time recovery', era: 6, cost: 1e13, upkeep: 5e7, desc: '-50% damage from data loss', effects: [] },
        { name: 'Cross-region backups', era: 8, cost: 1e19, upkeep: 5e13, desc: '-75% damage from data loss, +5 min grace',
          effects: [{ stat: 'crash.grace', op: 'add', value: 300 }] },
      ] },
    { id: 'twillow', kind: 'oneoff', era: 5, cat: 'growth', name: 'Twillow SMS and push',
      desc: 'Reminders and alerts: -25% seller churn, +10% bookings, +10% jobs per booking',
      cost: 3e10, upkeep: 3e5, effects: [
        { stat: 'sellers.churn', op: 'pct', value: -0.25 }, { stat: 'bookings.conversion', op: 'pct', value: 0.1 },
        { stat: 'perBooking.jobs', op: 'pct', value: 0.1 }] },
    { id: 'mobileapp', kind: 'oneoff', era: 5, cat: 'growth', name: 'Mobile app',
      desc: '+30% referral visitors, +20% bookings, but +20% jobs per booking',
      cost: 5e10, upkeep: 5e5, effects: [
        { stat: 'traffic.referralMult', op: 'pct', value: 0.3 }, { stat: 'bookings.conversion', op: 'pct', value: 0.2 },
        { stat: 'perBooking.jobs', op: 'pct', value: 0.2 }] },
    { id: 'commissionrate', kind: 'levelled', era: 5, cat: 'growth', name: 'Booking fee tuning', desc: '+10% commission',
      baseCost: 2e10, growth: 1.2, upkeep: 0, effects: [{ stat: 'bookings.commission', op: 'pct', value: 0.1 }] },
    { id: 'instantbook', kind: 'levelled', era: 5, cat: 'growth', name: 'Instant booking', desc: '+10% bookings',
      baseCost: 3e10, growth: 1.3, maxLevel: 10, upkeep: 1e5, effects: [{ stat: 'bookings.conversion', op: 'pct', value: 0.1 }] },
    { id: 'sellertools', kind: 'levelled', era: 5, cat: 'growth', name: 'Seller tools', desc: '+15% seller signups',
      baseCost: 2.5e10, growth: 1.3, maxLevel: 10, upkeep: 1e5, effects: [{ stat: 'sellers.signup', op: 'pct', value: 0.15 }] },
    { id: 'datadoggo', kind: 'levelled', era: 5, cat: 'reliability', name: 'DataDoggo dashboards',
      desc: '+15% warning before waves, -5% incident damage', baseCost: 2e10, growth: 1.6, maxLevel: 5, upkeep: 2e5, effects: [
        { stat: 'events.warningMult', op: 'pct', value: 0.15 }, { stat: 'events.threatSeverity', op: 'pct', value: -0.05 }] },
    { id: 'ratelimit', kind: 'levelled', era: 5, cat: 'reliability', name: 'Rate limiting and bot detection',
      desc: 'Blocks 12% of bot and attack traffic', baseCost: 1.5e10, growth: 1.5, maxLevel: 5, upkeep: 1e5,
      effects: [{ stat: 'security.filter', op: 'add', value: 0.12 }] },
    { id: 'autotests', kind: 'levelled', era: 5, cat: 'code', name: 'Automated tests (GitHut)', desc: '-8% bad deploy damage',
      baseCost: 1e10, growth: 1.3, maxLevel: 10, upkeep: 0, effects: [] },
    { id: 'devops', kind: 'levelled', era: 5, cat: 'team', name: 'DevOps engineer',
      desc: 'Answers small incidents (bad deploys, bot floods, dead servers); each level answers 15% sooner',
      baseCost: 3e10, growth: 1.4, maxLevel: 5, upkeep: 5e5, effects: [
        { stat: 'staff.small', op: 'add', value: 1 }, { stat: 'staff.respondDelay', op: 'pct', value: -0.15 }] },

    /* ---------- Era 6: SaaS Startup (reliability: downtime causes churn; costs ~1,000x era 5) ---------- */
    { id: 'demo', kind: 'tap', era: 6, cat: 'growth', name: 'Run a product demo', desc: '60s: +60% trial signups',
      cooldown: 90, onTap: [{ op: 'mod', duration: 60, effects: [{ stat: 'saas.signup', op: 'pct', value: 0.6 }] }] },
    { id: 'plans', kind: 'slider', era: 6, cat: 'growth', name: 'Plans', desc: 'Tap to change your subscription price',
      min: -1, max: 2, step: 1, start: 0, costPerSec: 0,
      labels: ['Freemium', 'Starter', 'Pro', 'Enterprise'],
      show: [{ stat: 'saas.price', label: 'a month' }, { stat: 'saas.signup', label: 'sign up' }],
      effects: [{ stat: 'saas.price', op: 'pct', value: 0.3 }, { stat: 'saas.signup', op: 'pct', value: -0.18 }] },
    { id: 'login', kind: 'oneoff', era: 6, cat: 'code', name: 'Login and multi-tenancy',
      desc: 'Teams, single sign-on: +50% trial signups, +10% queries per visitor',
      cost: 2e13, upkeep: 2e8, effects: [{ stat: 'saas.signup', op: 'pct', value: 0.5 }, { stat: 'perVisitor.database', op: 'pct', value: 0.1 }] },
    { id: 'microservices', kind: 'levelled', era: 6, cat: 'code', name: 'Split into microservices',
      desc: 'Each service scales on its own and failures stay contained: +10% server compute, -4% incident damage, +5% jobs per booking',
      baseCost: 3e13, growth: 1.35, maxLevel: 8, upkeep: 1e8, effects: [
        { stat: 'servers.computeMult', op: 'pct', value: 0.1 }, { stat: 'events.threatSeverity', op: 'pct', value: -0.04 },
        { stat: 'perBooking.jobs', op: 'pct', value: 0.05 }] },
    { id: 'containers', kind: 'oneoff', era: 6, cat: 'compute', name: 'Containers',
      desc: 'More servers per machine and faster deploys: +25% server compute, on-demand starts 2x faster',
      cost: 2e13, upkeep: 1e8, effects: [{ stat: 'servers.computeMult', op: 'pct', value: 0.25 }, { stat: 'ondemand.spinUpMult', op: 'mult', value: 0.5 }] },
    { id: 'cicd', kind: 'levelled', era: 6, cat: 'code', name: 'CI/CD pipeline',
      desc: 'Features ship faster (+5% trial signups) and roll back sooner (-15% bad deploy time)',
      requires: [{ upgrade: 'autotests', gte: 1 }],
      baseCost: 4e13, growth: 1.5, maxLevel: 5, upkeep: 1e8, effects: [{ stat: 'saas.signup', op: 'pct', value: 0.05 }] },
    { id: 'features', kind: 'levelled', era: 6, cat: 'growth', name: 'Feature development', desc: '+8% trial signups, -4% churn',
      baseCost: 2e13, growth: 1.18, upkeep: 5e7, effects: [{ stat: 'saas.signup', op: 'pct', value: 0.08 }, { stat: 'saas.churn', op: 'mult', value: 0.96 }] },
    { id: 'statuspage', kind: 'oneoff', era: 6, cat: 'reliability', name: 'Status page',
      desc: 'Honest updates: -40% reputation loss in outages, +10 min grace',
      cost: 1.5e13, upkeep: 5e7, effects: [{ stat: 'reputation.lossRate', op: 'pct', value: -0.4 }, { stat: 'crash.grace', op: 'add', value: 600 }] },
    { id: 'beeperduty', kind: 'oneoff', era: 6, cat: 'reliability', name: 'BeeperDuty on-call alerts',
      desc: 'Woken up in time: +15 min grace, on-call staff answer 30% sooner',
      cost: 3e13, upkeep: 2e8, effects: [{ stat: 'crash.grace', op: 'add', value: 900 }, { stat: 'staff.respondDelay', op: 'pct', value: -0.3 }] },
    { id: 'sla', kind: 'oneoff', era: 6, cat: 'growth', name: 'Uptime SLA',
      desc: '+25% subscription price, but service credits whenever uptime drops under 99.9%',
      cost: 5e13, upkeep: 0, effects: [{ stat: 'saas.price', op: 'pct', value: 0.25 }] },
    { id: 'ddosprotect', kind: 'levelled', era: 6, cat: 'reliability', name: 'DDoS protection', baseName: 'None',
      tiers: [
        { name: 'Cloudflair Pro', era: 6, cost: 3e13, upkeep: 3e8, desc: 'Blocks 30% of attack traffic',
          effects: [{ stat: 'security.filter', op: 'add', value: 0.3 }] },
        { name: 'Web application firewall', era: 7, cost: 3e16, upkeep: 3e11, desc: 'Blocks 60% of attack traffic',
          effects: [{ stat: 'security.filter', op: 'add', value: 0.6 }] },
        { name: 'Global scrubbing network', era: 8, cost: 3e19, upkeep: 3e14, desc: 'Blocks 85% of attack traffic',
          effects: [{ stat: 'security.filter', op: 'add', value: 0.85 }] },
      ] },
    { id: 'securitytier', kind: 'levelled', era: 6, cat: 'reliability', name: 'Security', baseName: 'Passwords on sticky notes',
      tiers: [
        { name: '2FA and a secrets vault', era: 6, cost: 2e13, upkeep: 2e8, desc: '-30% breach damage, +5% subscription price (trust)',
          effects: [{ stat: 'saas.price', op: 'pct', value: 0.05 }] },
        { name: 'Security team', era: 7, cost: 2e16, upkeep: 2e11, desc: '-60% breach damage, +10% subscription price',
          effects: [{ stat: 'saas.price', op: 'pct', value: 0.1 }] },
        { name: 'SOC 2 compliance', era: 8, cost: 2e19, upkeep: 2e14, desc: '-90% breach damage, +20% subscription price, passes audits',
          effects: [{ stat: 'saas.price', op: 'pct', value: 0.2 }] },
      ] },
    // Cloud vendors (designdoc Module 4b): one at a time, on top of AWZ
    { id: 'azzure', kind: 'oneoff', era: 6, cat: 'compute', group: 'cloudvendor', name: 'Azzure enterprise cloud',
      desc: 'Enterprise buyers trust it: +20% subscription price, but on-demand starts 50% slower',
      cost: 4e13, upkeep: 2e8, effects: [{ stat: 'saas.price', op: 'pct', value: 0.2 }, { stat: 'ondemand.spinUpMult', op: 'pct', value: 0.5 }] },
    { id: 'gogglecloud', kind: 'oneoff', era: 6, cat: 'compute', group: 'cloudvendor', name: 'Goggle Cloud',
      desc: 'Cheaper Kubernetes: -30% on-demand cost, but it sometimes shuts down a service you use',
      cost: 4e13, upkeep: 2e8, effects: [{ stat: 'ondemand.costMult', op: 'pct', value: -0.3 }] },

    /* ---------- Era 7: Scale-up (attacks and incidents; costs ~1,000x era 6) ---------- */
    { id: 'drill', kind: 'tap', era: 7, cat: 'reliability', name: 'Run an incident drill', desc: '2 min: -25% incident damage',
      cooldown: 300, onTap: [{ op: 'mod', duration: 120, effects: [{ stat: 'events.threatSeverity', op: 'pct', value: -0.25 }] }] },
    { id: 'kubernetes', kind: 'oneoff', era: 7, cat: 'compute', name: 'Kubernetes cluster',
      desc: 'Autoscaling that follows demand: on-demand starts 5x faster and costs 20% less, +4h offline time',
      requires: [{ upgrade: 'loadbalancer', gte: 1 }],
      cost: 3e16, upkeep: 3e11, effects: [
        { stat: 'ondemand.spinUpMult', op: 'mult', value: 0.2 }, { stat: 'ondemand.costMult', op: 'pct', value: -0.2 },
        { stat: 'offline.cap', op: 'add', value: 4 * 3600 }] },
    { id: 'k8snodes', kind: 'levelled', era: 7, cat: 'compute', name: 'Kubernetes nodes', desc: '+8% server compute, -3% on-demand cost',
      requires: [{ upgrade: 'kubernetes', gte: 1 }],
      baseCost: 1e16, growth: 1.15, upkeep: 1e11, effects: [
        { stat: 'servers.computeMult', op: 'pct', value: 0.08 }, { stat: 'ondemand.costMult', op: 'mult', value: 0.97 }] },
    { id: 'multiaz', kind: 'levelled', era: 7, cat: 'reliability', name: 'Availability zones',
      desc: 'Another zone: each one halves what a data-centre outage does', baseCost: 4e16, growth: 3, maxLevel: 2, upkeep: 4e11, effects: [] },
    { id: 'sharding', kind: 'levelled', era: 7, cat: 'data', name: 'Database sharding', desc: 'A new shard: +100% writes/s, +50% queries/s',
      baseCost: 2e16, growth: 1.4, upkeep: 2e11, effects: [{ stat: 'capacity.writes', op: 'pct', value: 1 }, { stat: 'capacity.database', op: 'pct', value: 0.5 }] },
    { id: 'salesteam', kind: 'levelled', era: 7, cat: 'growth', name: 'Sales team',
      desc: 'Enterprise deals: +12% subscription price. Enterprises want 99% uptime first',
      requires: [{ metric: 'uptime', gte: 0.99 }],
      baseCost: 2e16, growth: 1.25, upkeep: 2e11, effects: [{ stat: 'saas.price', op: 'pct', value: 0.12 }] },
    { id: 'sre', kind: 'levelled', era: 7, cat: 'team', name: 'SRE on-call',
      desc: 'Answers big incidents (DDoS, outages, breaches); each level adds 4h of offline time and answers 10% sooner',
      baseCost: 3e16, growth: 1.5, maxLevel: 5, upkeep: 5e11, effects: [
        { stat: 'staff.big', op: 'add', value: 1 }, { stat: 'offline.cap', op: 'add', value: 4 * 3600 },
        { stat: 'staff.respondDelay', op: 'pct', value: -0.1 }] },

    /* ---------- Era 8: Platform (data consistency across regions; costs ~1,000x era 7) ---------- */
    { id: 'pitch', kind: 'tap', era: 8, cat: 'growth', name: 'Pitch merchants', desc: '60s: +100% merchant signups',
      cooldown: 120, onTap: [{ op: 'mod', duration: 60, effects: [{ stat: 'merchants.signup', op: 'pct', value: 1 }] }] },
    { id: 'regions', kind: 'levelled', era: 8, cat: 'network', name: 'Multi-region',
      desc: 'A copy of the stack in a new region: +25% search and referral visitors, +15% server compute, but +0.2 cross-region syncs per visitor',
      baseCost: 3e19, growth: 1.6, maxLevel: 8, upkeep: 3e14, effects: [
        { stat: 'traffic.organicMult', op: 'pct', value: 0.25 }, { stat: 'traffic.referralMult', op: 'pct', value: 0.25 },
        { stat: 'servers.computeMult', op: 'pct', value: 0.15 }, { stat: 'perVisitor.replication', op: 'add', value: 0.2 }] },
    { id: 'globaldb', kind: 'levelled', era: 8, cat: 'data', name: 'Global database', baseName: 'Async replication',
      tiers: [
        { name: 'Multi-primary database', era: 8, cost: 2e19, upkeep: 2e14, desc: '+50B syncs/s',
          effects: [{ stat: 'capacity.replication', op: 'add', value: 5e10 }] },
        { name: 'Planet-scale database', era: 9, cost: 2e22, upkeep: 2e17, desc: '+50T syncs/s',
          effects: [{ stat: 'capacity.replication', op: 'add', value: 5e13 }] },
      ] },
    { id: 'syncnodes', kind: 'levelled', era: 8, cat: 'data', name: 'Sync capacity', desc: '+10B syncs/s',
      baseCost: 1e19, growth: 1.12, upkeep: 1e14, effects: [{ stat: 'capacity.replication', op: 'add', value: 1e10 }] },
    { id: 'crdt', kind: 'levelled', era: 8, cat: 'code', name: 'Conflict-free data types', desc: '-15% cross-region syncs per visitor',
      baseCost: 3e19, growth: 1.4, maxLevel: 10, upkeep: 0, effects: [{ stat: 'perVisitor.replication', op: 'mult', value: 0.85 }] },
    { id: 'residency', kind: 'oneoff', era: 8, cat: 'reliability', name: 'Data residency',
      desc: 'Data stays in each customer\'s country: +20% merchant signups', cost: 4e19, upkeep: 4e14,
      effects: [{ stat: 'merchants.signup', op: 'pct', value: 0.2 }] },
    { id: 'drplan', kind: 'levelled', era: 8, cat: 'reliability', name: 'Disaster recovery plan',
      desc: 'A region outage becomes a short blip: -25% damage and -20% duration, +5 min grace',
      baseCost: 3e19, growth: 2, maxLevel: 3, upkeep: 3e14, effects: [{ stat: 'crash.grace', op: 'add', value: 300 }] },
    { id: 'multicloud', kind: 'oneoff', era: 8, cat: 'compute', name: 'Multi-cloud',
      desc: 'Spread over two providers: an AWZ outage barely hurts, but +10% on-demand cost',
      cost: 5e19, upkeep: 5e14, effects: [{ stat: 'ondemand.costMult', op: 'pct', value: 0.1 }] },
    { id: 'appstore', kind: 'levelled', era: 8, cat: 'growth', name: 'App ecosystem',
      desc: 'Apps for your merchants: +15% merchant fees (you take a cut), +5% merchant signups',
      baseCost: 2e19, growth: 1.25, upkeep: 1e14, effects: [{ stat: 'merchants.fee', op: 'pct', value: 0.15 }, { stat: 'merchants.signup', op: 'pct', value: 0.05 }] },

    /* ---------- Era 9: Hyperscale (power and build time; costs ~1,000x era 8) ---------- */
    { id: 'cloudprice', kind: 'slider', era: 9, cat: 'growth', name: 'Cloud pricing', desc: 'Tap to change what rivals pay',
      min: -1, max: 1, step: 1, start: 0, costPerSec: 0,
      labels: ['Cheap', 'Market', 'Premium'],
      show: [{ stat: 'cloud.price', label: 'of your $/req' }, { stat: 'cloud.sold', label: 'sold' }],
      effects: [{ stat: 'cloud.price', op: 'pct', value: 0.3 }, { stat: 'cloud.sold', op: 'pct', value: -0.25 }] },
    { id: 'edgecompute', kind: 'levelled', era: 9, cat: 'compute', name: 'Edge compute', desc: '-10% requests per visitor, faster pages',
      baseCost: 2e22, growth: 1.3, upkeep: 2e17, effects: [{ stat: 'perVisitor.compute', op: 'mult', value: 0.9 }, { stat: 'latency.base', op: 'pct', value: -0.03 }] },
    { id: 'anycast', kind: 'oneoff', era: 9, cat: 'network', name: 'Global anycast network',
      desc: 'Traffic goes to the nearest region by itself: -40% latency, -30% cross-region syncs',
      cost: 5e22, upkeep: 5e17, effects: [{ stat: 'latency.base', op: 'pct', value: -0.4 }, { stat: 'perVisitor.replication', op: 'pct', value: -0.3 }] },
    { id: 'powergrid', kind: 'levelled', era: 9, cat: 'compute', name: 'Power contracts', desc: '+100 MW for your data centres',
      baseCost: 1e22, growth: 1.15, upkeep: 1e17, effects: [{ stat: 'capacity.power', op: 'add', value: 100 }] },
    { id: 'solarfarm', kind: 'levelled', era: 9, cat: 'compute', name: 'Solar farm', desc: '+80 MW, rides out heatwaves',
      baseCost: 3e22, growth: 1.25, upkeep: 5e16, effects: [{ stat: 'capacity.power', op: 'add', value: 80 }] },
    { id: 'chaos', kind: 'levelled', era: 9, cat: 'reliability', name: 'Chaos engineering',
      desc: 'Break things on purpose: -10% damage from every attack and incident, for good',
      baseCost: 3e22, growth: 1.8, maxLevel: 5, upkeep: 0, effects: [{ stat: 'events.threatSeverity', op: 'pct', value: -0.1 }] },
    { id: 'cloudsales', kind: 'levelled', era: 9, cat: 'growth', name: 'Cloud sales team', desc: '+8% of your spare capacity sold',
      baseCost: 2e22, growth: 1.3, maxLevel: 6, upkeep: 2e17, effects: [{ stat: 'cloud.sold', op: 'add', value: 0.08 }] },
    { id: 'cloudcatalog', kind: 'levelled', era: 9, cat: 'growth', name: 'Cloud catalogue', desc: '+20% cloud prices (more services to sell)',
      baseCost: 2e22, growth: 1.2, upkeep: 1e17, effects: [{ stat: 'cloud.price', op: 'pct', value: 0.2 }] },
  ],

  // Nine eras (designdoc Module 3). advanceWhen = the gate to leave this era (task-11).
  eras: [
    { id: 1, name: 'Hello World', business: 'Personal static blog on shared hosting', earnsFrom: 'Banner ad views',
      revenueModel: 'adViews', bottleneck: 'bandwidth', targetTime: 0,
      advanceWhen: [{ metric: 'earned', gte: 1000 }],
      variants: [
        { id: 'tech',   name: 'Tech blog',   post: 'tutorial', desc: 'Readers click ads that pay well, but search is crowded',
          effects: [{ stat: 'revenue.value', op: 'pct', value: 0.2 }, { stat: 'traffic.organicMult', op: 'pct', value: -0.1, downside: true }] },
        { id: 'food',   name: 'Food blog',   post: 'recipe',   desc: 'Recipes get shared everywhere, ads pay a little less',
          effects: [{ stat: 'burst.share', op: 'pct', value: 0.3 }, { stat: 'revenue.value', op: 'pct', value: -0.1, downside: true }] },
        { id: 'travel', name: 'Travel blog', post: 'story',    desc: 'Great search traffic, but big photos eat bandwidth',
          effects: [{ stat: 'traffic.organicMult', op: 'pct', value: 0.2 }, { stat: 'perVisitor.bandwidth', op: 'pct', value: 0.3, downside: true }] },
      ] },
    { id: 2, name: 'Side Hustle', business: 'Static site selling e-books', earnsFrom: 'Product sales',
      revenueModel: 'sales', bottleneck: 'compute', targetTime: 20 * 60, launchCost: 1.3e6,
      advanceWhen: [{ metric: 'sales', gte: 100 }] },
    { id: 3, name: 'Content Empire', business: 'CMS blog network', earnsFrom: 'Affiliate links and ads',
      revenueModel: 'affiliate', bottleneck: 'database', targetTime: 2 * 3600, launchCost: 6e11,
      advanceWhen: [{ metric: 'visitorsPerDay', gte: 10000 }] },
    { id: 4, name: 'Online Store', business: 'Single store selling physical goods', earnsFrom: 'Orders x basket size',
      revenueModel: 'orders', bottleneck: 'writes', targetTime: 86400, launchCost: 1e13,
      advanceWhen: [{ metric: 'revenuePerMonth', gte: 10000 }] },
    { id: 5, name: 'Marketplace', business: 'Booking marketplace with a mobile app', earnsFrom: 'Commission per booking',
      revenueModel: 'commission', bottleneck: 'queue', targetTime: 3 * 86400,
      advanceWhen: [{ metric: 'activeSellers', gte: 1000 }] },
    { id: 6, name: 'SaaS Startup', business: 'B2B subscription tool', earnsFrom: 'Monthly recurring revenue, minus churn',
      revenueModel: 'mrr', bottleneck: 'reliability', targetTime: 7 * 86400,
      advanceWhen: [{ metric: 'mrr', gte: 50000 }] },
    { id: 7, name: 'Scale-up', business: 'Growth-stage SaaS', earnsFrom: 'MRR, upsells, enterprise deals',
      revenueModel: 'mrr', bottleneck: 'incidents', targetTime: 14 * 86400,
      advanceWhen: [{ metric: 'uptime', gte: 0.999, for: 7 * 86400 }, { metric: 'mrr', gte: 500000 }] },
    { id: 8, name: 'Platform', business: 'Platform hosting other people\'s stores', earnsFrom: 'Platform fees + a cut of merchant sales',
      revenueModel: 'platformFees', bottleneck: 'replication', targetTime: 21 * 86400,
      advanceWhen: [{ metric: 'merchants', gte: 10000 }] },
    { id: 9, name: 'Hyperscale', business: 'Global infrastructure company', earnsFrom: 'All of the above + selling cloud services',
      revenueModel: 'cloud', bottleneck: 'power', targetTime: 35 * 86400,
      advanceWhen: [{ metric: 'valuation', gte: 1e30 }] }, // the IPO: the last era has no launch; prestige (task-20) reads it
  ],

  // How each era's business earns (designdoc Module 3 'Earns from')
  revenueModels: {
    adViews:      { name: 'Ad views',        conversion: 'revenue.conversion',   value: 'revenue.value' },
    sales:        { name: 'E-book sales',    conversion: 'sales.conversion',     value: 'sales.price', counts: 'sales' },
    affiliate:    { name: 'Affiliate links', conversion: 'affiliate.conversion', value: 'affiliate.value' },
    orders:       { name: 'Store orders',    conversion: 'orders.conversion',    value: 'orders.basket', counts: 'orders' },
    commission:   { name: 'Booking commission', conversion: 'bookings.conversion', value: 'bookings.commission', counts: 'bookings' },
    mrr:          { name: 'Subscriptions (MRR)', stock: 'customers', value: 'saas.price' },
    platformFees: { name: 'Platform fees',   stock: 'merchants', value: 'merchants.fee' },
    cloud:        { name: 'Cloud services',  spare: 'compute', conversion: 'cloud.sold', value: 'cloud.price' },
  },

  // Resources the throughput sim checks every tick (designdoc Module 2): load = demand / capacity.
  // A resource joins the board in its era; before that it has no load.
  resources: {
    compute:   { name: 'Compute',   era: 1 },
    bandwidth: { name: 'Bandwidth', era: 1 },
    storage:   { name: 'Storage',   era: 1 },
    database:  { name: 'Database',  era: 3 },
    // caps: only buyers need it. Over 100% their checkouts fail (orders lost); everyone else is still served
    writes:    { name: 'Checkout writes', short: 'Checkout', era: 4, caps: 'orders', per: 'perOrder.writes' },
    // Era 5: every booking queues background jobs; past the queue's capacity bookings fail
    queue:     { name: 'API and queue', short: 'Queue', era: 5, caps: 'commission', per: 'perBooking.jobs' },
    // Era 8: each region adds syncs per visitor; out of sync capacity, visitors are dropped
    replication: { name: 'Cross-region sync', short: 'Sync', era: 8 },
    // Era 9: own data centres draw power; short of it, they only give part of their capacity
    power:     { name: 'Power', era: 9, fleet: true },
  },

  // Customers who stay (designdoc Module 3): they join from served visitors and churn each month
  stocks: {
    sellers:   { name: 'sellers',   era: 5, join: 'sellers.signup',   churn: 'sellers.churn',   traffic: 'traffic.perSeller' },
    customers: { name: 'customers', era: 6, join: 'saas.signup',      churn: 'saas.churn' },
    merchants: { name: 'merchants', era: 8, join: 'merchants.signup', churn: 'merchants.churn', traffic: 'traffic.perMerchant' },
  },

  // Era gates and the cost step between eras (designdoc Module 6 'Cost and output curves')
  progression: {
    costStep: 1000,     // each era's costs start ~1,000x the previous era's (hosting tiers: 60 > 1e4 > 1e7 > 1e10)
    launchBase: 100,    // $ to launch era 2; era n+1 costs launchBase * costStep^(n-1), unless the era sets launchCost
                        // (eras 1-4 do: tuned with tools/balance-bot.js to the targetTimes, ~10,000x per era)
    daySeconds: 60,     // one game day = 1 minute, so 'visitors a day' and '$ a month' are reachable in play
    windowBuckets: 24,  // the rolling day is kept as 24 'hours'
    // Plain levelled rows: add and pct effects x milestoneMult at each of these levels (designdoc Module 6)
    milestones: [10, 25, 50, 100],
    milestoneMult: 2,
  },

  // Hosting models (designdoc Module 2): how you pay changes the strategy. No model is best.
  // Unit sizes grow ~10x per unlock era and upfront costs ~1,000x (progression.costStep); running prices per
  // req/s fall from VPS to own DC, with on-demand and serverless the dearest per unit but zero when idle.
  // Provisioning times are compressed for play: 'hours' are minutes, 'days' are hours.
  hosting: {
    targetLoad: 0.6,
    spikeBill: { window: 60, jump: 2, min: 1 },
    models: [
      { id: 'shared', name: 'Shared hosting', brand: 'GoGrandad', era: 1, billing: 'plan', plan: 'hosting',
        desc: 'A slice of a busy server', pros: 'Cheapest way to start', cons: 'Tiny ceiling, noisy neighbours' },
      { id: 'vps', name: 'VPS', brand: 'DigitalPuddle', era: 2, billing: 'flat',
        desc: 'Your own virtual server', pros: 'Cheap, predictable, online in a minute', cons: 'You patch it: each one adds health decay',
        upfront: 0, running: 3, delay: 60, capacity: { compute: 40, bandwidth: 15 }, refund: 0,
        effects: [{ stat: 'health.decay', op: 'add', value: 0.02 }] },
      { id: 'dedicated', name: 'Rented dedicated server', brand: 'Hetznerd', era: 3, billing: 'flat',
        desc: 'A whole rented machine', pros: 'Lots of power per dollar', cons: 'Setup fee, slow to provision, hardware fails',
        upfront: 1e6, running: 24, delay: [900, 2700], capacity: { compute: 6000, bandwidth: 1500 }, refund: 0,
        effects: [{ stat: 'health.decay', op: 'add', value: 0.02 }],
        failures: { mtbf: 4 * 3600, repair: 300, event: 'deadserver' } },
      { id: 'ondemand', name: 'Cloud on-demand', brand: 'AWZ', era: 4, billing: 'ondemand',
        desc: 'Instances that start themselves when load climbs', pros: 'Scales in seconds, pay only while running',
        cons: 'Dearest per unit; surprise bills in spikes',
        requires: [{ upgrade: 'loadbalancer', gte: 1 }], // autoscaled instances sit behind a load balancer
        running: 2000, spinUp: 10, capacity: { compute: 40000, bandwidth: 10000 }, upStat: 'awz.up' },
      { id: 'reserved', name: 'Cloud reserved', brand: 'AWZ', era: 5, billing: 'flat',
        desc: 'Commit to cloud capacity up front', pros: 'Cheapest cloud for your steady baseline',
        cons: 'Locked in: billed even when idle',
        upfront: 1e12, running: 4000, delay: 5, capacity: { compute: 400000, bandwidth: 100000 }, refund: 0, locked: true, upStat: 'awz.up' },
      { id: 'serverless', name: 'Serverless and edge functions', brand: 'Cloudflair', era: 6, billing: 'serverless',
        desc: 'Takes any load your servers can\'t, billed per request', pros: 'No idle cost, absorbs any spike',
        cons: 'Cold starts lose visitors; costly at steady volume',
        perRequest: 0.08, coldBounce: 0.05, coldLatency: 300 },
      { id: 'colocation', name: 'Owned servers (colocation)', brand: 'Rackety', era: 7, billing: 'flat',
        desc: 'Buy hardware and rack it in a rented cage', pros: 'Lowest running cost; hardware is an asset (half back on sale)',
        cons: 'Very high upfront, days to arrive, failures are yours',
        upfront: 1e18, running: 40000, delay: [3600, 3 * 3600], capacity: { compute: 4e7, bandwidth: 1e7 }, refund: 0.5,
        effects: [{ stat: 'health.decay', op: 'add', value: 0.02 }],
        failures: { mtbf: 2 * 3600, repair: 1800, event: 'deadserver' } },
      { id: 'owndc', name: 'Own data centre', brand: 'Your own', era: 9, billing: 'flat',
        desc: 'Build a data centre, one hall at a time', pros: 'Lowest cost of all at endgame scale',
        cons: 'Enormous build cost, weeks per hall, power limits',
        upfront: 1e24, running: 1.6e6, delay: [6 * 3600, 12 * 3600], capacity: { compute: 4e9, bandwidth: 1e9 }, refund: 0.3, power: 100,
        effects: [{ stat: 'health.decay', op: 'add', value: 0.05 }],
        failures: { mtbf: 3600, repair: 3600, event: 'deadserver' } },
    ],
  },

  // Startup setup screen (designdoc Module 7). Niches are the era 1 variants above.
  setup: {
    names: ['Byte Bakery', 'Pixel Pantry', 'Cloud Nine Notes', 'Tiny Tabs', 'Ping Pong Press', 'Null Pointer',
            'Cache Cow', 'Lazy Loader', 'Hello Wurst', 'Root Beer Daily', 'Packet Picnic', 'Snack Overflow'],
    domainSuffix: '.com',
    nameMax: 24,
    domainMax: 63,
    effectLabels: {
      'traffic.organicMult': 'search traffic', 'revenue.value': '$ per ad view',
      'burst.share': 'share bursts', 'perVisitor.bandwidth': 'data per visitor', 'newsletter.signupRate': 'signups',
    },
  },

  // Prestige (designdoc Module 6 'Exit and start again', task-20). Selling the company ends the run and
  // pays Founder Experience (FX), spent on perks that last for every later run.
  //   ipo          the era 9 exit, once its gate (valuation) is met: fx, plus perTenX for each full 10x
  //                the valuation beats the gate by
  //   acquisition  an earlier, smaller exit offered from era fromEra: fx by the era reached
  //   perks        { id, name, desc, costs: [fx for level 1, 2...] (maxLevel = length) | cost (every level, no cap),
  //                  effects (per level, like levelled upgrades) | tiers: [{ desc, effects }] (level n uses tiers[n-1])
  //                  | variant: { upside, downside } (per level: the niche's effects marked downside: true shrink
  //                  by downside, the others grow by upside) }
  //   Tuning (task-20): an IPO (20 FX) buys a Founder playbook level (15) plus a small perk, and makes the
  //   next run reach each era about twice as fast. Bot, seeds 1-2: playbook=1 reaches era 5 in 30m and era 6
  //   in 41m against 59m and 76m without (x1.9 to x2); the playbook also halves 'for' holds (era 7's
  //   7 days of uptime). tools/balance-bot.js --perks checks it.
  founder: {
    ipo: { fx: 20, perTenX: 2 },
    acquisition: { fromEra: 6, fx: { 6: 1, 7: 2, 8: 4, 9: 6 } },
    perks: [
      { id: 'playbook', name: 'Founder playbook', cost: 15,
        desc: 'You know what works: x2 revenue, audience growth and signups, and era goals need holding half as long',
        effects: [
          { stat: 'revenue.mult', op: 'mult', value: 2 }, { stat: 'growth.organic', op: 'mult', value: 2 },
          { stat: 'newsletter.signupRate', op: 'mult', value: 2 }, { stat: 'sellers.signup', op: 'mult', value: 2 },
          { stat: 'saas.signup', op: 'mult', value: 2 }, { stat: 'merchants.signup', op: 'mult', value: 2 },
          { stat: 'gate.holdMult', op: 'mult', value: 0.5 }] },
      { id: 'seed', name: 'Seed money', costs: [2, 4, 6, 8], desc: 'Start each run with cash in the bank',
        tiers: [
          { desc: 'Start with $1K',  effects: [{ stat: 'start.cash', op: 'add', value: 1e3 }] },
          { desc: 'Start with $1M',  effects: [{ stat: 'start.cash', op: 'add', value: 1e6 }] },
          { desc: 'Start with $1B',  effects: [{ stat: 'start.cash', op: 'add', value: 1e9 }] },
          { desc: 'Start with $1T',  effects: [{ stat: 'start.cash', op: 'add', value: 1e12 }] },
        ] },
      { id: 'network', name: 'Hiring network', costs: [2, 3, 4, 5, 6], desc: 'People want to work for you: -15% on every hire',
        effects: [{ stat: 'cost.team', op: 'mult', value: 0.85 }] },
      { id: 'niche', name: 'Niche know-how', costs: [3, 4, 5, 6], desc: "Better variants: your niche's upside +25%, its downside -25%",
        variant: { upside: 0.25, downside: 0.25 } },
    ],
  },

  // Events (designdoc Module 5): the first three
  events: [
    // Task-31: the first minute. A safe, scripted wave that teaches the forecast strip and pays out
    { id: 'firstviral', name: 'Your first post went viral', icon: '🎉', era: 1, friendly: true,
      desc: 'A forum loved your post: 2.5x traffic for 30s. Spikes pay when you have room to serve them',
      trigger: { type: 'once', at: 20 },
      warning: 8, duration: 30,
      effects: [{ stat: 'traffic.spike', op: 'mult', value: 2.5 }],
      preparedBy: [{ upgrade: 'bandwidth', hint: 'Bandwidth to serve the next, bigger one' }] },
    { id: 'frontpage', name: 'Front-page spike', icon: '🔥', era: 1,
      desc: 'A post hits the front page: 10x to 50x traffic. Serve it and cash in',
      trigger: { type: 'random', meanInterval: 2 * 3600, minGap: 10 * 60 },
      warning: [4, 8], duration: [120, 300],
      effects: [{ stat: 'traffic.spike', op: 'mult', value: [10, 50] }],
      preparedBy: [
        { upgrade: 'bandwidth', hint: 'Bandwidth to serve it' },
        { upgrade: 'gzip', hint: 'Smaller pages' },
        { upgrade: 'hosting', hint: 'Compute to serve it' },
        { upgrade: 'cdn', hint: 'A CDN soaks up the data' },
        { upgrade: 'pagecache', hint: 'Cached pages spare the database' },
        { upgrade: 'social', duration: 0.1, hint: 'Shares keep it going (+10% duration a level)' },
      ],
      responses: [{ id: 'staticMode', name: 'Enable static mode', when: 'both', duration: 'event',
                    desc: '-60% requests, -30% data, -25% $ per visitor',
                    effects: [{ stat: 'perVisitor.compute', op: 'mult', value: 0.4 },
                              { stat: 'perVisitor.bandwidth', op: 'mult', value: 0.7 },
                              { stat: 'revenue.value', op: 'pct', value: -0.25 }] }] },
    { id: 'diskfull', name: 'Disk full', icon: '💾', era: 1, desc: 'Storage hit 100%: the site is down',
      trigger: { type: 'threshold', metric: 'storageLoad', gte: 1, warnAt: 0.8 },
      warning: 'meter', duration: null,
      effects: [{ stat: 'site.up', op: 'mult', value: 0 }],
      preparedBy: [{ upgrade: 'disk', hint: 'More room before it fills' }, { upgrade: 'logrotate', hint: 'Logs fill it far slower' },
        { upgrade: 'objectstorage', hint: 'Object storage takes the logs off your disk' }],
      responses: [{ id: 'clearLogs', name: 'Clear logs', desc: 'Delete old logs (they fill up again)', cooldown: 30,
                    endsEvent: true, ops: [{ op: 'set', target: 'logsGB', value: 0 }] }] },
    { id: 'sslexpiry', name: 'SSL certificate expires', icon: '🔓', era: 2,
      desc: 'Visitors see a security warning: conversion halves',
      trigger: { type: 'countdown', every: 6 * 3600 },
      requires: [{ upgrade: 'ssl', gte: 1 }],
      warning: 600, duration: null,
      effects: [{ stat: 'revenue.mult', op: 'mult', value: 0.5 }, { stat: 'site.secure', op: 'mult', value: 0 }],
      preparedBy: [{ upgrade: 'ssl', hint: 'Auto-renewing SSL stops it' }],
      preventedBy: [{ stat: 'ssl.autoRenew', gte: 1 }],
      responses: [{ id: 'renew', name: 'Renew certificate', desc: 'Restarts the clock', cost: 20, when: 'both', endsEvent: true }] },
    { id: 'domainexpiry', name: 'Domain expires', icon: '🌐', era: 1,
      desc: 'The domain lapsed: nobody can reach the site',
      trigger: { type: 'countdown', every: 8 * 3600 },
      requires: [{ metric: 'earned', gte: 50 }],
      warning: 1800, duration: null,
      effects: [{ stat: 'site.up', op: 'mult', value: 0 }],
      preparedBy: [{ upgrade: 'domainrenew', hint: 'Domain auto-renew stops it' }],
      preventedBy: [{ stat: 'domain.autoRenew', gte: 1 }],
      responses: [{ id: 'renewDomain', name: 'Renew domain', desc: 'Restarts the clock', cost: 10, when: 'both', endsEvent: true }] },
    // Shared hosting's con (designdoc Module 2 hosting models): only while most of your capacity is shared
    { id: 'noisy', name: 'Noisy neighbour', icon: '📢', era: 1,
      desc: 'Another site on your shared host hogs it: -30% shared capacity',
      trigger: { type: 'random', meanInterval: 15 * 60, minGap: 5 * 60 },
      requires: [{ metric: 'sharedShare', gte: 0.25 }],
      warning: 0, duration: [30, 90],
      effects: [{ stat: 'shared.speed', op: 'mult', value: 0.7 }] },

    // Era 2: PayPail's con (designdoc Module 4b)
    { id: 'frozen', name: 'PayPail froze your account', icon: '🧊', era: 2,
      desc: 'Nobody can pay until you sort it out: no e-book sales',
      trigger: { type: 'random', meanInterval: 2 * 3600, minGap: 30 * 60 },
      requires: [{ upgrade: 'paypail', gte: 1 }],
      warning: 0, duration: [300, 900],
      effects: [{ stat: 'sales.conversion', op: 'mult', value: 0 }],
      preparedBy: [{ upgrade: 'stryp', hint: 'Switch to Stryp checkout to be rid of it' }],
      responses: [{ id: 'appeal', name: 'Appeal to PayPail', desc: 'Send them your ID and invoices', cost: 300, endsEvent: true }] },
    // Era 3 (designdoc Module 5): a long event, nothing to tap
    { id: 'algoupdate', name: 'Search algorithm update', icon: '🔎', era: 3,
      desc: 'Search engines reshuffle: search traffic jumps or falls up to 30%',
      trigger: { type: 'random', meanInterval: 3 * 3600, minGap: 3600 },
      warning: 0, duration: [1800, 3600],
      effects: [{ stat: 'traffic.organicMult', op: 'mult', value: [0.7, 1.3] }],
      preparedBy: [{ upgrade: 'contentstrategy', hint: 'Good content rides it out' }] },
    // A hardware failure with nothing to route around it (hosting failures.event): fired by the fleet, not a clock
    { id: 'deadserver', name: 'Dead server in rotation', icon: '💀', era: 3, incident: 'small',
      desc: 'A failed server is still getting traffic: the site errors until it is pulled out',
      trigger: { type: 'external' },
      warning: 0, duration: [60, 180],
      effects: [{ stat: 'site.up', op: 'mult', value: 0 }],
      preparedBy: [{ upgrade: 'loadbalancer', hint: 'A load balancer pulls dead servers out by itself' }],
      preventedBy: [{ stat: 'lb.healthChecks', gte: 1 }],
      responses: [{ id: 'pullServer', name: 'Pull it out of DNS', desc: 'Route around the dead server', cooldown: 10, endsEvent: true }] },
    // Era 4 (designdoc Module 5): the big known wave. Traffic and buyers both jump, so checkout writes explode
    { id: 'blackfriday', name: 'Black Friday', icon: '🛍️', era: 4,
      desc: '5x to 20x traffic for an hour and twice the buyers. Every order hits checkout',
      trigger: { type: 'scheduled', every: 12 * 3600, first: 3 * 3600 },
      warning: 2 * 3600, duration: 3600,
      effects: [{ stat: 'traffic.spike', op: 'mult', value: [5, 20] }, { stat: 'orders.conversion', op: 'mult', value: 2 }],
      preparedBy: [
        { upgrade: 'loadbalancer', hint: 'A load balancer, so more servers all pull their weight' },
        { upgrade: 'dbprimary', hint: 'Checkout writes: a bigger primary' },
        { upgrade: 'writetuning', hint: 'Leaner writes per order' },
        { upgrade: 'reddish', hint: 'A cache for the reads' },
        { upgrade: 'cdn', hint: 'A CDN for the data' },
        { upgrade: 'monitoring', hint: 'Monitoring warns you sooner' },
      ],
      responses: [
        { id: 'emergencyServers', name: 'Add emergency servers', desc: '+50% server compute for the rest of it', cost: 2e7,
          when: 'both', duration: 'event', effects: [{ stat: 'servers.computeMult', op: 'pct', value: 0.5 }] },
        { id: 'checkoutQueue', name: 'Queue checkouts', desc: '+100% checkout writes, but 15% of buyers leave the queue',
          duration: 'event', effects: [{ stat: 'capacity.writes', op: 'pct', value: 1 }, { stat: 'orders.conversion', op: 'pct', value: -0.15 }] },
      ] },

    /* ---------- Eras 5-9 (designdoc Module 5): threats scale with fame ---------- */
    // Era 5: fake traffic eats capacity and earns nothing
    { id: 'botflood', name: 'Scraper and bot flood', icon: '🤖', era: 5, threat: true, incident: 'small',
      desc: 'Scrapers hammer your API: 1-3 junk requests for every real visitor',
      trigger: { type: 'random', meanInterval: 2 * 3600, minGap: 30 * 60 },
      warning: [5, 15], duration: [300, 900],
      effects: [{ stat: 'traffic.junk', op: 'add', value: [1, 3] }],
      preparedBy: [
        { upgrade: 'ratelimit', hint: 'Rate limiting blocks bots' },
        { upgrade: 'apigateway', hint: 'An API gateway filters some' },
        { upgrade: 'datadoggo', hint: 'Dashboards spot it sooner' },
      ],
      responses: [{ id: 'blockIPs', name: 'Block IP range', desc: '-60% bot traffic for the rest of it', duration: 'event',
                    effects: [{ stat: 'traffic.junk', op: 'pct', value: -0.6 }] }] },
    { id: 'baddeploy', name: 'Bad deploy', icon: '🐛', era: 5, threat: true, incident: 'small',
      desc: 'A release broke something: errors cost you up to half your revenue until it is rolled back',
      trigger: { type: 'random', meanInterval: 2 * 3600, minGap: 30 * 60 },
      warning: 0, duration: [900, 1800],
      effects: [{ stat: 'revenue.mult', op: 'mult', value: [0.5, 0.8] }],
      preparedBy: [
        { upgrade: 'autotests', severity: -0.08, hint: 'Tests catch most of it (-8% a level)' },
        { upgrade: 'cicd', duration: -0.15, hint: 'CI/CD rolls back sooner (-15% a level)' },
      ],
      responses: [{ id: 'rollback', name: 'Roll back', desc: 'Back to the last good release', cooldown: 10, endsEvent: true }] },
    { id: 'dbcorrupt', name: 'Database corruption', icon: '🧨', era: 5, threat: true, incident: 'big',
      desc: 'Data lost since the last backup: broken pages cost 40% of revenue, and a reputation hit',
      trigger: { type: 'random', meanInterval: 4 * 3600, minGap: 3600 },
      warning: 0, duration: null,
      effects: [{ stat: 'revenue.mult', op: 'mult', value: 0.6 }],
      onHit: [{ op: 'scale', target: 'reputation', value: 0.85 }, { op: 'scale', target: 'sellers', value: 0.97 }],
      preparedBy: [{ upgrade: 'backups', severity: -0.25, hint: 'Better backups lose less (-25% a tier)' }],
      responses: [{ id: 'restore', name: 'Restore from backup', desc: 'Roll the data back', cooldown: 30, endsEvent: true }] },
    { id: 'mangobug', name: 'MangoDB data bug', icon: '🥭', era: 5, threat: true, incident: 'small',
      desc: 'Some writes quietly vanish: -30% bookings and orders',
      trigger: { type: 'random', meanInterval: 3 * 3600, minGap: 3600 },
      requires: [{ upgrade: 'mangodb', gte: 1 }],
      warning: 0, duration: [300, 900],
      effects: [{ stat: 'bookings.conversion', op: 'mult', value: 0.7 }, { stat: 'orders.conversion', op: 'mult', value: 0.7 }],
      responses: [{ id: 'patchMango', name: 'Patch the driver', desc: 'Upgrade MangoDB and replay the lost writes', cost: 1e9, endsEvent: true }] },
    // A provider outage (designdoc Module 4b): everything on AWZ goes down
    { id: 'yeast', name: 'AWZ us-yeast-1 outage', icon: '🍞', era: 5, threat: true,
      desc: 'Your cloud provider is down: on-demand and reserved AWZ capacity is gone until it is back',
      trigger: { type: 'random', meanInterval: 4 * 3600, minGap: 3600 },
      requires: [{ metric: 'awzShare', gte: 0.25 }],
      warning: 0, duration: [300, 1200],
      effects: [{ stat: 'awz.up', op: 'mult', value: 0 }],
      preparedBy: [{ upgrade: 'multicloud', severity: -0.8, hint: 'Multi-cloud: a second provider carries on' }] },
    // Era 6: attacks grow with your fame
    { id: 'ddos', name: 'DDoS attack', icon: '☄️', era: 6, threat: true, incident: 'big',
      desc: 'A botnet floods you: 10-50 junk requests for every real visitor. Elastic hosting bills for all of it',
      trigger: { type: 'random', meanInterval: 3 * 3600, minGap: 45 * 60 },
      warning: [5, 20], duration: [300, 1800],
      effects: [{ stat: 'traffic.junk', op: 'add', value: [10, 50] }],
      preparedBy: [
        { upgrade: 'ddosprotect', hint: 'DDoS protection absorbs it' },
        { upgrade: 'ratelimit', hint: 'Rate limiting blocks some' },
        { upgrade: 'apigateway', hint: 'An API gateway filters some' },
        { upgrade: 'monitoring', hint: 'Monitoring warns you sooner' },
      ],
      responses: [{ id: 'underAttack', name: '"Under attack" mode', when: 'both', duration: 'event',
                    desc: 'Challenge every visitor: -80% attack traffic, but -20% signups and -10% bookings',
                    effects: [{ stat: 'traffic.junk', op: 'pct', value: -0.8 }, { stat: 'saas.signup', op: 'pct', value: -0.2 },
                              { stat: 'bookings.conversion', op: 'pct', value: -0.1 }] }] },
    // The uptime SLA's con: service credits while uptime is under 99.9%
    { id: 'slabreach', name: 'SLA breached', icon: '📉', era: 6,
      desc: 'Uptime under 99.9%: you owe customers service credits (-15% subscription revenue)',
      trigger: { type: 'threshold', metric: 'downtime', gte: 0.001, warnAt: 0.0005 },
      requires: [{ upgrade: 'sla', gte: 1 }],
      warning: 'meter', duration: null,
      effects: [{ stat: 'saas.price', op: 'mult', value: 0.85 }],
      preparedBy: [{ upgrade: 'multiaz', hint: 'More zones, fewer outages' }, { upgrade: 'statuspage', hint: 'Keep the site up' }] },
    // Goggle Cloud's con (designdoc Module 4b)
    { id: 'sunset', name: 'Goggle is shutting down a service', icon: '🪦', era: 6, threat: true,
      desc: 'A service you use is being retired: -15% server compute until you migrate off it',
      trigger: { type: 'random', meanInterval: 4 * 3600, minGap: 3600 },
      requires: [{ upgrade: 'gogglecloud', gte: 1 }],
      warning: 600, duration: [1200, 2400],
      effects: [{ stat: 'servers.computeMult', op: 'pct', value: -0.15 }],
      preparedBy: [{ upgrade: 'azzure', hint: 'Switch to Azzure to be rid of it' }],
      responses: [{ id: 'migrateService', name: 'Migrate off it', desc: 'Move to another service', cost: 1e12, when: 'both', endsEvent: true }] },
    // Era 7: incidents
    { id: 'dcoutage', name: 'Data-centre outage', icon: '🌑', era: 7, threat: true, incident: 'big',
      desc: 'A data centre goes dark: with one zone the site is down; each extra zone halves it',
      trigger: { type: 'random', meanInterval: 3 * 3600, minGap: 3600 },
      warning: 0, duration: [600, 1800],
      effects: [{ stat: 'site.up', op: 'mult', value: 0 }],
      preparedBy: [{ upgrade: 'multiaz', severity: -0.5, hint: 'Availability zones (-50% a zone)' }],
      responses: [{ id: 'failover', name: 'Fail over', desc: 'Move traffic to a healthy data centre', cost: 1e15, cooldown: 60, endsEvent: true }] },
    { id: 'breach', name: 'Security breach', icon: '🕵️', era: 7, threat: true, incident: 'big',
      desc: 'Customer data leaked: fines (-20% revenue), half the signups, and customers leave',
      trigger: { type: 'random', meanInterval: 6 * 3600, minGap: 2 * 3600 },
      warning: 0, duration: [1800, 3600],
      effects: [{ stat: 'revenue.mult', op: 'mult', value: 0.8 }, { stat: 'saas.signup', op: 'mult', value: 0.5 }],
      onHit: [{ op: 'scale', target: 'reputation', value: 0.7 }, { op: 'scale', target: 'customers', value: 0.92 }],
      preparedBy: [{ upgrade: 'securitytier', severity: -0.3, hint: 'Security tiers (-30% a tier)' }],
      responses: [{ id: 'incidentResponse', name: 'Incident response', desc: 'Contain it, tell customers, pay the fines', cost: 3e15, endsEvent: true }] },
    // Era 8: a platform's problems
    { id: 'regionoutage', name: 'Region outage', icon: '🌋', era: 8, threat: true, incident: 'big',
      desc: 'A whole cloud region goes dark',
      trigger: { type: 'random', meanInterval: 5 * 3600, minGap: 3600 },
      warning: 0, duration: [900, 2400],
      effects: [{ stat: 'site.up', op: 'mult', value: 0 }],
      preparedBy: [
        { upgrade: 'regions', severity: -0.12, hint: 'More regions share the load (-12% a region)' },
        { upgrade: 'drplan', severity: -0.25, duration: -0.2, hint: 'A disaster recovery plan (-25% a level)' },
        { upgrade: 'multiaz', severity: -0.1, hint: 'Availability zones help a little' },
      ],
      responses: [{ id: 'failoverRegion', name: 'Fail over region', desc: 'Send everyone to the next region', cost: 1e18, cooldown: 60, endsEvent: true }] },
    { id: 'flashsale', name: 'Merchant flash sale', icon: '⚡', era: 8,
      desc: 'A big merchant runs a flash sale: 3-10x traffic you don\'t control. Serve it and cash in',
      trigger: { type: 'random', meanInterval: 90 * 60, minGap: 20 * 60 },
      warning: [5, 15], duration: [300, 900],
      effects: [{ stat: 'traffic.spike', op: 'mult', value: [3, 10] }],
      preparedBy: [
        { upgrade: 'kubernetes', hint: 'Autoscaling follows it' },
        { upgrade: 'regions', hint: 'More regions to serve it' },
        { upgrade: 'monitoring', hint: 'Monitoring warns you sooner' },
      ] },
    { id: 'audit', name: 'Enterprise customer audit', icon: '📋', era: 8,
      desc: 'A big customer audits you: pass (SOC 2 and 99.9% uptime) and the deal lands',
      trigger: { type: 'scheduled', every: 8 * 3600, first: 2 * 3600 },
      warning: 3 * 3600, duration: 60,
      effects: [],
      passWhen: [{ upgrade: 'securitytier', gte: 3 }, { metric: 'uptime', gte: 0.999 }],
      onPass: [{ op: 'scale', target: 'customers', value: 1.15 }, { op: 'scale', target: 'merchants', value: 1.05 }],
      preparedBy: [{ upgrade: 'securitytier', hint: 'SOC 2 compliance' }, { upgrade: 'multiaz', hint: '99.9% uptime' }] },
    // Era 9: power is the limit
    { id: 'heatwave', name: 'Heatwave', icon: '🥵', era: 9, threat: true,
      desc: 'The grid is stretched: -30% power for your data centres',
      trigger: { type: 'random', meanInterval: 4 * 3600, minGap: 3600 },
      warning: [60, 300], duration: [900, 1800],
      effects: [{ stat: 'capacity.power', op: 'mult', value: 0.7 }],
      preparedBy: [{ upgrade: 'solarfarm', severity: -0.1, hint: 'Your own solar farm (-10% a level)' }, { upgrade: 'powergrid', hint: 'Spare power contracts' }] },
  ],
};

// Metrics a condition (era gate, event trigger) may name, with how the era card shows them.
// Ones the sim cannot measure yet (measured: false) read as 0 until their era is built.
const METRIC_INFO = {
  earned:          { label: 'earned',            fmt: 'money', measured: true },
  sales:           { label: 'sales',             fmt: 'count', measured: true },
  orders:          { label: 'orders',            fmt: 'count', measured: true },
  bookings:        { label: 'bookings',          fmt: 'count', measured: true },
  visitorsPerDay:  { label: 'visitors a day',    fmt: 'count', measured: true },
  revenuePerMonth: { label: 'revenue a month',   fmt: 'money', measured: true },
  activeSellers:   { label: 'active sellers',    fmt: 'count', measured: true },
  mrr:             { label: 'MRR',               fmt: 'money', measured: true },
  uptime:          { label: 'uptime',            fmt: 'pct', measured: true },
  downtime:        { label: 'downtime',          fmt: 'pct', measured: true },
  merchants:       { label: 'merchants',         fmt: 'count', measured: true },
  valuation:       { label: 'IPO valuation',     fmt: 'money', measured: true },
  storageLoad:     { label: 'storage used',      fmt: 'pct', measured: true },
  sharedShare:     { label: 'capacity on shared hosting', fmt: 'pct', measured: true },
  awzShare:        { label: 'capacity on AWZ',   fmt: 'pct', measured: true },
};
const METRICS = Object.keys(METRIC_INFO);
// Traffic sources (designdoc Module 2). Reputation multiplies the ones in REPUTATION_CHANNELS.
const CHANNELS = ['organic', 'paid', 'referral', 'direct'];
const REPUTATION_CHANNELS = ['organic', 'referral'];
// Resources the throughput sim checks every tick: load = demand / capacity (CONTENT.resources)
const RESOURCES = Object.keys(CONTENT.resources);
// Upgrade categories hires level for free: one stat 'staff.levels.<cat>' each (the Team tab)
const STAFF_CATS = Object.keys(CONTENT.stats).filter(k => k.startsWith('staff.levels.')).map(k => k.slice('staff.levels.'.length));
// Resources only buyers use (caps: checkout writes, booking jobs): overload loses those conversions, not visitors
const CHECKOUT_RESOURCES = RESOURCES.filter(r => CONTENT.resources[r].caps);
// Resources owned hardware draws on (power): overload throttles those servers
const FLEET_RESOURCES = RESOURCES.filter(r => CONTENT.resources[r].fleet);
// Resources whose capacity is a stat and whose demand is visitors x perVisitor.<id> (database, sync...)
const STAT_RESOURCES = RESOURCES.filter(r => !['compute', 'bandwidth', 'storage'].includes(r) && !CONTENT.resources[r].caps && !CONTENT.resources[r].fleet);
// Customers who stay (CONTENT.stocks): sellers, customers, merchants
const STOCKS = Object.keys(CONTENT.stocks || {});
// Founder Experience perks (task-20): bought between runs, they last for every later run
const FOUNDER_PERKS = CONTENT.founder?.perks || [];
const MONTH_DAYS = 30;                 // a game month is 30 game days (progression.daySeconds each)

/** Upkeep ($/s) of a set of owned levels { upgradeId: level }. Tiers replace, so only the current tier's upkeep counts. */
function upkeepOf(levels, C = CONTENT) {
  let sum = 0;
  for (const u of C.upgrades) {
    const n = levels[u.id] || 0;
    if (!n) continue;
    if (u.kind === 'oneoff') sum += u.upkeep;
    else if (u.kind === 'levelled') sum += u.tiers ? u.tiers[Math.min(n, u.tiers.length) - 1].upkeep : u.upkeep * n;
  }
  return sum;
}
// Hosting models by billing kind (designdoc Module 2)
const HOSTING = CONTENT.hosting.models;
const FLEET = HOSTING.filter(m => m.billing === 'flat');      // bought server by server
const HOSTING_BY = Object.fromEntries(HOSTING.filter(m => m.billing !== 'flat').map(m => [m.billing, m])); // plan, ondemand, serverless
const HOSTING_RESOURCES = ['compute', 'bandwidth'];            // what servers add (storage is the disk upgrade)

// Levels a new game starts with (none): the trickle must beat this setup's upkeep
const STARTING_LEVELS = {};

// Event trigger types and when a response button shows
const TRIGGER_TYPES = ['random', 'threshold', 'countdown', 'scheduled', 'external', 'once'];
const RESPONSE_WHEN = ['active', 'warning', 'both'];
// State fields a response's 'set' op may change
const RESPONSE_TARGETS = ['logsGB'];
// What an event's onHit/onPass/onFail 'scale' ops may scale: state fields and stocks
const HIT_TARGETS = ['reputation', 'audience', ...STOCKS];
const INCIDENT_TIERS = ['small', 'big'];  // staff stat 'staff.<tier>' answers events with that incident
const SECURITY_FILTER_MAX = 0.98;       // bot and attack traffic can never be blocked completely
// State fields an upgrade's onBuy 'set' op may change
const BUY_TARGETS = ['techDebt'];
const AUDIENCE_MIN = 0.25;             // outages never shrink the search audience below this multiplier
const EVENT_PREP_MAX = 3;              // preparedBy can at most triple an event's warning, duration or severity
const EVENT_DEBUG_WARNING = 10;        // s: longest warning when the debug panel fires an event
const EVENT_RATE_SMOOTHING = 30;       // s: how quickly a meter's fill-rate estimate follows changes
const EVENT_ONCE_LATE = 60;           // s: a 'once' event still fires this long past its time (a reload), then it is skipped
const EVENT_FORECAST_HORIZON = 6 * 3600; // s: scheduled waves show on the forecast strip this far ahead

/** Check CONTENT against the schema above; returns a list of problems (empty = valid). */
function validateContent(C) {
  const errs = [];
  const err = (where, msg) => errs.push(`${where}: ${msg}`);
  const num = v => typeof v === 'number' && isFinite(v);
  const isRange = v => Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]) && v[0] <= v[1];
  const eraOk = e => Number.isInteger(e) && C.eras.some(x => x.id === e);

  for (const [k, s] of Object.entries(C.stats)) {
    if (!num(s.base)) err(`stat ${k}`, 'base must be a number');
    if (s.max != null && !(num(s.max) && s.max >= s.base)) err(`stat ${k}`, 'max must be a number >= base');
  }

  const mods = (where, list, allowRange) => {
    if (!Array.isArray(list)) return err(where, 'effects must be a list');
    for (const m of list) {
      if (!C.stats[m.stat]) err(where, `unknown stat '${m.stat}'`);
      if (!['add', 'pct', 'mult'].includes(m.op)) err(where, `bad op '${m.op}'`);
      if (!(num(m.value) || (allowRange && isRange(m.value)))) err(where, `bad value for ${m.stat}`);
    }
  };
  const ids = new Set(C.upgrades.map(u => u.id));
  const conds = (where, list) => {
    for (const c of list || []) {
      const ok = c.metric ? METRICS.includes(c.metric) : c.upgrade ? ids.has(c.upgrade) : !!C.stats[c.stat];
      if (!ok) err(where, `unknown condition target '${c.metric || c.upgrade || c.stat}'`);
      if (!num(c.gte)) err(where, 'condition needs a numeric gte');
    }
  };

  const seen = new Set();
  for (const u of C.upgrades) {
    const w = `upgrade ${u.id}`;
    if (!u.id || seen.has(u.id)) err(w, 'missing or duplicate id');
    seen.add(u.id);
    if (!u.name) err(w, 'missing name');
    if (!eraOk(u.era)) err(w, 'era must be an era id');
    switch (u.kind) {
      case 'tap':
        if (!num(u.cooldown) || u.cooldown < 0) err(w, 'cooldown must be >= 0');
        if (!Array.isArray(u.onTap) || !u.onTap.length) err(w, 'onTap must list ops');
        for (const op of u.onTap || []) {
          if (op.op === 'gain') { if (!['posts', 'health'].includes(op.target) || !num(op.value)) err(w, 'bad gain op'); }
          else if (op.op === 'mod') {
            if (!(num(op.duration) && op.duration > 0)) err(w, 'mod needs a duration > 0');
            mods(w, op.effects);
          } else if (op.op === 'burst') {
            if (!num(op.duration)) err(w, 'burst needs a duration');
            if (!CHANNELS.includes(op.channel)) err(w, `burst channel must be one of ${CHANNELS.join(', ')}`);
            if (op.scaleStat && !C.stats[op.scaleStat]) err(w, `unknown scaleStat '${op.scaleStat}'`);
          } else err(w, `unknown tap op '${op.op}'`);
        }
        break;
      case 'levelled':
        if (u.tiers) {
          if (!u.tiers.length) err(w, 'tiers is empty');
          u.tiers.forEach((t, i) => {
            if (!t.name || !num(t.cost) || !num(t.upkeep)) err(`${w} tier ${i + 1}`, 'needs name, cost, upkeep');
            if (t.era != null && !eraOk(t.era)) err(`${w} tier ${i + 1}`, 'bad era');
            mods(`${w} tier ${i + 1}`, t.effects);
          });
        } else {
          if (!num(u.baseCost) || u.baseCost <= 0) err(w, 'baseCost must be > 0');
          if (!num(u.growth) || u.growth <= 1) err(w, 'growth must be > 1');
          // Eras 1-4 are tuned to the designdoc range (task-18); eras 5-9 still await their own tuning pass
          else if (u.era <= 4 && (u.growth < 1.07 || u.growth > 1.15)) err(w, 'growth must be 1.07 to 1.15 in eras 1-4 (designdoc Module 6)');
          if (!num(u.upkeep)) err(w, 'upkeep must be a number');
          if (u.maxLevel != null && !(Number.isInteger(u.maxLevel) && u.maxLevel > 0)) err(w, 'maxLevel must be a positive integer');
          mods(w, u.effects);
        }
        break;
      case 'oneoff':
        if (!num(u.cost) || !num(u.upkeep)) err(w, 'needs cost and upkeep');
        mods(w, u.effects);
        break;
      case 'slider':
        if (![u.min, u.max, u.step, u.costPerSec].every(num) || u.step <= 0 || u.max <= u.min) err(w, 'needs min < max, step > 0, costPerSec');
        if (u.start != null && !(num(u.start) && u.start >= u.min && u.start <= u.max)) err(w, 'start must be within min..max');
        if (u.costStat && !C.stats[u.costStat]) err(w, `unknown costStat '${u.costStat}'`);
        if (u.labels && !(Array.isArray(u.labels) && u.labels.length === Math.round((u.max - u.min) / u.step) + 1)) err(w, 'labels needs one name per setting');
        for (const sh of u.show || []) if (!C.stats[sh.stat] || !sh.label) err(w, `show needs a known stat and a label ('${sh.stat}')`);
        mods(w, u.effects);
        break;
      default: err(w, `unknown kind '${u.kind}'`);
    }
    if (u.requires || u.group) {
      if (u.kind !== 'levelled' && u.kind !== 'oneoff') err(w, 'requires and group are for levelled and oneoff rows');
      conds(w, u.requires);
      if (u.group != null && !(typeof u.group === 'string' && C.upgrades.filter(x => x.group === u.group).length > 1)) err(w, 'group needs a name shared by 2+ rows');
    }
    if (u.onBuy && !(['levelled', 'oneoff'].includes(u.kind) && Array.isArray(u.onBuy)
        && u.onBuy.every(op => op.op === 'set' && BUY_TARGETS.includes(op.target) && num(op.value)))) err(w, 'bad onBuy');
  }
  // Staff stats must point at something: 'auto.<id>' at a tap, 'staff.levels.<cat>' at a category with levelled rows
  for (const k of Object.keys(C.stats)) {
    if (k.startsWith('auto.') && C.upgrades.find(u => u.id === k.slice(5))?.kind !== 'tap') err(`stat ${k}`, 'auto.<id> needs a tap with that id');
    if (k.startsWith('staff.levels.') && !C.upgrades.some(u => u.cat === k.slice(13) && u.kind === 'levelled' && !u.tiers))
      err(`stat ${k}`, 'staff.levels.<cat> needs levelled rows with that cat');
  }
  for (const u of C.upgrades) if (u.noStaff != null && u.noStaff !== true) err(`upgrade ${u.id}`, 'noStaff must be true or left out');
  const res = C.resources || {};
  if (!Object.keys(res).length) err('resources', 'needs at least one resource');
  for (const [id, r] of Object.entries(res)) {
    const w = `resource ${id}`;
    if (!r.name || !eraOk(r.era)) err(w, 'needs name and an era');
    if (!C.stats['capacity.' + id]) err(w, `needs a stat capacity.${id}`);
    if (r.caps && r.fleet) err(w, 'caps and fleet are different kinds: pick one');
    if (r.caps != null) {
      const m = (C.revenueModels || {})[r.caps];
      if (!m || m.planned || m.stock || m.spare) err(w, `caps must name a per-visitor revenue model, not '${r.caps}'`);
      if (!C.stats[r.per]) err(w, `caps needs per: a stat of units per conversion, not '${r.per}'`);
    } else if (r.fleet != null) {
      if (r.fleet !== true) err(w, 'fleet must be true or left out');
      if (!(C.hosting?.models || []).some(m => m.power > 0)) err(w, 'a fleet resource needs a hosting model with power');
    } else if (id !== 'storage' && !C.stats['perVisitor.' + id]) err(w, `needs a stat perVisitor.${id}`);
  }
  for (const id of HOSTING_RESOURCES) if (!res[id] || res[id].era !== 1) err('resources', `${id} must be an era 1 resource (servers add it)`);
  for (const [id, k] of Object.entries(C.stocks || {})) {
    const w = `stock ${id}`;
    if (!k.name || !eraOk(k.era)) err(w, 'needs name and an era');
    for (const f of ['join', 'churn']) if (!C.stats[k[f]]) err(w, `${f} must name a stat`);
    if (k.traffic != null && !C.stats[k.traffic]) err(w, 'traffic must name a stat');
    if (C.stats[id] || ['posts', 'subscribers', 'money'].includes(id)) err(w, 'id clashes with a stat or state field');
  }
  if (STOCKS.length && !C.stats['stocks.repChurn']) err('stocks', 'need the stat stocks.repChurn');

  C.eras.forEach((e, i) => {
    const w = `era ${e.id}`;
    if (e.id !== i + 1) err(w, 'eras must be numbered 1, 2, 3... in order');
    if (!e.name || !e.revenueModel) err(w, 'needs name and revenueModel');
    else if (!(C.revenueModels || {})[e.revenueModel]) err(w, `unknown revenueModel '${e.revenueModel}'`);
    for (const c of e.advanceWhen || []) if (c.for != null && !(num(c.for) && c.for > 0)) err(w, "condition 'for' must be seconds > 0");
    if (!Array.isArray(e.advanceWhen) || !e.advanceWhen.length) err(w, 'needs advanceWhen conditions');
    conds(w, e.advanceWhen);
    if (e.launchCost != null && !(num(e.launchCost) && e.launchCost > 0)) err(w, 'launchCost must be > 0');
    for (const v of e.variants || []) {
      if (!v.id || !v.name) err(`${w} variant`, 'needs id and name');
      mods(`${w} variant ${v.id}`, v.effects);
    }
  });
  for (const [id, m] of Object.entries(C.revenueModels || {})) {
    const w = `revenueModel ${id}`;
    if (!m.name) err(w, 'needs name');
    if (m.planned) continue;
    if (m.stock != null && m.spare != null) err(w, 'stock and spare are different kinds: pick one');
    const need = m.stock != null ? ['value'] : ['conversion', 'value'];
    for (const k of need) if (!C.stats[m[k]]) err(w, `${k} must name a stat`);
    if (m.stock != null && !(C.stocks || {})[m.stock]) err(w, `stock must name a stock, not '${m.stock}'`);
    if (m.spare != null && !HOSTING_RESOURCES.includes(m.spare)) err(w, `spare must be one of ${HOSTING_RESOURCES.join(', ')}`);
    if (m.counts && !(METRIC_INFO[m.counts] && METRIC_INFO[m.counts].measured)) err(w, `counts must name a measured metric`);
    if (m.counts && (m.stock != null || m.spare != null)) err(w, 'only per-visitor models count conversions');
  }
  if (C.revenueModels && C.eras[0] && C.revenueModels[C.eras[0].revenueModel]?.planned) err('era 1', 'revenue model cannot be planned');
  const pr = C.progression || {};
  if (!(num(pr.costStep) && pr.costStep > 1)) err('progression', 'costStep must be > 1');
  if (!(num(pr.launchBase) && pr.launchBase > 0)) err('progression', 'launchBase must be > 0');
  if (!(num(pr.daySeconds) && pr.daySeconds > 0)) err('progression', 'daySeconds must be > 0');
  if (!(Number.isInteger(pr.windowBuckets) && pr.windowBuckets > 1)) err('progression', 'windowBuckets must be an integer > 1');
  if (!(Array.isArray(pr.milestones) && pr.milestones.every((l, i) => Number.isInteger(l) && l > 0 && (!i || l > pr.milestones[i - 1]))))
    err('progression', 'milestones must be rising positive integers');
  if (!(num(pr.milestoneMult) && pr.milestoneMult >= 1)) err('progression', 'milestoneMult must be >= 1');
  // Tiered rows that span eras should step up by about costStep per era (designdoc Module 6)
  for (const u of C.upgrades) if (u.tiers && num(pr.costStep)) {
    const firstOf = {};
    for (const t of u.tiers) { const e = t.era || u.era; if (num(t.cost) && firstOf[e] == null) firstOf[e] = t.cost; }
    const es = Object.keys(firstOf).map(Number).sort((a, b) => a - b);
    for (let i = 1; i < es.length; i++) {
      const perEra = Math.pow(firstOf[es[i]] / firstOf[es[i - 1]], 1 / (es[i] - es[i - 1]));
      if (perEra < pr.costStep / 10 || perEra > pr.costStep * 10)
        err(`upgrade ${u.id}`, `era ${es[i]} tier costs x${Math.round(perEra)} per era, expected ~x${pr.costStep}`);
    }
  }
  const ho = C.hosting || {};
  if (!(num(ho.targetLoad) && ho.targetLoad > 0 && ho.targetLoad < 1)) err('hosting', 'targetLoad must be between 0 and 1');
  if (C.stats['latency.slowAt'] && num(ho.targetLoad) && ho.targetLoad >= C.stats['latency.slowAt'].base)
    err('hosting', 'targetLoad should be below latency.slowAt, or elastic capacity only scales once visitors suffer');
  const sb = ho.spikeBill || {};
  if (!(num(sb.window) && sb.window > 0 && num(sb.jump) && sb.jump > 1 && num(sb.min) && sb.min >= 0)) err('hosting', 'spikeBill needs window > 0, jump > 1, min >= 0');
  const hIds = new Set();
  const capOk = (w, cap) => {
    if (!cap || typeof cap !== 'object') return err(w, 'needs capacity { compute, bandwidth }');
    for (const r of HOSTING_RESOURCES) if (!(num(cap[r]) && cap[r] >= 0)) err(w, `capacity.${r} must be a number >= 0`);
    for (const r in cap) if (!HOSTING_RESOURCES.includes(r)) err(w, `capacity: unknown resource '${r}'`);
  };
  for (const m of ho.models || []) {
    const w = `hosting ${m.id}`;
    if (!m.id || hIds.has(m.id)) err(w, 'missing or duplicate id');
    hIds.add(m.id);
    if (!m.name) err(w, 'missing name');
    if (!eraOk(m.era)) err(w, 'era must be an era id');
    if (m.billing === 'plan') {
      if (!ids.has(m.plan)) err(w, `plan must name an upgrade, not '${m.plan}'`);
    } else if (m.billing === 'flat') {
      if (!(num(m.upfront) && m.upfront >= 0 && num(m.running) && m.running >= 0)) err(w, 'needs upfront and running >= 0');
      if (!((num(m.delay) && m.delay >= 0) || (isRange(m.delay) && m.delay[0] >= 0))) err(w, 'delay must be seconds or [min, max]');
      if (!(num(m.refund) && m.refund >= 0 && m.refund <= 1)) err(w, 'refund must be 0..1');
      capOk(w, m.capacity);
      if (m.effects) mods(w, m.effects);
      if (m.failures && !(num(m.failures.mtbf) && m.failures.mtbf > 0 && num(m.failures.repair) && m.failures.repair > 0))
        err(w, 'failures needs mtbf > 0 and repair > 0');
      if (m.failures?.event != null && C.events.find(e => e.id === m.failures.event)?.trigger?.type !== 'external')
        err(w, `failures.event must name an event with an external trigger, not '${m.failures.event}'`);
    } else if (m.billing === 'ondemand') {
      if (!(num(m.running) && m.running >= 0 && num(m.spinUp) && m.spinUp >= 0)) err(w, 'needs running and spinUp >= 0');
      capOk(w, m.capacity);
      if (!HOSTING_RESOURCES.some(r => m.capacity?.[r] > 0)) err(w, 'instances must add some capacity');
    } else if (m.billing === 'serverless') {
      if (!(num(m.perRequest) && m.perRequest >= 0)) err(w, 'needs perRequest >= 0');
      if (!(num(m.coldBounce) && m.coldBounce >= 0 && m.coldBounce < 1 && num(m.coldLatency) && m.coldLatency >= 0)) err(w, 'needs coldBounce 0..1 and coldLatency >= 0');
    } else err(w, `unknown billing '${m.billing}'`);
    conds(w, m.requires);
    if (m.upStat != null && !C.stats[m.upStat]) err(w, `upStat must name a stat, not '${m.upStat}'`);
    if (m.power != null && !(m.billing === 'flat' && num(m.power) && m.power > 0)) err(w, 'power (MW per server) is for flat models, > 0');
  }
  for (const kind of ['plan', 'ondemand', 'serverless'])
    if ((ho.models || []).filter(m => m.billing === kind).length > 1) err('hosting', `at most one '${kind}' model`);

  const fo = C.founder || {};
  if (!(num(fo.ipo?.fx) && fo.ipo.fx > 0 && num(fo.ipo.perTenX) && fo.ipo.perTenX >= 0)) err('founder', 'ipo needs fx > 0 and perTenX >= 0');
  if (fo.acquisition) {
    if (!eraOk(fo.acquisition.fromEra)) err('founder', 'acquisition.fromEra must be an era id');
    for (const [e, n] of Object.entries(fo.acquisition.fx || {})) if (!eraOk(Number(e)) || !(num(n) && n > 0)) err('founder', `acquisition fx for era ${e} must be > 0`);
  }
  const perkIds = new Set();
  for (const p of fo.perks || []) {
    const w = `founder perk ${p.id}`;
    if (!p.id || perkIds.has(p.id) || !p.name) err(w, 'needs a unique id and a name');
    perkIds.add(p.id);
    if ((p.costs == null) === (p.cost == null)) err(w, 'needs costs (a list) or cost (every level), not both');
    if (p.costs != null && !(Array.isArray(p.costs) && p.costs.length && p.costs.every(c => Number.isInteger(c) && c > 0))) err(w, 'costs must be whole FX > 0');
    if (p.cost != null && !(Number.isInteger(p.cost) && p.cost > 0)) err(w, 'cost must be whole FX > 0');
    const kinds = ['effects', 'tiers', 'variant'].filter(k => p[k] != null);
    if (kinds.length !== 1) err(w, 'needs exactly one of effects, tiers, variant');
    if (p.effects) mods(w, p.effects);
    if (p.tiers) {
      if (!Array.isArray(p.costs) || p.tiers.length !== p.costs.length) err(w, 'tiers need one cost each (costs)');
      for (const t of p.tiers) mods(w, t.effects);
    }
    if (p.variant && !(num(p.variant.upside) && p.variant.upside >= 0 && num(p.variant.downside) && p.variant.downside >= 0)) err(w, 'variant needs upside and downside >= 0');
  }
  const era1Variants = C.eras[0]?.variants || [];
  if (!era1Variants.length) err('era 1', 'needs variants (the niches on the setup screen)');
  for (const v of era1Variants) if (!v.post) err(`era 1 variant ${v.id}`, 'needs post (flavour text)');
  for (const v of era1Variants) for (const m of v.effects || []) if (m.downside != null && m.downside !== true) err(`era 1 variant ${v.id}`, 'downside must be true or left out');
  const su = C.setup || {};
  if (!Array.isArray(su.names) || !su.names.length) err('setup', 'names must be a non-empty list');
  if (!/^\.[a-z]{2,}$/.test(su.domainSuffix || '')) err('setup', "domainSuffix must look like '.com'");
  if (!(Number.isInteger(su.nameMax) && su.nameMax > 0) || !(Number.isInteger(su.domainMax) && su.domainMax > 0)) err('setup', 'nameMax and domainMax must be positive integers');
  for (const k of Object.keys(su.effectLabels || {})) if (!C.stats[k]) err('setup', `effectLabels: unknown stat '${k}'`);

  if (C.stats['income.trickle'] && !(C.stats['income.trickle'].base > upkeepOf(STARTING_LEVELS, C)))
    err('stat income.trickle', 'trickle income must exceed the upkeep of the starting setup');
  for (const k of ['income.trickle', 'revenue.conversion', 'revenue.value', 'latency.slowAt'])
    if (!C.stats[k]) err(`stat ${k}`, 'required by the throughput sim');
  for (const k of ['growth.organic', 'techDebt.perPost', 'techDebt.max', 'crash.grace', 'crash.churnRate', 'crash.maxLoss', 'offline.cap'])
    if (!C.stats[k]) err(`stat ${k}`, 'required by decay and crashes');
    else if (!(C.stats[k].base >= 0)) err(`stat ${k}`, 'must be >= 0');
  if (C.stats['crash.maxLoss'] && !(C.stats['crash.maxLoss'].base <= 1)) err('stat crash.maxLoss', 'must be at most 1');
  for (const k of ['traffic.junk', 'security.filter', 'events.threatSeverity', 'ondemand.spinUpMult', 'ondemand.costMult',
                   'staff.respondDelay', 'valuation.multiple'])
    if (!C.stats[k]) err(`stat ${k}`, 'required by the eras 5-9 mechanics');
  if (C.stats['latency.slowAt'] && !(C.stats['latency.slowAt'].base > 0 && C.stats['latency.slowAt'].base < 1))
    err('stat latency.slowAt', 'must be between 0 and 1');

  const evIds = new Set(), respIds = new Set();
  for (const e of C.events) {
    const w = `event ${e.id}`;
    if (!e.id || evIds.has(e.id)) err(w, 'missing or duplicate id');
    evIds.add(e.id);
    if (!e.name) err(w, 'missing name');
    if (!eraOk(e.era)) err(w, 'era must be an era id');
    const t = e.trigger || {};
    if (!TRIGGER_TYPES.includes(t.type)) err(w, 'bad trigger type');
    if (t.type === 'random' && !(num(t.meanInterval) && t.meanInterval > (t.minGap || 0) && (t.minGap == null || t.minGap >= 0)))
      err(w, 'random trigger needs meanInterval > minGap >= 0');
    if (t.type === 'threshold') {
      conds(w, [t]);
      if (t.warnAt != null && !(num(t.warnAt) && t.warnAt < t.gte)) err(w, 'warnAt must be below gte');
    }
    if ((t.type === 'countdown' || t.type === 'scheduled') && !(num(t.every) && t.every > 0)) err(w, `${t.type} trigger needs every > 0`);
    if (t.type === 'scheduled' && t.first != null && !(num(t.first) && t.first >= 0)) err(w, 'first must be >= 0');
    if (t.type === 'once' && !(num(t.at) && t.at >= 0)) err(w, 'once trigger needs at >= 0');
    if (!(e.duration === null || (num(e.duration) && e.duration > 0) || isRange(e.duration))) err(w, 'duration must be seconds, [min,max] or null');
    if (!(e.warning === 'meter' || (num(e.warning) && e.warning >= 0) || isRange(e.warning))) err(w, "warning must be seconds, [min,max] or 'meter'");
    if (e.warning === 'meter' && t.type !== 'threshold') err(w, "warning 'meter' needs a threshold trigger");
    if (e.duration === null && t.type !== 'threshold' && !(e.responses || []).some(r => r.endsEvent))
      err(w, 'an event without a duration needs a threshold trigger or a response that ends it');
    mods(w, e.effects, true);
    conds(w, e.requires);
    for (const p of e.preparedBy || []) {
      if (!ids.has(p.upgrade)) err(w, `preparedBy unknown upgrade '${p.upgrade}'`);
      for (const f of ['warning', 'duration', 'severity']) if (p[f] != null && !num(p[f])) err(w, `preparedBy ${p.upgrade}: ${f} must be a number`);
    }
    conds(w, e.preventedBy);
    if (e.threat != null && e.threat !== true) err(w, 'threat must be true or left out');
    if (e.incident != null) {
      if (!INCIDENT_TIERS.includes(e.incident)) err(w, `incident must be one of ${INCIDENT_TIERS.join(', ')}`);
      else if (!C.stats['staff.' + e.incident]) err(w, `incident needs the stat staff.${e.incident}`);
      if (!(e.responses || []).length) err(w, 'an incident needs a response for staff to tap');
    }
    for (const f of ['onHit', 'onPass', 'onFail']) {
      if (e[f] == null) continue;
      if (!Array.isArray(e[f])) { err(w, `${f} must be a list`); continue; }
      for (const op of e[f]) if (op.op !== 'scale' || !HIT_TARGETS.includes(op.target) || !(num(op.value) && op.value >= 0))
        err(w, `${f}: ops are { op: 'scale', target: one of ${HIT_TARGETS.join(', ')}, value >= 0 }`);
    }
    if ((e.onPass || e.onFail) && !e.passWhen) err(w, 'onPass and onFail need passWhen');
    if (e.passWhen) { if (!Array.isArray(e.passWhen) || !e.passWhen.length) err(w, 'passWhen must list conditions'); else conds(w, e.passWhen); }
    for (const r of e.responses || []) {
      const rw = `${w} response ${r.id}`;
      if (!r.id || !r.name) err(w, 'response needs id and name');
      if (respIds.has(r.id)) err(rw, 'duplicate response id');
      respIds.add(r.id);
      if (r.cost != null && !(num(r.cost) && r.cost >= 0)) err(rw, 'cost must be >= 0');
      if (r.cooldown != null && !(num(r.cooldown) && r.cooldown >= 0)) err(rw, 'cooldown must be >= 0');
      if (r.when != null && !RESPONSE_WHEN.includes(r.when)) err(rw, `when must be one of ${RESPONSE_WHEN.join(', ')}`);
      if (r.effects) {
        mods(rw, r.effects);
        if (!(r.duration === 'event' || (num(r.duration) && r.duration > 0))) err(rw, "effects need a duration (seconds or 'event')");
      }
      for (const op of r.ops || []) if (op.op !== 'set' || !RESPONSE_TARGETS.includes(op.target) || !num(op.value)) err(rw, 'bad op');
      if (!r.effects && !r.ops && !r.endsEvent) err(rw, 'does nothing');
    }
  }
  return errs;
}

// Debug panel options
const DEBUG = {
  speeds: [1, 10, 100],
  money: [100, 10000, 1000000],
  away: [10 * 60, 3600, 4 * 3600],   // 'Simulate time away' buttons (s)
  versionTaps: 5,
  tapWindowMs: 2000,
};
