# Uptime Tycoon: improvement suggestions

Dec 21, 2026 · outside review of v0.21.0

Written as an outsider with idle-game and web-ops experience. Based on playing the build at phone size (390×844), reading `designdoc`, `js/content.js` and the task list. The foundation is strong. The sim is real, all content is data, nine eras exist, prestige works and there is a balancing bot. Most of what follows is about **focus, clarity and retention**, not more content.

Each item is tagged **[Impact / Effort]** (H/M/L).

---

## 1. Top 5, if you only do five things

1. **Fix the action-button sprawl (§2.1).** By era 6 there are 16 action buttons, and they cover the traffic map almost completely. That map is the game's best feature, and it disappears just when the game gets interesting.
2. **Make the bottleneck the main actor (§3.1).** The design pillar is "always a bottleneck", but the UI treats it as one bar among many. Tapping the bottleneck should take you straight to what fixes it.
3. **Add a real "while you were away" hook loop (§4.1).** Idle games live or die on the return visit. Give the player a reason to come back at a chosen time, not just a summary.
4. **Make prestige deeper (§5.1).** Four Founder perks are not enough to carry runs 2 to 10. This is where long-term players stay or leave.
5. **Offer PWA install and notifications (§6.1).** A phone idle game that can't sit on the home screen, or ping you that Black Friday starts in 10 minutes, gives up most of its retention.

---

## 2. Screen and UI

### 2.1 Action buttons: retire, merge and automate them **[H / M]**
I saw this at era 6: Write a tutorial, Share on social, Send newsletter, Maintenance, Paid ads, Run a sale, Buyer emails, Pricing, Guest post, Cache slider, Support tickets, Seller outreach, PR campaign, Product demo, Plans… That's 16 cells in a 3-column grid filling the lower 60% of the screen.

- **Retire actions from old eras.** A SaaS founder isn't writing blog tutorials. When the matching hire automates an action, collapse it into a small "automated ✓" chip, or drop it from the grid.
- **Split verbs from settings.** Pricing, Plans, Cache aggressiveness and Paid ads are *settings*, not actions. Move them to a "Business" panel or the matching tab, and keep the grid for cooldown actions only.
- **Cap the grid at about 6 visible actions**, with "More ▾" for the rest. Sort by "ready now" first.
- **Keep the map at 35–40% of screen height** whatever the era. It's the identity of the game.

### 2.2 Make the start screen's defaults work **[M / L]**
The name field shows "Byte Bakery" as placeholder text, which looks filled in. Tapping Launch then fails with "Give your startup a name." Either use the placeholder as the default value, or auto-roll a name with the dice button on first load. The fewer taps before first play, the better. Every extra tap loses players at the very top of the funnel.

### 2.3 One "next goal" line, always visible **[H / L]**
The era gate panel ("Earned $0.008 / $900 · Launch cost $0.008 / $100") is good but sits too far down the page. Put one line under the status bar: **"Next: Side Hustle, $412 / $900 · ~6 min"**. The design doc already asks for "show the next goal and how long it will take". Make it the most visible text after cash.

