# Players Lounge – product brief for Claude Code

Dec 11, 2026 · Magne. A text copy of `players-lounge-brief.pdf`, kept so it can be
searched and diffed. If the two disagree, the PDF is the original. Decisions made
after 11 Dec go in CLAUDE.md, not here.

## The pivot

Athlink is pivoting from a staff-to-athlete club platform to a player-facing app, working
name **Players Lounge**. The first product is a finebox plus team chat, sold cheaply per team
to any team: pro, semi-pro or amateur. The staff platform is shelved, not deleted. It returns
later as "the big one", sold to clubs whose squads already use the Lounge.

Why the change:

- **Club needs vary too much** for one staff platform to fit everyone. The one thing nearly
  every team wants is a finebox.
- **Top clubs are already served on the staff side.** Bodø/Glimt uses XPS Network
  (Sideline Sports) and is migrating to something new, possibly built in-house.
- **Players not opening the club platform** is the likely reason Glimt is leaving XPS. A staff
  product's hardest problem is reach.
- **The Lounge solves reach first.** If a squad opens the app every week for fines, chat
  and votes, a staff layer sold later is seen on day one. That is the pitch to a sporting
  director.

The strategy: get into dressing rooms through the finebox and chat, learn from real usage,
then build the staff platform on top of an installed base.

## What the Lounge is, and the principles it follows

The Lounge is the players' own space: every tool for communication and connection
between teammates in one app. The finebox is already staff-free; whether staff can see
the chat is still open (see Open decisions).

**It wins on what only a team needs, not on general chat.** WhatsApp will always be a better
general chat. The Lounge has to do team things WhatsApp cannot: fine someone from a
message, vote on Man of the Match, run the cake list.

Principles carried over from Athlink:

- **Polish over breadth.** Launch with a few rituals that feel finished. A squad that finds
  twenty half-built features goes back to WhatsApp.
- **Feel is the differentiator.** All animation on the UI thread (Reanimated worklets,
  gesture-handler). Judge performance from release builds, never Expo Go dev mode.
- **Plain language.** Name things after the real-world event, no security or admin
  vocabulary, explain destructive actions in plain words.
- **Club theming** stays: each team picks a colour that flows through the app.

New principles for the Lounge:

- **Self-serve.** A captain sets up a team in about two minutes with no sales call.
  Onboarding, invites and billing must work without us.
- **Android is required at launch**, not later. Squads are mixed; an iPhone-only lounge
  excludes part of every team.
- **Norwegian first.** Proposed, not yet decided: dressing rooms speak Norwegian, so
  ship NO and EN from the start.
- **No real money on chance.** Games, wheels and raffles use points, cake or duties as
  stakes, never money (see Constraints).

## Feature scope

Five areas are decided; the exact launch set inside them is not. The table separates what
Magne has decided from what has been proposed.

| Area | Decided | Proposed for launch | Later menu |
|---|---|---|---|
| Team chat | One chat per team. No direct messages, no group creation. | Fine, poll and event cards in the chat; hall of fame (pin legendary messages) | "Who said it?" quiz built from chat history |
| Finebox | Improved PayTheHippo with Vipps links; fines paid to the fine manager's personal account; no take rate; staff have no access | Fine catalogue (team's own rules and amounts); fine from a message (long-press); fine court (appeal, squad vote, verdict posted to chat); paid status on the card; pot goal | Pot spending log with receipts; expense splitting for trips and parties |
| Voting | End-of-season awards; who has to do something | Players as options; secret ballot with a dramatic reveal; anonymous by default; deadline and reminders; tiebreak by wheel spin; Man of the Match after every game | Superlatives; player card stats voted by teammates |
| Events | Birthdays, parties and other social events | RSVP; matchday thread (auto from fixtures where covered, manual otherwise); cake list triggered by first goal, birthday, new car and so on | "Who's bringing what" lists; shared photo albums; watch parties; carpooling |
| Activities | Games, raffles, spin the wheel | — | Score predictions; points tipping; bingo cards; skill challenges with video; player cards; rookie season; alumni mode; off-season team challenges; shareable Season Wrapped |

Voting is a shared engine, not a separate feature. Man of the Match, awards, duty votes
and fine court verdicts all run through it, and results feed fines, duty rotations and Season
Wrapped.

Timing matters more than any single feature: launch before preseason, when squads form
and the year's routines are set. Season Wrapped must be ready before the season ends.

## Technical guidance

The Lounge reuses the existing Expo app and Supabase project; the staff web app
(`web/`) is parked. CLAUDE.md stays the working reference, and every domain rule in it
still applies.

### What carries over

- Supabase project `wdkmlfveunzjhsbentcl` (eu-north-1), RLS on every table, the
  helper-function chokepoint for access.
- Auth: passwordless email code plus passkeys, long-lived sessions. Role is server-derived
  from the invite code, never from client metadata.
- Soft removal via `profiles.removed_at`: a player who leaves loses access everywhere
  at once.
- Column-level grants on `profiles`: new privileged columns are protected by default.
- Events, `event_assignments`, multi-day events, club theming (three colour tokens),
  the Sportmonks Edge Function and sync rules.

### Data model changes

- **Team vs club.** The Lounge sells per team, but the schema is built around `clubs`.
  Decide before building whether one Lounge team maps to one `clubs` row or a new
  `teams` table sits under clubs. Raise this with Magne; do not decide silently.
