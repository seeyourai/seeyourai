# Auto mode: spreading jobs across plans by capacity and pace

Status: opt-in placement is implemented. See the remaining slices below.

An owner often pays for several AI plans at once: a Claude plan on each computer or account, Codex, Gemini through
Antigravity, Grok, and sometimes credit on an Anthropic API key. Capacity a plan does not use before it resets is
lost. With auto mode off, the router (`src/lib/jobs/placement.ts`) tries each tier's routes in a **fixed order** (`TIER_ROUTES`
in `model-tiers.ts`, which the owner can reorder). It also moves a route to the back when its tool is low
(`lowCredit`, under 10% left) and skips it when the tool is out (`outOfCredit`, from `ai-setup/credit.ts`). It does
not look at how much room a plan has, when the plan resets, or whether a small plan should be left alone.

**Auto mode** uses the same tiers and the same `pickPlacement` function. Within a tier, it ranks eligible routes
by the owner's plan order, plan preferences, and available meter data.

## The rules (owner's words, as defaults)

1. **Prefer the best plans for hard work.** Flagship and Frontier jobs prefer plans marked for hard work among
   usable plans at the same owner rank. When the tier has a known meter, Workhorse and Small prefer other plans
   at the same rank unless a best plan is far enough behind pace to have spare capacity.
2. **Use plans that reset soonest first**, weighted by how much room they still have.
3. **Use all plan sizes up to 100% by default.** For Small and Workhorse, use small plans with known meters
   first at equal owner rank. The owner holds these plans for a month and wants to use their capacity before it
   expires.
4. **The owner's order wins over the meters.** The owner can give a list from "use first" to "use last" (for
   example, "use up Codex before Grok"), and a cap for each plan. The router decides only within those. A primary
   agent can still name a tool, model or tier for a job. That is its judgement, and the placement line shows it.
5. **Save API-key credit for last.** Hold the `api-key` plan while a subscription can run the tier. If every
   eligible subscription is held, out of credit, or unavailable, the key can run. During the last 24 hours
   or last 20% of the budget window, whichever is longer, use the key first if it has room under its cap.

## What a plan is, and what it reports

A **plan** is one billable pool: a tool plus the account signed in to it. The same account on two computers is one
plan with two places to run, so its meter and its spending are counted once. Two accounts of the same tool are two
plans. The plan's id is the tool plus a short hash of the account. It never contains the email. The owner gives
each plan a name in chat, such as `work-claude` or `spare-codex`, and the name is what every view shows.

Everything below is already read today, through each computer's AI setup report (`AiSetup.tools[]`: `usage`,
`signedIn.plan`, `readAt`). Auto mode only reads it:

| Field | Source today | Notes |
|---|---|---|
| windows (used %, resets at, length) | `ProviderLimitWindow[]` from `plan-limits.ts`, `codex-limits.ts`, `grok-limits.ts`, `agy-limits.ts` | The length comes from the label (5-hour, 7-day, Monthly) or, for Codex, `windowDurationMins` |
| which windows count | window `group` | The tool-wide windows, plus the window of the model the route runs: Claude's per-model weekly cap for `claude:opus`, and Antigravity's Gemini group (its other model group is never routed to) |
| size | `signedIn.plan` (for example "Max", "Pro", "Plus") | Mapped to `small`, `normal` or `big`. An unknown plan name is `normal`. The owner can correct it in chat |
| reading age | `AiSetup.readAt` | Older than `CREDIT_READING_MAX_AGE_MS` (15 min) counts as **unknown**, as in `credit.ts` |
| API-key credit | none: there is no meter | The owner states a budget and an expiry. Spending is the sum of `costUsd` on jobs with `billing: 'api-key'` since the budget was set. Its one "window" resets at the expiry, so "use it before it expires" works the same way |

## How a pick is scored

The scoring is a pure function, `planStanding(plan, routeModel, openJobs, settings, now)`, in
`src/lib/jobs/plan-capacity.ts`. Like `placement.ts` and `credit.ts`, it has no Node imports. For each window `w`
that counts:

- `used` is the window's percent used. Each job already open on the plan adds a fixed step (3 points), because
  meters are read about once a minute and lag behind a burst of jobs.
- `room = cap − used`. Owner caps override the **100% default** for all sizes.
- `hoursLeft = max(0.5, hours until resetsAt)`.
- `behind = percent of the window elapsed − used`. A positive number means the plan is behind its pace and has
  spare capacity.

