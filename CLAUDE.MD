# Players Lounge (repo: Athlink) — Developer Reference

## What this is now — read first

**Athlink pivoted on 2026-12-11 to a players-only team app, working name Players Lounge.**
The full brief is [`docs/players-lounge-brief.md`](docs/players-lounge-brief.md) (original
PDF beside it). In short:

- **The players' own space**: the fine box, one team chat, voting, social events and
  activities. It sits beside whatever staff system a club uses (Glimt: XPS Network, moving
  to something in-house) rather than competing with it.
- **Sold cheaply per team**, self-serve, to any team: pro, semi-pro or amateur. The first
  real squad is **Bodø/Glimt** — the co-founder plays there.
- **The staff platform is parked, not deleted.** `web/` (notes moved to `web/CLAUDE.md`),
  the staff mobile screens, AI feedback, tasks and groups stay in the repo but get no new
  work. They return later as "the big one", sold to clubs whose squads already use the
  Lounge.
- **The repo, bundle and package names still say Athlink.** The product name is undecided —
  don't rename anything until Magne does.

### Decided

| Area | Decided |
|---|---|
| Team chat | **One chat per team.** No direct messages, no group creation. This reverses the old "No chat" rule. |
| Fine box | Improved PayTheHippo: Vipps link to the **fine manager's personal account**, no merchant account, **no take rate**, staff have no access |
| Voting | End-of-season awards; "who has to do something". One shared engine — Man of the Match, awards, duty votes and fine court all run through it |
| Events | Birthdays, parties and other social events |
| Activities | Games, raffles, spin the wheel — **points, cake or duties as stakes, never money** |
| Platform | **Android is required at launch**, not later |
| Setup | **Self-serve**: a captain sets up a team in ~2 minutes with no sales call |

### Open — ask, don't assume

Name · whether staff can see the chat · team model (one `clubs` row vs a new `teams`
table) · the exact launch set · price and whether the fine pot can pay it · NO + EN or NO
only · Sportmonks at launch · moderation, retention and GDPR for minors.

On the team model, Claude's recommendation (not yet decided): **one Lounge team = one
`clubs` row** for now. Everything is keyed on `club_id`. A teams level under clubs only earns its place when "the big one" needs a club
above several teams.

### Launch timing and scope

**Launch before preseason**, when squads form and the year's routines are set — roughly
Feb–Mar 2027. That is weeks, not months, so the "proposed for launch" column of the brief
is too big as written. Claude's proposed launch set, in order (Magne has not signed off):

1. **Push notifications + Android running** on an EAS development build — de-risks
   everything else; push has never worked and does not work in Expo Go.
2. **Team chat**: text + images, plus a fine card. "Fine from a message" (long-press) is the
   feature that shows what WhatsApp can't do.
3. **Fine box as built + Vipps**, paid status, pot goal (mostly exists).
4. **Man of the Match** after every game, on the shared voting engine.
5. **Birthdays.**

Fine court, hall of fame, cake-list triggers, matchday threads and RSVP follow during the
season.

**Vipps has no prefilled payment link to a private person** (researched and tested
2026-12-11). Vipps documents none: payment requests and payment links are business
(Vippsnummer) products, and the ePayment API needs a merchant agreement. The undocumented
`vipps://send?phone=…&amount=…&message=…` from a third-party site **does not work** — on an
iPhone, Vipps opened and said "Vi kjenner ikke igjen denne QR-koden". Don't build around
a guessed Vipps URL. What's left: open Vipps with the fine manager's number and the amount
ready to paste, or a team's Vipps box (Vipps' own bøtekasse, ~19 kr per 1 000 kr). With
either, the player marks a fine paid by hand and the fine manager confirms.

## Product principles

**Polish over breadth.** Launch with a few rituals that feel finished. A squad that finds
twenty half-built features goes back to WhatsApp. **When polish and feature count compete,
cut features.**

**Win on what only a team needs, not on general chat.** WhatsApp will always be the better
general chat. The Lounge does team things WhatsApp cannot: fine someone from a message,
vote on Man of the Match, run the cake list.

**It must feel like a consumer social app** — gesture navigation, real transitions, nothing
that stutters or drops frames. Players have no patience for admin software, and treat any
team app as a chore: minimise taps and inputs in every flow.

**Built for sports people, not office workers.** Assume no tolerance for jargon, admin
screens or multi-step configuration, and that nobody reads an explanation longer than a
sentence:

- Name things after the real-world event, not the mechanism. "Get a new code", never
  "Regenerate" / "Rotate" / "Invalidate".
- No security vocabulary in the UI — no "credential", "token", "revoke", "permissions".
- State what a destructive action does **and does not** do, in plain words. Users will
  assume an action did more than it did (getting a new code does not remove anyone who
  already joined).
- Frame flows around *people* ("Add a teammate"), not artifacts ("Create an invite token").
- Anything done once or twice a season should be discoverable at the moment it is needed,
  not filed under Settings.

