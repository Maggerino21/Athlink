@AGENTS.md

# web/ — the staff dashboard (PARKED)

**Parked since the Players Lounge pivot (2026-12-11).** Don't build here unless Magne asks.
The staff platform comes back later as "the big one", sold to clubs whose squads already
use the Lounge (see `docs/players-lounge-brief.md`). Everything below is kept so that work
can resume without relearning it. It was moved out of the root CLAUDE.md, so it only loads
when working in this folder.

> **Nothing in the staff web app has been verified signed in.** Everything below the login
> is built, typechecked and production-built, but Claude cannot enter a password, so the
> whole authenticated surface — club creation, Club page, Calendar editing and deletion,
> the Match paste form — has only ever been exercised at the database layer or rendered
> statically. Assume UI-level bugs remain until a human clicks through.

## Stack and running it

Next.js 16 (App Router) / React 19 / Tailwind v4. `middleware.ts` is now **`proxy.ts`**
(exporting `proxy()`). Read `node_modules/next/dist/docs/` before writing Next-specific code.

```bash
cd web && npm run dev    # :3000  (npm start = prod, needs a build first)
```

Needs `web/.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

## Structure

```
web/
  proxy.ts                # Auth gate. Redirects signed-out → /login, signed-in away from /login,/signup
  app/
    globals.css           # Design tokens — DO NOT write raw hex/rgba in components
    login/page.tsx
    signup/page.tsx       # Staff only: creates a NEW club
    dashboard/
      layout.tsx          # Auth guard (role must be 'staff')
      DashboardShell.tsx  # Client tab switcher — all tabs live here, no route changes
      tabs/               # OverviewTab, AthletesTab, CalendarTab, FeedbackTab,
                          # TasksTab, GroupsTab, ClubTab, NewEventTab
      athletes/AthletesClient.tsx   # also exports AvatarCircle, reused by other tabs
      InvitePeople.tsx    # Add athletes / Add staff dialogs + "get a new code"
      NotStaffNotice.tsx  # shown to non-staff; must NOT redirect (see below)
  components/
    Sidebar.tsx
    DateField.tsx         # replaces <input type="date"> everywhere
    OpponentCrest.tsx     # badge with initials fallback
  lib/
    auth.ts               # getSessionProfile() — React cache(), one profile fetch/request
    clubTheme.ts          # palette + nearestClubColor()
    badgeColor.ts         # samples a club badge to suggest a palette colour (browser only)
    parseFixtures.ts      # parses a pasted fixture list (37 unit-tested cases)
    syncFixtures.ts       # pulls provider fixtures, writes via RPC
    database.types.ts     # hand-maintained — update when you add columns
    supabase/{client,server}.ts