- **New responsibilities are boolean flags, not roles.** Fine manager and team admin
  (captain) follow the `is_club_manager` precedent. Adding role values would mean
  editing every RLS policy.
- **Message types.** `messages` needs a type: text, image, fine card, poll card, event card,
  system. Cards reference their row by id rather than copying data.

### Chat

- `messages` in Postgres is the source of truth, protected by RLS.
- Deliver live with Supabase Realtime. Prefer Broadcast (from the database) over
  Postgres Changes: Postgres Changes checks RLS per subscriber per change and
  becomes a bottleneck at scale.
- Must-haves: optimistic send, offline queue, pagination of older messages, unread
  counts and app badge, mute.
- Compress images on the phone before upload. Never use Supabase's server-side
  image transformation for chat images.
- The chat screen is the hardest UI in the app: inverted list, keyboard handling, smooth
  scroll with images. It is compared directly to WhatsApp, so verify on a device with
  screen recordings.

### Voting

- Tables `polls`, `poll_options`, `votes` with a unique constraint on (poll, voter).
- Anonymity is enforced by the database: RLS lets a player read only their own vote rows.
- Results come from a SECURITY DEFINER function that returns totals only after the
  poll closes (the same pattern as athlete-visible event resolution).
- Options can reference players directly so "pick a teammate" is one tap.

### Finebox

- `fine_rules` (the team's catalogue) and `fines`; a fine can reference the message it
  came from.
- Fine court = an appeal that opens a poll; the verdict creates or cancels the fine.
- Vipps: the app generates a payment link to the fine manager's personal account. No
  merchant account, no take rate.

### Push notifications

Chat without push is dead, and push does not work in Expo Go. Make an EAS
development build early; push has never been tested.

### Email

Supabase's built-in email is not for production. Use a transactional provider (Resend) for
login codes. Its free tier caps at 100 emails a day, which a launch-day signup wave can hit.

## Constraints and risks

- **Money on chance.** Raffles and wheels with money stakes can count as lotteries or
  gambling under Norwegian law, which generally needs a licence, and Apple restricts
  real-money gaming in apps. Use points, cake or duties as stakes. "Double or nothing"
  on a real fine must be checked with Lotteritilsynet or a lawyer before it ships.
- **Minors and moderation.** Many teams have players under 18. Launch needs at least:
  report and delete a message, a designated person who can remove polls, and limits on
  negative votes (no votes about appearance). A message retention policy and a GDPR
  deletion path are still missing; Magne will handle these later, but they must exist
  before selling to clubs with youth players.
- **Supabase free tier pauses** after a week idle, which looks like "Network request failed"
  in the app. Upgrade to Pro before any real user or demo.
- **Realtime connection cap.** Pro with the spend cap on allows 500 concurrent Realtime
  connections; turn the cap off once there is real traffic or connections are refused at
  peak (matchday).
- **Android has never been run.** It is now a launch requirement; test it early, especially
  chat and push.
- **The mobile UI is built blind** from Windows via Expo Go. Screenshots and screen
  recordings from the phone remain the feedback loop; budget for it on the chat screen.
- **Fixture coverage.** Sportmonks covers top leagues; lower Norwegian amateur
  divisions are likely not covered. Manual entry stays first-class.

## Running costs

Running the Lounge costs about 400–600 kr a month at launch and roughly 5 kr per team
per month at 1,000 teams. Estimates assume about 25 players per team and prices
checked 11 December 2026.

| Service | What it covers | Price |
|---|---|---|
| Supabase Pro | Database, auth, storage, Realtime chat | $25/mo; includes 100,000 MAU, 250 GB egress, 100 GB storage, 5M Realtime messages, 500 peak connections |
| Expo EAS | Builds and over-the-air updates | Free up to 1,000 update users; Starter $19/mo; Production $199/mo |
| Apple Developer / Google Play | Store accounts | $99/year / $25 once |
| Resend | Login code emails | Free 3,000/mo (100/day); Pro $20/mo |
| Expo push, Vipps links | Notifications, fine payments | Free to us |
| Sportmonks (optional) | Automatic matchday threads | Growth €99/mo for 30 leagues |

| Stage | Without fixtures | With Sportmonks |
|---|---|---|
| Launch, up to ~40 teams | ~$35–55/mo | ~$150/mo |
| ~100 teams (~2,500 users) | ~$75/mo | ~$185/mo |
| ~1,000 teams (~25,000 users) | ~$400–500/mo | ~$500–600/mo |

The main variable cost is chat images: compress on the phone and skip server-side
transformations, which cost $5 per 1,000 after the first 100.

## Open decisions

These are not settled. Claude Code should ask rather than assume.

- [ ] Name: Players Lounge or Athlink (or a rename).
- [ ] Can staff read or post in the team chat, or is it players only like the finebox?
- [ ] Team model: one Lounge team = one `clubs` row, or a new `teams` table?
- [ ] Exact launch feature set within the five areas.
- [ ] Price per team per season, and whether it can be paid from the fine pot.
- [ ] Norwegian and English at launch, or Norwegian only?
- [ ] Whether to pay for Sportmonks at launch or start with manual matchday threads.
- [ ] The signal that starts "the big one": for example, a number of weekly active teams plus
  staff at a number of clubs asking for staff features.
- [ ] Message retention, moderation and GDPR deletion policy, especially for minors.