**No real money on chance.** Raffles and wheels with money stakes can count as lotteries or
gambling under Norwegian law, and Apple restricts real-money gaming. "Double or nothing" on
a real fine must be checked with Lotteritilsynet or a lawyer before it ships.

**Minors.** Many teams have players under 18. Launch needs at least: report and delete a
message, a designated person who can remove polls, and no votes about appearance.
Retention and a GDPR deletion path must exist before selling to clubs with youth players.

## Stack

| Layer | Technology |
|---|---|
| Mobile app (`app/`) | Expo SDK 58 / React Native 0.88. iOS and **Android** |
| Backend | Supabase (Postgres + Auth + Edge Functions + Storage + Realtime) |
| Language | TypeScript (strict) |
| Push notifications | Expo Push Notifications (`expo-notifications`) — needs a dev build |
| i18n | `react-i18next` + JSON files — five languages, see i18n below |
| Navigation | React Navigation — NativeStack |
| Animation | Reanimated 4 worklets + `react-native-gesture-handler` — UI thread only |
| UI | Matte token system in `app/src/utils/tokens.ts` |
| Parked | `web/` — Next.js 16 staff dashboard (see `web/CLAUDE.md`). AI feedback via OpenAI `gpt-4o-mini` |

## Running it

```bash
cd app && npm start      # Expo — press i / a, or scan the QR
```

Needs `app/.env` (gitignored, absent on a fresh clone) with `EXPO_PUBLIC_SUPABASE_URL` and
`EXPO_PUBLIC_SUPABASE_ANON_KEY`. A missing `.env` surfaces as **`supabaseUrl is required`**.

Supabase project ref: `wdkmlfveunzjhsbentcl` (eu-north-1). On the free tier it auto-pauses
after ~a week idle — that shows up as auth/queries hanging or "Network request failed"
against a valid URL, fixed by restoring the project from the dashboard. **Upgrade to Pro
before any real user or demo.**

**Feedback loop.** The brief assumes development from Windows via Expo Go, judged from
phone screenshots. Recent sessions have run on a Mac with the iOS Simulator available, so
screens can be checked directly there. Push, Android and the feel of the app still need a
real device and a dev build. **Android has never been run** — test it early.

## Project structure

```
app/src/
  components/
    athlete/
      sections/           # Tab content: HomeSection, ScheduleSection, FinesSection
      useFineBox.ts       # fine box reads + fineAccent()
      LiquidGlassTabBar.tsx   # retained, unused (see tab bar)
    ui/
      PressableScale.tsx  # Standard tap target — UI-thread press feedback
      Reveal.tsx          # cold-load fade
      GlassInput.tsx
      SlideUpSheet.tsx    # superseded, used by nothing — don't wire back in
  context/AuthContext.tsx # Session, profile, club_color, push token registration
  i18n/                   # index.ts, languages.ts, en/no/de/es/fr.json
  navigation/RootNavigator.tsx
  screens/
    athlete/              # HomeScreen (tab host), EventDetail, ToDo, Briefing,
                          # GiveFine, PayFine, Wheels, WheelEditor, SpinWheel
    auth/LandingScreen.tsx
    staff/                # PARKED: StaffHomeScreen, StaffAthleteDetailScreen
  utils/
    tokens.ts             # SURFACE / LINE / TEXT / RADIUS / SPACE
    theme.ts              # matteAccent(), hexToRgba(), clubGradientOrbs()
    haptics.ts            # the only entry point for haptics — six named intents
    cache.ts, format.ts
  lib/supabase.ts

supabase/
  rls.sql, fine_box.sql, athlete_actions.sql, migrations/
  functions/football/     # Sportmonks proxy

docs/players-lounge-brief.{md,pdf}
web/                      # PARKED staff dashboard
```

## Data and security rules

These all carry over from Athlink and **still apply**. Most were learned from real bugs.

### Roles and flags

`profiles.role` is only ever `athlete` or `staff`. **New responsibilities are boolean flags,
not role values** — `is_club_manager` is the precedent, and the fine manager is
`clubs.fine_manager_id`. 21 RLS policies compare `user_role() = 'staff'`; a new role value
would mean editing every one of them. The Lounge's team admin (captain) should follow the
same pattern — and may well be a player, so admin must not imply staff.