```

**Do not redirect non-staff away from `/dashboard`.** `proxy.ts` bounces any signed-in user
from `/login` back to `/dashboard`, so redirecting produces an infinite loop. `NotStaffNotice`
renders an explanation with a sign-out button instead — signing out is the only exit that
resolves the state.

**Navigation is tab state, not routing.** `DashboardShell` holds a `DashTab` in
`useState` and conditionally renders one tab component. The `/dashboard/*` route folders
exist but the sidebar does not navigate to them — it calls `onTabChange`.

`'profile'` is a `DashTab` like any other but is deliberately **absent from `NAV`** — it is
reached by clicking your own name at the foot of the sidebar.

**Name and club name live in `DashboardShell` state, not in the props they arrive as.**
Both are editable (Profile and Club respectively) and the sidebar has to pick a change up
without a reload — a reload would reset the active tab and bounce you to Overview. Any
future editable identity field needs the same treatment.

## Tabs

All tabs are built and backed by live Supabase queries (no mock data).

| Tab | Notes |
|---|---|
| Overview | KPI cards (athletes, unread feedback, pending/overdue tasks) + upcoming matches & events |
| Athletes | Athlete list with per-athlete task/feedback counts → `AthletesClient` detail |
| Calendar | Month grid, events + matches, athlete filter (honours `event_assignments`; absent rows = whole squad), day panel. Add / edit / remove per item, "Clear this day", matchday editor (meet time, meeting point, notes), restore for hidden fixtures |
| Feedback | Athlete list → history; compose modal with AI process-and-preview before sending |
| Tasks | Table with filters/search, complete/delete inline, assign-task modal |
| Groups | Create/edit/delete groups, manage members, slide-in side panels |
| New event | Category picker → per-type form (**match** / training / home / rehab / meeting / generic / vacation) |
| Club | Club name (manager only), staff and athlete lists, promote/demote, soft removal, invite codes |
| Profile | Your own account — name, email, role, club, joined date. Name and language are editable |

## UI conventions

**The web app has its own layout language (2026-10-02).** It shares the phone's materials
— greys, text levels, radii, event palette — but not its architecture. `DESIGN.md` is the
full specification.

- **It fills the window.** No centred column; panels tile to every edge with an even 8px
  gutter. A centred 960px stack is the most recognisable shape of a generated dashboard.
- **Sizes are unequal, and the size is the argument.** A grid of identical cards tells a
  coach nothing about what matters.
- **Numbers are set like numbers** — `.figure`, `clamp(42px, 4.6vw, 86px)` at weight 200.

The home screen (`OverviewTab`) was rebuilt **2026-10-03** as six equal cards, three by
two — equal sizes, unequal fills. `OverviewTab` loads; `HomeView` renders from a
`HomeData`, so the layout can be looked at without a session. **Calendar** followed: the
month as one ruled card, events as a type square + line, the day panel as Home's light
card. The other tabs are not converted yet.

**Four surfaces, named for their job**: `--surface-recessed` (wells) · `--surface-raised`
(cards) · `--surface-hover` · `--surface-active` (current).

**The typeface is Archivo, not Inter.** Loaded variable in `app/layout.tsx`.

What changed in the 2026-10-01 rebuild on the phone's design system, and why it must not
come back:

- **Surfaces are opaque, and a card is a fill and nothing else.** `.panel` /
  `.panel-strong` — no `rgba()` fills, no backdrop blur, **no 1px outline and no coloured
  bar down the left edge**. Inputs show an edge only while focused.
- **No club colour on the web, at all (2026-12-10).** The `--accent*` tokens,
  `accentTokens()`, `.btn-accent` and the colour pickers are gone. Home's next match is
  `.card-feature`, "today" is a near-white circle, the main action is `.btn-primary`.
  Signup still samples a badge into `clubs.primary_color` silently, because the phone
  tints its tab bar with it.
- **The canvas carries the phone's Home light** — hue 200, on a blurred fixed
  `body::before` (`--glow-core/-wide/-side`) with grain over it. The canvas fill is on
  `html` only: painted on `body` too it covers the `z-index: -1` light.
- **"Current" is brightness**, not a tint. **The primary button is a near-white pill.**
- **Event colours come from the tokens**, derived from mobile's `matteAccent()`.
- **An event type is a label, never a filled card.** Small fills (month-grid pills, type
  badges) are fine.
- **A group's colour is a dot beside its name**, not the whole card.
- **No emoji, anywhere.** **Never write raw hex or `rgba()` in components.**
- **A side panel beside a long list must be `position: sticky`, its row needs
  `minHeight: 100%` (not `height: 100%`), and the panel needs `alignSelf: flex-start`** —
  otherwise picking the 24th player opens a panel scrolled out of view.
- **Slide-in side panels** sit at `translateX(100%)` while closed. Their container must use
  `overflow: clip`, **not** `overflow: hidden` — `hidden` lets focus scroll the page sideways.
- **Avoid native `<select>`** (use a custom dropdown like `AthleteSelect` in `TasksTab.tsx`)
  and **never use `<input type="date">`** (use `components/DateField.tsx`; its `min` prop
  also decides the opening month).
- **The palette is curated** — 18 football-informed colours in `lib/clubTheme.ts`.
  `nearestClubColor()` maps an arbitrary hex onto the nearest one using CIELAB distance.
- **Say "staff", never "coaches"** in UI copy.

## Known gaps

- **The Match paste form has never rendered.** `lib/parseFixtures.ts` has 37 passing unit
  tests, but the confirm table and the insert are unexercised.
- **`database.types.ts` drifts** — hand-maintained, already missed five columns once.
- **Fixture sync has no visible state** — the Club page should show "Fixtures updated
  5 minutes ago · Refresh".
- **Cancelled fixtures linger** — nothing prunes a match that vanished from the feed.
- **Feedback and tasks are never pushed from the web.**

## How fixture sync runs

`DashboardShell` triggers it on mount when the club has an `external_team_id` and the last
sync is over 6h old (`isSyncStale`). It is silent and un-awaited so a provider outage
cannot block the dashboard. The `football` edge function returns fixtures; the
`sync_external_fixtures(jsonb)` RPC writes them, taking the club from the caller's own
profile. The throttle lives on the club row, so it is at most 4 requests/club/day — but it
only runs when staff open the **web** dashboard. With the web parked, nothing syncs; a
scheduled job is the eventual fix. Manual entry (`NewEventTab`'s single match or
paste-a-list) writes `source = 'manual'` rows, which a sync never touches.