### 2.4 Badge buys you can afford, and the recommended buy **[H / L]**
- A dot on any tab holding something you can afford.
- One card per screen marked **"Fixes bottleneck"** (the doc's UI rules already want this; make it loud: a coloured border plus a sort-to-top).
- A "Buy best" long-press for players who just want to make progress on the train.

### 2.5 Show $/s as a trend, not just a number **[M / L]**
A 30-second sparkline next to the income figure. Players feel growth through slope. A flat line is a nudge to act, and a rising one is the reward.

### 2.6 Fewer numbers in the header **[M / L]**
"0 sellers · 0 customers · MRR $111 · rep 51%" plus four stat boxes plus five resource pills plus health is a lot for a phone. Show only the stats that drive *this* era's gate, and tuck the rest into the Stats view.

---

## 3. Core loop and game feel

### 3.1 The bottleneck should drive the whole game **[H / M]**
Right now the bottleneck is a label. Make it the main actor:
- Pulse the bottleneck node on the map (the doc's plan; make sure it reads at a glance).
- **Tap the node → open the upgrades that raise that resource**, sorted by how much each fixes it.
- When the bottleneck *moves* (you fixed bandwidth, now compute limits you), show a small celebration: "Bandwidth fixed! New bottleneck: Compute". That moment is the core reward and should feel like a win.

### 3.2 Fill the dead first minute **[H / L]**
At launch: $0.008, 0.7 visitors/s, first upgrade $5. That's about a minute with almost nothing to buy. The first 60 seconds should give 3 to 4 purchases and one event. Ideas:
- A free scripted "your first post went viral on a forum" wave at about 20s, to teach events while it's safe.
- Start with $10, or make the first Bandwidth plan cost $1.

### 3.3 Make dropped traffic hurt visibly **[M / L]**
Red dots are great. Add a running **"$ lost to drops"** counter during spikes ("You turned away $1,240 in that spike"). Lost money is a stronger motivator than earned money, and it sells capacity upgrades for you.

### 3.4 Events need a moment of choice **[M / M]**
Most events are prepared-for or not, then one tap to respond. Add small trade-off choices that fit the startup-sim side:
- *Bot flood:* "Block the whole range (lose 5% real users) or rate-limit (slower, costs compute)?"
- *Acquisition offer mid-run:* take FX now, or decline for a bigger multiplier later.
- *Investor offer:* $X now for 20% of future revenue.
- *Big customer wants a custom feature:* MRR boost, but tech debt.

This is where the "real concepts, light touch" pillar can shine.

### 3.5 Tech debt as a visible pressure **[M / L]**
Tech debt already exists in the state (`techDebt`). Surface it as a meter that creeps up and ties into bad-deploy odds. Real engineers will recognise it and smile, and it gives "Refactor code" a dramatic reason to exist.

### 3.6 Audio and haptic payoffs at milestones **[L / L]**
Synth sounds exist. Make sure there's a distinct sound for: era advance, level-10/25/50 milestone x2, bottleneck moved, and surviving a wave with 0 drops.

---

## 4. Retention and session design

### 4.1 Design the return visit **[H / M]**
The doc lists "session target: 2 min or 20 min?" as still open. Answer: **both, by design**.
- **2-minute check-in:** the away summary, then 1 to 3 clear "do this now" items (fix the crash, spend the backlog, set up for the next wave), then leave. Add a **"Collect & plan"** screen that lists those items.
- **20-minute session:** waves on the forecast bar that land *while you're playing* reward staying.
- Let the player **pick when to come back**: "Schedule a marketing push for 8 pm" (a timed boost that pays out more if you're there to respond). This builds an appointment habit without dark patterns.

### 4.2 Away summary that tells a story **[M / L]**
Instead of "earned $X, crashed at Y", write it as a mini news feed in the startup's name: *"02:14: Cloud Nine Notes hit the front page of HackerNoose. 03:40: Disk filled up, site down 38 min. Lost 4% of readers."* It fits the parody tone and makes absence feel eventful.

### 4.3 Daily goals or contracts **[M / M]**
Three small daily objectives ("Survive a spike with no drops", "Reach 99.5% uptime for an hour", "Hire your first dev"). A cheap, well-proven retention loop. Reward FX fragments or a temporary multiplier, never anything you can only get by grinding.

### 4.4 Offline cap upgrades as a big early carrot **[M / L]**
The base offline cap is 4h. Show players the cap ("Simulated up to 4h; you were away 9h") and point them to the upgrade that extends it. Making idle time longer is one of the most valued upgrades in the genre.

---

## 5. Long-term progression

### 5.1 Prestige needs a tree, not a list **[H / M]**
There are four perks (playbook, seed, network, niche). That's enough for one or two prestiges, not twenty. Suggestions:
- A **Founder tree** with 15–25 nodes across branches: *Engineer* (cheaper code upgrades, start with refactor levels), *Growth hacker* (traffic, action cooldowns), *Operator* (offline cap, grace period, auto-responses), *Dealmaker* (better variants, acquisition offers).
- **Start-of-run automation as a perk**: "Start with Freelance writer hired". Skipping the early tedium on run 5 is the best reward the genre has.
- **Challenge runs** (unlocked after the first IPO): "No cloud", "Single provider", "Bootstrapped (no paid ads)", each with a unique perk reward. These fit the theme well and add replay value cheaply.

### 5.2 Business variants beyond era 1 **[H / H]**
The design doc's "Idea: business variants per era" is the single best idea not yet built. Era 1 has three niches. Add 2–3 per era (era 2: e-books / t-shirts / consulting; era 6: dev tools / HR software / analytics). Each one changes the main bottleneck. This is what makes run 3 feel different from run 1.

### 5.3 Achievements with in-joke names **[M / L]**
"Hug of death survivor", "us-yeast-1 veteran", "It's always DNS", "Friday deploy", "Five nines". They cost almost nothing, players screenshot them, and they reward the industry-savvy audience.

---

## 6. Platform and tech

### 6.1 PWA: manifest, service worker, notifications **[H / M]**
- `manifest.json` + icons for a real home-screen install (full-screen, no browser bar).
- A service worker to cache assets, so the game "works offline once loaded" as the design pillar says.
- Opt-in local notifications: "Black Friday in 10 min", "Your site is down", "Offline cap reached". These must be **opt-in and sparse**. Players leave games that spam them.

### 6.2 Cloud save sync **[M / M]**
Export/import strings work, but players switch phones and clear browsers. A tiny optional sync (a code-based save slot on a small backend) saves real heartbreak. Wait until the game has outside players.

### 6.3 Guard the save against bad releases **[M / L]**
Keep the last 3 saves in localStorage with versions (`save.prev1`, `save.prev2`). A broken migration in a weeks-long idle game costs players weeks. The cost to add this is about 20 lines.

### 6.4 Simulate the offline catch-up in bigger steps **[L / M]**
24h × 10 ticks/s = 864k ticks on return. Check the load time on a low-end Android phone. If it's slow, simulate offline time in coarse steps (e.g. 1s or 10s) with event rolls batched.

### 6.5 Analytics, even just local **[M / L]**
Before public launch, log (locally or anonymously) where players stall: time per era, last screen before quitting, which actions are never used. The balancing bot plays as a perfect optimiser. Real players don't, and that gap is where churn hides.

---

## 7. Balancing and content

### 7.1 Test the bot against "lazy" profiles too **[H / M]**
The bot buys the best-value upgrade. Add profiles that match the design targets: *casual* (checks in every 4h, buys 5 things, leaves), *active* (plays 20 min straight), *neglectful* (comes back after 24h). Tune era times against the **casual** profile, because that's who the targets are written for ("a casual player checking in a few times a day").

### 7.2 The 5-minute rule needs a UI, not just a balance target **[M / L]**
Task-23 covers the next-buy gap. Pair it with a UI rule: if nothing affordable is useful, the screen says so and points to the action that speeds things up ("Run a PR campaign to reach Load balancer sooner"). A dead wait with a reason feels fine. A dead wait with no reason feels broken.

### 7.3 Teach a little with the "what is this?" line **[M / L]**
Open question 1 (realism level): **yes, add a one-line explainer on every card, behind an ⓘ tap.** "A load balancer spreads visitors across servers so one dying doesn't take the site down." It costs nothing for players who don't care, and it delights those who do. It also gives the game its niche: the idle game that teaches you how the internet works.

### 7.4 Parody brand check before any public release **[M / L]**
The doc already flags this. Some names (Shopifly, Goggle, MetaBook) sit close to well-known marks. Parody is usually fine for personal projects, but have a backup name list ready before any app store submission.

---

## 8. Suggested order

| Phase | Items | Why first |
| --- | --- | --- |
| Now (next 1–2 tasks) | 2.1, 2.2, 2.3, 3.2 | Fixes what a first-time player sees in the first 5 minutes |
| Next | 3.1, 2.4, 4.2, 6.3, 7.3 | Makes the core pillar visible; cheap, high-value features |
| Then | 6.1, 4.1, 5.1, 7.1 | Retention: return visits, install, long-term goals |
| Later | 5.2, 3.4, 4.3, 5.3, 6.2 | Depth and replay value once the core loop is proven |