**Team roles** (`TeamRolesScreen`, avatar menu, admins only): the team admin makes others admin
(`set_team_admin`, never the last one off) and picks the botsjef (`set_fine_manager`, which
clears the Vipps number, since it was the old botsjef's phone). Players are checked with
`is_team_admin()`; `user_is_club_manager()` answers for staff only.

> **Never take `role` from `raw_user_meta_data`.** That field comes from the client-supplied
> `options.data` of `supabase.auth.signUp()`, and the anon key ships in the client bundle —
> so a client can set it to anything. Before this was fixed, anyone holding a club's invite
> code could register as staff of that club with one API call. Role must stay server-derived.

> **RLS cannot restrict columns.** The `Users can update own profile` policy once let any
> athlete run `update profiles set role='staff'` on themselves. Column-level privileges are
> the fix: `authenticated` holds UPDATE on only `full_name, avatar_url, language,
> push_token, squad_number`. **Any new privileged column on `profiles` is protected by default — never
> add it to that grant.**

> **The same trap applies to reads on `clubs`** (fixed by
> `supabase/migrations/20261110120000_security_pass_1.sql`). `staff_invite_code` was
> readable by every athlete. `authenticated` now holds SELECT on a column list that
> excludes it; staff read it through `my_staff_invite_code()`. **A new column on `clubs` is
> unreadable until added to that grant** — add it unless it is a secret.
>
> `join_club_by_code` and `create_club_for_user` are legacy RPCs with EXECUTE revoked —
> `join_club_by_code` let a throwaway staff account take over any club whose athlete code
> it knew. Joining happens only through `handle_new_user`. Don't re-grant them.

### Signup (DB trigger `handle_new_user`)

Each club has **two** 6-char codes, unique across both columns: `invite_code` (athlete) and
`staff_invite_code` (staff).

- **Create a club** (`club_name` in metadata): generates both codes, creates the club, makes
  the creator `staff`. Today only the parked web signup does this — **the Lounge needs team
  creation on the phone**, and its creator should probably be a player + admin, not staff.
- **Join** (`invite_code` in metadata): athlete code first, then staff code. Role is derived
  from whichever matched; athlete-first means a collision resolves to the lesser privilege.
- A supplied code matching no club **raises**, aborting signup (it used to create a profile
  in no club).
- No code and no club name → `athlete`, no club.

`regenerate_invite_code(p_kind)` replaces a code server-side (it must stay unique across
both columns). Surfaced as "Get a new code".

**Login today is email + password** (`signInWithPassword` in `LandingScreen`). The brief
wants passwordless email codes plus passkeys — that is new work, not a carry-over. Use a
transactional provider (Resend) for the codes; Supabase's built-in email is not for
production.

### Removal is soft, never a delete

`profiles.removed_at` marks a member as gone. Several tables reference `profiles` with
`ON DELETE NO ACTION`, so hard deletion is impossible anyway. Access is revoked through a
single chokepoint — `user_club_id()` and `user_role()` both filter on `removed_at IS NULL`,
so **every policy built on them denies removed members with no policy changes at all.**
Build new tables' policies on those helpers to inherit this.

> **`profiles` ↔ `clubs` has two foreign keys** — `profiles.club_id` and
> `clubs.fine_manager_id`. A bare `clubs(...)` embed is ambiguous and PostgREST rejects it
> with **PGRST201**. Always name the link: `clubs!profiles_club_id_fkey(...)`. Adding the
> second key once broke sign-in everywhere.

### Times

**Never slice a timestamptz string.** `iso.slice(11, 16)` reads the UTC portion — a 20:00
Oslo kick-off showed as 18:00. Use `localTime()` / `localYMD()`. **Never call
`toLocaleDateString('en-GB')`** — dates go through `utils/format.ts`. **Days to an event are
calendar days**, not `ceil(ms / 86400000)`.

### Events and matches

- **Use `visible_events_for_me(from, to)` for any player-facing event read.** An absent
  `event_assignments` row means *whole squad*, which the client cannot tell apart from
  "assigned to someone else". The RPC returns events **unordered** — sort before `[0]`.
- **Every read of `matches` must filter `suppressed_at IS NULL`.**
- **Multi-day events are one row** with `event_date` + `end_date`, expanded for display only
  (`expandEvent()`, tagged `spanDay` / `spanTotal`). Editing or deleting any day affects
  the whole block.
- `delete_calendar_item(p_kind, p_id)` is the single delete entry point: events and manual
  matches are really deleted; provider matches set `suppressed_at` (a DELETE would be
  re-created by the next sync). `restore_calendar_match(id)` reverses it.
- **Match fields have owners.** Provider-owned (`opponent`, `opponent_logo_url`,
  `match_date`, `is_home`) are overwritten every sync; `location` is
  `COALESCE(EXCLUDED, existing)`; club-owned (`meet_time`, `meet_location`, `notes`,
  `opponent_color`) never appear in `sync_external_fixtures`' `DO UPDATE`. Any new
  team-entered column must stay out of it too.
- **A match wears the opposing side's colour.** `matches.opponent_color` (nullable) is read
  through `itemAccent()` (`eventTypes.ts`), which runs it through the clay mix so a raw
  club hex never lands on screen. Nothing fills it automatically yet.
- Event types: `training` · `exercise` · `recovery` · `travel` · `meeting` · `other` ·
  `home` · `rehab` · `vacation`, plus `match`. All nine are in `EVENT_META`.

### Players write through functions

**Players have no direct UPDATE on `tasks` or `match_feedback`.** Their only writes are
`set_task_done(id, done)` and `acknowledge_feedback(id)` — SECURITY DEFINER, own rows only
(`supabase/athlete_actions.sql`). The fine box works the same way: every write except
reactions and rules goes through SECURITY DEFINER functions. Keep this pattern for chat,
votes and fines.

### Notifications

Sent from the database through `push_to()` (never from the client): chat message, fine, payment
claimed / answered, new poll, **poll closed** (`push_closed_polls`, to its voters and maker, never naming the
winner; at once when ended by hand, else cron every 5 min, once per poll via `polls.closed_push_at`), report, new role, **match added** (`push_on_match`, by hand only,
never the fixture sync) and **match in 1 hour** (`push_match_reminders`, cron every 5 min, once
per match via `matches.reminded_at`; a changed kick-off resets it). Times are Europe/Oslo.
`data.screen` picks the tab a tap opens (`HomeScreen`).

### Chat reactions, replies and mentions (Dec 2026)

- **Hold a message** → `MessageMenu`: six emoji, then Reply / Copy / Report / Block / Remove.
  One reaction per person (`message_reactions`, written by `set_message_reaction`). The set
  lives in a CHECK **and** in `CHAT_REACTIONS`; change both.
- **Swipe right** → reply (`SwipeToReply`). `messages.reply_to`; the quote is read from the
  original's row, so removing it empties every quote. The PostgREST embed is
  `reply:reply_to(...)`; `messages!reply_to` returns the replies *to* it instead.
- **"@"** lists teammates. A mention is plain text, read by `utils/mentions.ts` both when sent
  and when drawn; the server keeps only active teammates in `messages.mentions`.
- **Tap the emoji under a message** → `ReactionsScreen`: who gave which. Tapping your own there
  takes it back.
- Mentions and replies change the notification's title, and **respect mute**. A reaction notifies
  only the person who wrote the message (`push_on_reaction`): not when muted or blocked, and not
  again when someone swaps their emoji.
- **Videos** (`chatVideo.ts`): 30 s at most, 960×540, up to about 20 MB,
  in the private `chat-videos` bucket. A video message is a photo message (its still, in
  `image_path`) with `video_path` on top, so older apps show the still. Photos and
  videos share one library (the fast picker); only a video that is too long opens Apple's
  trimmer, whose old picker takes twice as long to open. **App Store version 1.1.0
  has no video player**: never import `expo-video` at the top of a file that phones get as an
  update; check `canVideo`, then `require`.

- **Live** (`20261226120000_chat_live.sql`): with the app open, a chat message shows no
  notification (`App.tsx` reads `data.kind`). It is felt instead (`incoming.ts`: a tap, and a pop
  when the ringer is on) and counted on the tab. Typing goes phone to phone on `typing:<club_id>`
  (`useTyping`), the only topic players may send on; on `chat:` only the database speaks. Scrolled
  up, the thread stands still and an arrow counts what is new.
- **App Store versions before 1.3.0 have no `expo-audio`**: same rule as `expo-video`, check then
  `require`. They get the tap without the pop.

### Announcements and pins (`20261227220000_announcements_pins.sql`)

- **An announcement is a message** with `messages.announcement` set, sent by a team admin from the
  avatar menu (`AnnounceScreen` → `send_announcement`). Title = the body's first line, text = the
  rest (`announcementParts`). It is from the team: **never show who wrote it**. `sender_id` stays for
  reports and account deletion. Versions of the app without this show it as that admin's message.
- It **gets through mute and blocks**, both the notification and the thread. The notification
  carries the title only; tapping it opens the chat with the announcement unfolded.
- **Pins** (`messages.pinned_at`, `set_message_pinned`, admins only) show in `PinnedBar`. They are
  read on their own, since a pin can be older than the page loaded, and a change is sent as a
  `pin` event, not `update`: older apps would add the old message to their thread.
- **Something that appears above a tab's list moves it**: pass `moved` to `Reveal`, or `TopFade`
  keeps drawing the light of the old place and leaves a seam.

### Polls (`20261211130000_polls.sql`, `20261226160000_polls_open_live.sql`)

- **Anonymous or with names** (`polls.anonymous`), chosen when the poll is made and never changed
  after: people vote on that promise. Names leave the server only through `polls_for_me()`, and only
  for a poll with names. `cast_vote` refuses a vote in such a poll from an app too old to say so.
- **Results always show live.** Any change sends a `poll` event (just the id) on the chat's channel;
  phones then ask `polls_for_me()` again.
- **The last vote ends the poll** (`end_full_polls`). People who cannot see it (blocked its maker,
  reported it) are not waited for, and a team of one never fills a poll. `ended_by` gets no push.

### App Store safety (`20261222100000_app_store_safety.sql`)

- **Delete account** is the `delete-account` Edge Function: photos, then
  `delete_account_data()`, then the auth user. The `profiles` row stays as "Former player" so
  the fine box still adds up, which is why `profiles.id` has **no foreign key to
  `auth.users`**. A new table holding personal data must be added to `delete_account_data()`.
- **Report** (`report_content`) and **block** (`set_blocked`). `useChat` hides blocked and
  reported messages on the phone; the server skips their pushes and unread count.
  `app_operators` lists who hears about every report. We promise to act within 24 hours.
- **Word filter**: the `filter_words` trigger masks `blocked_words` in everything players
  write. A new free-text column needs the trigger too.
- Privacy, terms and support pages: `docs/site`, uploaded by hand to
  playerslounge.netlify.app. App Store texts: `docs/app-store-listing.md`.

## Database schema (key tables)

| Table | Purpose |
|---|---|
| `profiles` | Extends `auth.users`. `role`, `club_id`, `language`, `push_token`, `avatar_url`, `is_club_manager`, `removed_at`, `squad_number` (nullable, 1–2 digits; optional at sign-up, changed from the avatar menu) |
| `clubs` | Today effectively = one team. `name`, `sport`, `invite_code` + `staff_invite_code`, `primary_color`, `fine_manager_id`, provider link (`external_*`) |
| `fine_seasons` / `fine_rules` / `fines` / `fine_payments` / `fine_reactions` | The fine box. **Players only** — staff can read none of it; staff only pick the fine manager (`set_fine_manager`). See `supabase/fine_box.sql` |
| `events` | `type`, `title`, `event_date`, `end_date`, `location`, `description`, `pdf_url`, `line_items` |
| `event_assignments` | `event_id` → `athlete_id`. Absent rows = whole squad |
| `matches` | Fixtures — see match field owners above. `source` ('manual'\|'api'), `external_id`, `suppressed_at` |
| `match_feedback`, `tasks`, `groups`, `group_members` | **Parked** staff → player features |
| `match_plans`, `self_assessments` | Defined in SQL; nothing reads them |

Planned for the Lounge (from the brief, not built): `messages` with a `type` (text, image,
fine card, poll card, event card, system) whose cards reference their row by id;
`polls` / `poll_options` / `votes` with a unique (poll, voter), anonymity enforced by RLS
(a player reads only their own vote rows) and totals from a SECURITY DEFINER function only
after the poll closes; a fine that can reference the message it came from.

RLS is enabled on every table. PDF uploads go to the **`event-pdfs`** bucket
(`{club_id}/{timestamp}_{filename}`).

## Edge Functions

| Function | Purpose |
|---|---|
| `send-notification` | `{ tokens, title, body, data }` → Expo Push API. **Source not in this repo** (deployed only), and it takes raw tokens from the client — resolve tokens server-side from member ids before chat relies on it. The app has no handler for tapping a notification yet |
| `football` | Sportmonks proxy — `ping` / `search` / `fixtures`, returns our own `{ teams }` / `{ fixtures }` shape. Holds the secret **`sportsmonks_api_key`** (that spelling) |
| `process-feedback` | **Parked.** AI-structured coach feedback via `gpt-4o-mini` |

**Chat guidance from the brief:** `messages` in Postgres is the source of truth. Deliver
live with Supabase Realtime **Broadcast (from the database)**, not Postgres Changes, which
checks RLS per subscriber per change and becomes a bottleneck. Must-haves: optimistic send,
offline queue, pagination of older messages, unread counts and app badge, mute. Compress
images on the phone; never use Supabase's server-side image transformation for chat. The
chat screen is the hardest UI in the app and is compared directly to WhatsApp — verify on a
device with screen recordings. Pro plan with the spend cap allows 500 concurrent Realtime
connections; lift the cap once matchday peaks hit it.

**Fixtures (Sportmonks)** — integrated but plan-gated. The free plan covers the Danish
Superliga only; Norwegian clubs return nothing until a paid plan (Growth €99/mo, 30
leagues). Lower Norwegian divisions are likely never covered, so **manual entry stays
first-class.** The sync only ran from the parked web dashboard, so nothing syncs today.
Integration details live in `web/CLAUDE.md`.

## Athlete app

### Tabs

Five tabs, **icons only** (**SF Symbols only** — no drawn or third-party icons in the bar; outline, `.fill` when selected; no titles). Schedule is `rectangle.grid.1x2`, because `calendar` has no filled version:
Home · Schedule · Chat · Activities · Fines.

| Tab | Component | Notes |
|---|---|---|
| Home | `HomeSection` | Next match + next up / today / to do / fines. **`ThisWeekSection` is dead code** — delete it rather than edit it |
| Schedule | `ScheduleSection` | Month pager of day cards; tap a day to reveal its events; event detail sheet |
| Fines | `FinesSection` | The fine box (botkasse), live via `useFineBox`. Leaderboard is a podium plus ranks 4–`RANKS_SHOWN` (7), the rest behind "Vis alle", with your own row pinned when the cut falls above you. It is also the player list: everyone is in it, players without a fine last, and what each still owes is shown to the whole squad (decided 25 Dec 2026) |

**Give a fine** (`GiveFineScreen`, page sheet) is two sliding pages. Tapping a fine card
goes straight to the players — there is no "next" button and no selected state, and every
card is filled with its fine's `quiet` colour (`matteAccent().quiet`, half way back to a
plain card; tune with `QUIET_MIX`). Players are listed by squad number. The write is
`give_fine(rule, players[], note)`, which checks on the server that the caller is the fine
manager.