From these the plan gets:

- **room**: the smallest `room` over its windows. At 0 or below, the plan is **held** ("work-claude kept at its cap
  of 95%"). It is skipped the way `outOfCredit` skips a tool today. A spent window is still `outOfCredit`.
- **urgency**: for the longest window (weekly, monthly, or the key's expiry), `room / hoursLeft`. This is the
  number of points per hour the plan must spend to be used up by its reset. It captures both "resets soonest" and
  "has the most room", and the placement line can state it in words.
- **spare best plan**: the plan is marked best for hard work, and its longest window is at least 15 points behind
  pace.

Order of tries in `pickAmong` with auto mode on:

1. **The tier ladder, unchanged.** The cheapest tier that satisfies the job wins, and Frontier is used only when it
   is asked for.
2. **Eligible routes are the tier's routes.** `TIER_ROUTES` becomes the set of tools that are good enough for a
   tier. Its order also breaks ties when every meter in the tier is unknown.
3. Before sorting a tier, hold API-key routes if any subscription route is usable in the same availability
   pass and the key is outside its deadline window. The placement reason says “api-key is kept until the
   subscription plans for this tier are used up”.
4. Each (route, computer) pair maps to a plan, and the pairs are sorted by:
   1. not held;
   2. API-key routes inside the deadline window;
   3. routes with a plan before routes without a plan when the tier has a known meter;
   4. the owner's rank: their position in the plan order. Plans not in the list take the place of `*`, or go at the
      end when there is no `*`;
   5. for Small and Workhorse, known small plans first. Flagship and Frontier prefer best plans. When the
      tier has a known meter, Small and Workhorse reserve the remaining best plans for hard work unless
      they have spare capacity. Small plans with unknown meters go last at their rank;
   6. if the tier has a known meter, known before unknown, then urgency, highest first;
   7. if every meter is unknown, fixed route order;
   8. a worker before this computer, the least busy, then by name.

The existing `lowCredit` reshuffle is replaced by the cap. One rule now covers "nearly out" and "keep some back".

The reason line says why a plan was picked: "Running on demo-linux (Workhorse · Codex) because spare-codex resets
at 16:40 with 40% to use; work-claude is kept for hard work".

## When meters are unknown

Unknown never means empty, the same rule as `credit.ts`. An unknown plan (never read, a reading older than 15
minutes, or a tool that cannot report, such as some Grok accounts) is still usable. It takes **one job at a time**
and cannot qualify as a spare best plan. At equal rank and plan preference, known meters come first. When every
meter in a tier is unknown, owner rank still applies and small plans with unknown meters still go last at their
rank. The fixed route order breaks ties after those rules and the Flagship or Frontier best-plan preference.

A route without a plan, such as an API-key tool with no budget meter, takes one open job per computer and
tool. Queued jobs count toward that slot. When it is occupied, the reason names the tool and computer,
for example “Codex on demo-linux has no meter and a job already open”.

Auto starts parse the request, load cards, and build the agent package before joining the start chain.
The chain takes a fresh placement snapshot and saves the job so another start can see it. If the pick changes,
the request prepares the new route outside the chain and checks placement again before saving.

## Owner settings (few, by design)

These are kept in the install config, next to `TIER_ROUTES_*`, and parsed by pure functions in the style of
`parseRoutesText`:

- `AUTO_MODE`: `on` or `off`. Off keeps today's fixed order.
- `PLAN_ORDER`: for example `spare-codex, grok, *, work-claude`.
- `PLAN_CAPS`: for example `grok=50, work-claude=95`. This is the most of any window the router will use.
- `PLAN_HARD_WORK`: the plans kept for hard work. The default is the biggest Claude plan.
- `PLAN_NAMES`: plan id to name.
- `API_KEY_BUDGET`: amount in USD, expiry date, start date. Both dates use `YYYY-MM-DD` at midnight UTC.
  The start is inclusive and stays fixed across restarts and other config edits. Update it when opening a new
  budget period.

The `api-key` plan uses the existing Claude Agent SDK runner. It competes on tier routes that include Claude
when a signed-in owner starts a job without a runner choice, card runner label, or Agent SDK agent default.
The primary checks for a key it can use locally, and workers can advertise that they have a jobs key.
The budget is a placement cap based on reported job costs and the existing open-job reservation. Explicit runner
choices and starts pinned to a computer use their existing runner and limits. The deadline is reached when
the hours to expiry are at most `max(24, 0.2 × budget window hours)`. A deadline pick reports the expiry and
the percentage of the original budget left, for example “api-key expires at 2026-12-02 00:00 UTC with 75% left,
so it is used now”.

Anything above this floor is the primary agent's judgement, which it shows on the card.

## The steward's actions

The owner sets this up by talking to the steward on their computer. The settings page is where they check the
result, not the main way in.

- **Read**: `GET /api/plans` (and `seeyourai plans`) returns each plan's standing: its meters, room, urgency, cap,
  rank and state. The primary agent reads the same endpoint before it names a tool, so the router and the agent work
  from one picture.
- **Suggest**: the steward gives a proposed order and caps with a one-line reason for each plan, as one chat card
  with one decision (Apply / Not now).
- **Change**: `PATCH /api/plans` is an owner-scoped action. The steward calls it only on the owner's own word in
  that chat. It uses the same owner gate as other owner-only settings (billing keys), and mail from another agent
  never counts as that word. Each change is recorded as an event ("plan order changed by the steward on the owner's
  word"), so the dashboard and the steward's next summary show who changed what.

## The dashboard view

A **Plans** section next to the AI setup section. It has one row per plan, in the order the router will use them.
Each row shows:

- the name, the tool, and the computers the plan is on;
- a bar for the tightest window, with a tick at the pace line (percent of the window elapsed) and a tick at the cap;
- the reset time;
- the state: `using first`, `spare`, `kept for hard work`, `held at cap`, `out until …` or `meter unknown`;
- the jobs open on the plan now.

An owner session can reorder plans and edit caps there, because owner actions must also exist in the dashboard. Any
other session sees the section read-only. Pull-request screenshots use example data only, from a throwaway home
with invented plans and computers (demo-host, demo-linux, helperbot).

## Tests (injected clock)

Every function takes `now`. No test reads a real meter. Fixtures build windows relative to a fixed
`NOW`, as `tests/tool-credit.test.ts` does. Cases:

- Urgency order: a plan with 40% room resetting in 2h comes before one with 60% room resetting in 5 days.
- Every size is usable just below its default cap of 100% and held at the cap. Owner caps override the default.
- For Small and Workhorse, a known small plan goes first at equal owner rank even with less urgency. Holds and
  owner rank still take precedence.
- The owner's order beats urgency. `*` places the plans that are not listed. An unknown name in `PLAN_ORDER` is
  reported, not ignored.
- Best plans win for Flagship and Frontier after holds and owner rank, even against a more urgent small plan. For
  Workhorse and Small, best plans can move forward when they fall at least 15 points behind pace. Advancing the
  clock changes that answer.
- Open jobs add their step, so a burst of five jobs does not all go to one plan.
- A reading older than 15 minutes is unknown and allows one job at a time. With all meters unknown, holds and
  owner rank still apply, small plans go last at equal rank, and the fixed route order breaks ties.
- A route without a plan allows one open job per computer and tool. Two starts see each other's saved jobs even
  when one package build is paused.
- The same account on two computers counts as one plan, and only the plan's id and name appear in output, never the
  account.
- API-key budget: the money spent comes from jobs' `costUsd`, the expiry acts as the reset, and the plan is held
  once the budget is spent or capped.
- The API key is held while a subscription can run the tier. It can run when the subscriptions for that tier
  are all out of credit, held, or unavailable. It takes precedence at the deadline, including the 24-hour
  minimum and the 20% cutoff for longer windows. A pick just outside the deadline still uses a subscription.
- Auto mode off gives exactly today's `placement.test.ts` results.

## Implementation slices

1. **`plan-capacity.ts`**, pure: plans from the AI setup reports (one per account), `planStanding`, the settings
   parsers, and their tests.
2. **Placement**: `pickAmong` sorts the tries by plan standing when `AUTO_MODE=on` (default off), held plans are
   skipped, the reason lines are updated, and the cap replaces `lowCredit`. `placementCandidates` attaches each
   tool's plan id to the candidate.
3. **API-key credit as a plan**: the budget setting, spending from job records, and a route that picks the
   `agent-sdk` runner (today a runner is chosen apart from placement, in `job-runner.ts`).
4. **`GET/PATCH /api/plans`**, `seeyourai plans`, and the steward skill text (read, suggest, change on the owner's
   word).
5. **Dashboard Plans section**, with example-data screenshots.
6. **Auto mode on by default.** The work queue's `stopAtPlan` (one Claude percent) becomes "stop when every
   eligible plan is held".