Everyone who is not the botsjef gets a **Fine list** button there instead (`FineListScreen`): the same
fines and prices, read only.

**A player's fines** (`PlayerFinesScreen`, page sheet) opens from the leaderboard, for anyone.
The botsjef also gives a fine and registers a payment there. **Tapping a fine** anywhere opens
`FineDetailScreen`, where the botsjef removes it (`void_fine`); holding one in the feed reacts.
Removing a paid fine leaves the money as credit towards the next one. When a
removed fine leaves nothing to pay, a waiting "I've paid" goes with it.

**A fine can cost something other than kr** (`fines.unit` + `quantity`, and the same on
`fine_rules`; `20261225120000_fine_units.sql`): cakes, push-ups, whatever the botsjef types.
Such a fine has **`amount = 0`**, so every sum of `amount` stays money, also on phones with an
older version. Never add the two together. Draw a fine's cost with `priceText()`, never
`amount` + "kr". Each word gets its own leaderboard, and the botsjef settles it with "Mark as
done" (`set_fine_done`), not a payment. The ready-made choices are
kr, push-ups and shots. Shots is Magne's call, and a risk at App Store review (1.4.3, players can
be 13): keep it out of App Store pictures and text, and remove it if Apple objects.

**Pay** (`PayFineScreen`): Vipps is **not connected** yet, and the screen says so rather than
pretending. **Wheels** (`WheelsScreen`, `WheelEditorScreen`, `SpinWheelScreen`) are a
spin-the-wheel prototype: nothing is saved, and **"Give to players" is hidden**
(`CAN_GIVE_SPINS`) until a given spin reaches the player. Not built: managing rules, payments, goal and season reset.

**Home's Fines card reads the live box** and says `—` rather than `0` until the number is
real. It is never mocked.

**Home leads with whatever comes first**, match or event, and Today counts both. Most teams
only have matches, since events cannot be added from the phone. Under it, the rest of that day's
matches. A match gives up its place 10 minutes after kick-off (`STAYS_MS`), by itself. A match's
comment (`matches.notes`) shows here, on its Schedule card (one line) and in full on its sheet. There is no stand-in data any
more: it hid an empty Home from us in development. **Fonts in `utils/type.ts` must load in
`App.tsx` outside `__DEV__`** — a missing one is silently drawn in the system font.

**Tasks and feedback** (parked staff features, still rendered): no tab of their own. The
Home "To do" tile counts open tasks + unread feedback and opens `ToDoScreen`; Schedule shows
them on their day. `useToDo` owns the reads. `TasksSection`, `FeedbackSection` and
`ProgressSection` are deleted.

### Sheets

**Detail views are native iOS sheets, not components.** Tapping an event or the daily
briefing navigates to a route in `RootNavigator`'s athlete sheet group with
`presentation: 'formSheet'` — `UISheetPresentationController`. iOS owns the detents
(`sheetAllowedDetents: 'fitToContents'`), the grabber, interactive dismissal and the Liquid
Glass material. Sheet screens draw **content only** — never add a drag handle, backdrop or
close button. Detail data travels as navigation params; `CalEvent` is a flat object of
primitives so it is serialisable.

**A formSheet cannot hold a scrolling list.** It resizes any ScrollView inside it to the full
screen (asked for 786pt, laid out at 874pt). Scrolling screens — `GiveFineScreen`,
`ToDoScreen` — use `presentation: 'modal'`: a native page sheet, still swipe to dismiss. A
page sheet has **no grabber**, so it gets a close button (grey circle, ×, top right).

> **A `formSheet` has no height to inherit, and a ScrollView inside one draws nothing.**
> `react-native-screens` pins the content wrapper top/left/right with **no bottom**, so a
> `flex: 1` chain measures zero. `EventDetailScreen` states its own height in points and
> uses a plain `View`. Make the coloured ground the **full screen height**, not the
> detent's fraction: iOS rubber-bands a sheet past its detent.

How any of this behaves on Android is untested.

### Logged-out screen

`LandingScreen` is a **marketing page**: a claim set large, one line saying what the app
replaces, a feature row, two buttons. Its copy (`landing.*`) still describes Athlink and
will need rewriting for the Lounge.

- **The light is Home's** (`HomeBackdrop`), no club colour — there is no club yet.
- **Grain over the gradient**, or it bands on OLED. State the grain layer's `width`/`height`
  in points: `absoluteFill` alone covered only the top 59%.
- **Two Modals cannot swap in the same frame on iOS** — the second is dropped silently. The
  swap waits out the first sheet's close (`SHEET_CLOSE_MS`).
- The login/signup sheets are the hand-built `BottomSheet` on the app's tokens, with
  `GlassInput`. Both the wrapper *and* the TextInput carry the focused fill — the input
  keeps its own opaque background for the iOS autofill-yellow fix.
- **The logged-out screen is English for everyone**: before sign-in there is no
  `profiles.language`, and a squad is not all on the same device language.

### i18n

**Five languages: English, Norwegian, German, Spanish, French.** `i18n/languages.ts` is the
one list; **adding a language is its row there plus two lines in `i18n/index.ts`**.
`LanguagePicker` expands *in place* (never a second modal — iOS drops one opened over a
sheet). `npm run check:i18n` fails if a file drifts from `en.json` or loses a
`{{placeholder}}`.

- **fr / es / de have not been read by a native speaker.** The fine box is where that
  matters ("botsjef" → *responsable de la caisse* / *encargado del bote* / *Kassenwart*).
- **Dates stay English or Norwegian** whatever the UI language (`localeTag()`).
- **A language goes in the list only when it is fully translated** — i18next's fallback
  shows English in patches otherwise.
- No way to change language after signup on mobile yet. Still English: the staff mobile
  screens.

## Mobile design system

**Matte, greyscale, with colour reserved for meaning.** Decided 2026-09-12 after the
Schedule page drifted into "vibecoded slop" — an audit found **14 distinct surface greys**
and **12 distinct corner radii**. Every screen was locally plausible and the app was
globally incoherent, which is exactly what reads as machine-written.

**`utils/tokens.ts`** — `SURFACE`, `LINE`, `TEXT` (four levels, and four is the limit),
`RADIUS`, `SPACE`. **Never write a raw grey or radius in a component.**

**Never draw a card translucent.** `SURFACE` tokens are opaque hex; no alpha fills,
gradient "lighting", hairline highlights or coloured stripes down the left edge.

| Colour | Says | Drawn as |
|---|---|---|
| Event type | what kind of thing this is | a matte edge, icon and label — never a filled tinted card |
| Club | identity | **almost nothing.** Not on today, not on selection. The tab bar tint is the one place |
| Greyscale | everything else | `SURFACE` / `TEXT` |

The fine cards in Give a fine are the deliberate exception to "never a filled tinted card":
each fine's colour is its identity there, drawn with the toned-down `quiet` fill.

"Current" is drawn with **weight and brightness, not colour**: today's card is
`SURFACE.active`; the calendar's selected day is a near-white fill with a dark number.

**`eventAccent(type)` is what the UI draws — not `EVENT_META.color`.** `matteAccent()` in
`utils/theme.ts` keeps the hue and mixes it toward clay, so **the whole app's colour
temperature is a few constants in one place** (`EARTH_MIX`, `FILL_MIX`, `QUIET_MIX`). Its
weakness: one dial does not make ten *good* colours — match (rust) and training (slate)
work, the pinks and purples are flat. Hand-picking ten is probably the next move.

One deliberate exception is reserved: the match countdown on Home may be genuinely vibrant.

> Converted to tokens: ScheduleSection, the event sheet, HomeSection, FinesSection,
> ToDoScreen, GiveFineScreen. The parked staff screens still carry old ad-hoc greys.

**`react-native-svg`'s `FeGaussianBlur` works in Expo Go on iOS**, unlike RN's
`filter: blur` (see `Blob.tsx`).

## Mobile feel — the animation stack

Everything animated runs as a Reanimated worklet on the UI thread. `PanResponder` and the
legacy `Animated` API are gone from `app/` — **do not reintroduce either.** If a value
changes while a finger is down, it belongs in a worklet. Every state change gets a
transition.

- **`react-native-gesture-handler`** drives every gesture. `GestureHandlerRootView` wraps
  the tree in `App.tsx` and must stay outermost with `flex: 1`.
- **`utils/haptics.ts`** is the only entry point for haptics — six named intents, all
  fire-and-forget. Don't call `expo-haptics` directly.
- **`components/ui/PressableScale.tsx`** is the standard tap target — a gesture-handler Tap,
  so the press-down visual starts on the UI thread.

> **The worklets babel plugin is injected by `babel-preset-expo` automatically.** Don't add
> `react-native-reanimated/plugin` (or `react-native-worklets/plugin`) to
> `babel.config.js` — it was once applied twice.

> **`react-native-worklets` must be pinned to the exact version in
> `expo/bundledNativeModules.json`** — `0.13.0` on SDK 58. It arrives transitively via
> Reanimated's loose range, but Expo Go ships the native half at exactly the bundled
> version, and a mismatch throws at startup (`Mismatch between JavaScript part and native
> part of Worklets`). Any `npm install` can reintroduce the drift; **every SDK upgrade
> changes the required version.**

**Never layer anything on top of real Liquid Glass.** `expo-glass-effect`'s `GlassView` is
Apple's actual `UIGlassEffect`, with its own edge, highlight and shadow — the native path
must stay bare. Gate on **both** `isLiquidGlassAvailable()` *and*
`isGlassEffectAPIAvailable()` (some iOS 26 builds report one without the other, and that
crashes). Use `GlassContainer` when two glass elements should merge. The hand-layered
`BlurView` stack is the pre-iOS-26 / **Android** fallback, in the `else` branch — keep the
two paths separate. Skia is not the answer to glass; we have the real API.

**The athlete tab bar is Apple's, not ours.** `HomeScreen` uses `Tabs.Host` / `Tabs.Screen`
from `react-native-screens` — a real `UITabBarController`. `expo-glass-effect` gives you
the material, not the control; a hand-built pill will always read as a copy.

- `tabBarTintColor` drives the glow of the iOS 26 selection lens, so `club_color` flows into
  Apple's own effect.
- Icons are **SF Symbols** (`icon={{ sfSymbolName }}`). Android will need its own icons.
- `tabBarMinimizeBehavior: 'onScrollDown'`. **Platform props are nested** under `ios` /
  `android`.
- **Selection is native-owned and acknowledged**: request via
  `navStateRequest={{ selectedScreenKey, baseProvenance }}`, native confirms through
  `onTabSelected` with a new `provenance`. Store it — it lets native reject a stale request.
- Each tab draws its own background and header through `AthleteFrame`. Tabs are **tapped,
  not swiped**.

`LiquidGlassTabBar` is retained but unused (GlassLab renders it for comparison). Don't wire
it back into `HomeScreen`.

**Athlete sections mount lazily.** Page 0 renders at launch; the rest are mounted by
`requestIdleCallback` (1s `timeout`) after first paint. **A tab loads on mount, not on first
visit**, and reloads when `isActive` turns true.

**How a tab waits** — three layers, cheapest first:

1. **`utils/cache.ts`** — each tab's last result in AsyncStorage, read into memory at launch
   (AuthContext awaits `cacheReady`). Sections seed their initial state from it. Keyed per
   user, cleared on `SIGNED_OUT`. **A failed refresh must keep what is on screen.** Bump
   `VERSION` if a cached shape changes.
2. **`components/ui/Reveal.tsx`** — for the cold case: nothing below the title until the
   data is in, then one fade; a spinner only after 700ms. **Never draw a value you do not
   have yet.**
3. **First-frame layout must not depend on `onLayout`** — measured heights are 0 on frame one.

> **`adjustsFontSizeToFit` + a fixed `lineHeight` can draw text at 4pt** on Fabric. Give
> fitted text a natural line height.

**Not yet verified on a device.** Everything typechecks and produces a clean production
bundle (`npx expo export --platform ios`). Judge performance from a **release** build —
dev-mode Expo Go is not a fair test.

### SDK upgrade notes

**SDK 58** (from 57, Dec 2026):
- **`InteractionManager` was removed** in RN 0.88 — use `requestIdleCallback`.
- **`app.json` lost three keys**: `newArchEnabled`, `android.edgeToEdgeEnabled`, and the
  top-level `splash` (now in the `expo-splash-screen` plugin's options).
- **`app/.npmrc` sets `legacy-peer-deps=true`** — `@react-native-community/datetimepicker`'s
  optional peer on `react-native-windows` otherwise fails every strict `npm install`.

**SDK 57** (from 54, Sept 2026):
- **`StyleSheet.absoluteFillObject` was removed** — `absoluteFill` is a direct replacement.
- **`BottomTabs` became `Tabs.Host` / `Tabs.Screen`** in react-native-screens 4.26.
- **Expo packages are renumbered to match the SDK** (`expo-blur` 57.x) — not major jumps.

## Test accounts

Demo data, but in the **same database the real app uses**. Passwords are in `app/.env`
(`DEMO_PASSWORD`, `REVIEW_PASSWORD`), never here: the repo has been public. Same for team codes.

| Email | Password | Role |
|---|---|---|
| `coach@test.no` | `DEMO_PASSWORD` | Staff, club "FC United" |

### Cup team — Samurai

A **real team** since 2026-12-15 (it was the test team Testlaget IL). Magne
(`magne@pl.demo`, own password) is team admin and fine manager. Test Kaptein was removed;
don't sign in with it. Never seed or test here.

### Review team — Fjordvik FK

Invented players, for Apple's reviewer and for testing. Built by
`supabase/seed/review_team.mjs`; sign in as `alex.reviewer@review.lounge.test` with
`REVIEW_PASSWORD` from `app/.env`. **This repo is public: never commit a password.**

The Bodø/Glimt demo team was deleted on 2026-12-22 (real names, public codes). A new full demo
should use invented people.

## Known gaps

- **Push has never worked** — no dev build, no tap handler, raw tokens from the client.
  First thing to fix; chat depends on it.
- **Android has never been run.**
- **No team creation or invite-code display on the phone** — both lived on the parked web.
- **No way for an admin to add or edit events on the phone** — the web Calendar did this.
- **Login is email + password**, not passwordless codes / passkeys.
- **Vipps is not connected**, and Vipps offers no prefilled link to a private person (see
  Launch timing and scope).
- **No Settings screen** — language can't be changed after signup.
- **GDPR / minors** — no retention policy and no processor agreement. Deleting an account
  works (below).
- **No forgot-password** — needs a domain and an email provider first.
- **Nothing stores a match's competition** — `football` receives `league`, `matches` has no
  column for it.
