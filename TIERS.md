# Unitos tiers

Two tiers: **Unitos Premium** and **Unitos Ultra**. There is no free tier: a
new account gets Unitos Ultra free for two months (the trial), then chooses a
tier; the operator can grant a tier for good.

This file is the record of every tier decision, kept as it is made, so the
payment structure can be lifted from it whole when billing is built. Nothing
here is a plan or a proposal: each line is either a decision the owner stated
(dated, in their words' meaning) or the behavior the code has today. A feature
nobody has assigned to a tier is listed under **Unassigned** rather than
guessed at.

Billing is built and off (SPEC.md §24, below). The columns are `User.tier`
(`PREMIUM` | `ULTRA`, default `PREMIUM`) and `User.trialEndsAt`
(`lib/tiers.ts`): a new account gets `trialEndsAt` two months out, on
`PREMIUM`: that is the trial, and it holds Unitos Ultra (`holdsUltra`,
`ultraActive`). The operator grants Premium for good by clearing the date, or
Ultra by setting the tier. Past `trialEndsAt` on `PREMIUM` the account is
**expired**: Ultra and Premium features gate until the account chooses a
tier, or the operator extends or grants (`premiumActive`). A granted or
bought Ultra never expires. The single local reader (sign-in off) is
Ultra: there is no account to gate.

A virtual account (SPEC.md §2, `lib/virtual.ts`: made by Start, with no
email) is on the trial from Start, and sign-up keeps that date. Until
sign-up its AI spend and its adds are limited, during the beta too.

## Where the tier is set

The admin accounts page (`/admin/accounts`, `ADMIN_PASSWORD`) has a Tier
control on every account (`components/admin/tier-control.tsx`, `POST
/api/admin/accounts/tier`): Unitos Ultra, Unitos Premium for good, or the
trial (Unitos Ultra, free) until a date. A past date ends the trial now. Nothing else
writes the tier: sign-in never changes it, and Reset account puts the account
back on a new trial like a new account.

## Billing

The payment pipeline (SPEC.md §24) sells both tiers through Stripe as
subscriptions, monthly or yearly, on its own pages under `/billing`: the
plan page, the order page, Stripe Checkout, the confirmation page, and the
receipts. It is **off**: the admin billing page (`/admin/billing`) has the
switch, and until it is on the pages answer 404 and the app shows no link to
them (the admin sees them as a preview). On needs sign-in on,
`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and the four
`STRIPE_PRICE_<TIER>_MONTHLY` / `STRIPE_PRICE_<TIER>_YEARLY` variables set,
and all four prices readable from Stripe. `STRIPE_TAX` on adds Stripe Tax
at checkout and on every renewal invoice; it is separate from the switch.
Prices live in Stripe, not here:
the pages show whatever the four prices say, and the yearly toggle's saving
badge is computed from them, not stated as a number anywhere in code or here.

A payment writes the same two columns the gates read. A paid subscription
sets `tier` to the tier bought and clears `trialEndsAt`; the subscription's
id, tier, and paid period's end sit beside them for the billing pages. A
subscription that starts free on the trial leaves both columns alone while
the trial runs: the trial keeps Unitos Ultra to its end, and the tier bought
lands with the first payment. An ended subscription sets `tier` to PREMIUM
and `trialEndsAt` to when it ended (never a date ahead: that is the trial):
expired, whatever the operator had granted before. One that ends while the
trial runs leaves the trial alone. The admin's Tier control still works on every account and
still wins until the next Stripe event. Every paid invoice is one receipt
(`Purchase`).

## Where the tier is read

One path. Every server gate reads `User.tier` and `User.trialEndsAt` off the
session's user row on each request (`ultraActive`, `premiumActive`), so a
tier the admin sets holds on the very next request. Every page reads the same
row once through `accountTier` (`lib/tiers.ts`): the reader and the notes page
put it in `CollabState` (`tier`, `trialEndsAt`, `premium`, `ultra`), the
dashboard and Settings read it directly. A page loaded before the change
still carries the old tier until it reloads: the client's gate (the toast on
Visualize or Continue) is a courtesy, the route is the gate. During the beta
(below) the same path answers Ultra for every account.

## Beta

`BETA=on` (the environment; the admin billing page shows whether it is set)
gives every account Unitos Ultra in the app for as long as it is set: every
gate opens and every tier mark is the black diamond, whatever the account's
record says. `accountTier`, `ultraActive`, and `premiumActive` read it; the
record (`User.tier`, `User.trialEndsAt`) does not change. Billing (SPEC.md
§24) keeps reading the record through `tierState`: the plan page and the
plans page show the account's trial or subscription and sell the tiers, a
purchase writes the record as always, and the state line on both pages says
first that the tier chosen takes effect when the beta ends. The admin's Tier
control reads the record too. Unset `BETA` and redeploy to end the beta:
from then on every account reads as its record says, so an account whose
trial ended during the beta is expired until it buys a tier or the operator
grants one.

## How the tier shows

The tier mark is one symbol per tier, drawn once (`components/tier-mark.tsx`)
and shown at every size: **the white crystal is Unitos Premium** (a quartz
point in white and pale sand; hollow when the trial ended and no tier was
chosen or granted) and **the black diamond is Unitos Ultra** (a brilliant cut in
obsidian with a gold hairline). It sits at the corner of the person's badge
(`PersonBadge`, on a badge 24 px or larger: the dashboard header, Settings,
presence, the share dialog, the admin accounts page), so the tier reads
beside the profile the way a verified badge does on X or a star does on
Telegram Premium. `Person.tier` carries it; `personOf` fills it from the
user row.

Around the mark, each tier has one material, used the same way everywhere:
Ultra is obsidian and gold, Premium is pearl, expired is plain sand. The tier
chip (mark and name, one pill) sits beside the badge in the dashboard header
and on the admin accounts page; in the header it is the tier button while
billing is on (SPEC.md §24): a Unitos Premium account presses it for the
upgrade panel, a Unitos Ultra account for the plans page. The subscription
panel under Subscription in Settings shows the chip with the plan's status,
the card, and the actions on the subscription, and what the tier holds
under them; a hairline band in the material runs along the top of the
dashboard. The reader shows no tier: the chip and the band are the
dashboard's and Settings' (2026-09-08). Ultra is the richer of the two on
purpose; Premium is the same idea, toned down. Inside the reader, Visualize's
toolbar row and the Continue button carry the black diamond beside the word
Ultra when the account is not Ultra.

## The trial

| | |
|---|---|
| Who | Every new account (`lib/auth.ts` sets `trialEndsAt` on create; a reset account starts a new trial) |
| What | Unitos Ultra, whole |
| How long | Two months (`TRIAL_MONTHS`, `lib/tiers.ts`) |
| After | The account chooses a tier: the dashboard opens Your trial ended once per tab, with Choose a tier (the plans page), while billing is on. Until it does it is expired: Ultra features close, offline changes do not save, images over 5 MB do not drop. A saved project's copy stays until sign out; new copies need Ultra |
| At checkout | A subscription to either tier bought while the trial runs starts free and charges when the trial ends (SPEC.md §24, `lib/billing/trial.ts`): the order page says so, Stripe takes the card now. The account keeps Unitos Ultra until the trial ends. A trial that ends within two days charges at once (Stripe's floor) |
| The ask | Sign-up takes no card. After 30 minutes of active time (`User.activeSeconds`, `lib/active-time.ts`) the billing ask (SPEC.md §24) asks the account to choose a tier for after the trial: nothing charged until the trial ends, cancel any time before then. Not now closes it for a day. Only while billing is on and outside the beta |

## Unitos Premium

| Feature | Limit |
|---|---|
| Reading, notes, anchoring, export | Whole |
| Documents: PDF, web page, image, video, audio | Whole |
| AI: derivations, assistant, extract, glossary, conversion | Whole |
| Sharing and collaboration | Whole |
| Offline work (SPEC.md §17) | Note edits, note create and delete, section renames and reorders, replies, block text edits and deletes, highlights and comments, and content uploads queue in IndexedDB and sync when the browser is back online. AI is off offline for every tier, and says so |
| Images dropped into a note or into the reader's edit mode | Up to 25 MB per image (`MAX_IMAGE_BYTES`, `lib/images.ts`) |
| Video dropped into a note or into the reader's edit mode | Not built yet: a video dropped anywhere is still added as a video document |

## Unitos Ultra

| Feature | Limit |
|---|---|
| Everything in Premium | Whole |
| Visualize (SPEC.md §20) | The selection as a picture — a directed diagram, a drawing, or a short animation — on Claude Fable 5.2 at its highest effort; declined with the reason when the model is not certain the picture carries the passage's core idea |
| Tool conversations (SPEC.md §21) | Continuing a Simplify, Analyze, or Visualize card's output into a conversation (Simplify+, Analyze+, …). Offered to every account at the end of the tool's output; a non-Ultra press answers with the plain Ultra message, like Visualize, and the route answers 403 |
| Offline copies (SPEC.md §17) | Save for offline, the pill in the reader's header and an item in a project's ⋯ menu on the dashboard: the project's pages and images kept in the browser, so the project opens without a network; offline, the dashboard shows only the saved projects. Offered to every account; a non-Ultra press answers with the plain Ultra message, and `GET /api/notebooks/<id>/offline` answers 403. Videos and the assistant stay online-only Since 2026-12-29 Unitos Premium saves for offline too; the tiers differ in offline audio: the audio of 2 documents a month on Unitos Premium, 7 on Unitos Ultra (`lib/offline/audio-limit.ts`). |

## Expired (trial ended, nothing granted)

| Feature | Limit |
|---|---|
| Reading, notes, anchoring, export, documents, AI, sharing | Whole — the code gates none of these today |
| Offline work | Not available: an offline write fails with the plain offline message |
| Images dropped into a note or into the reader's edit mode | Up to 5 MB per image (`FREE_IMAGE_BYTES`, `lib/images.ts`) |

## Storage

Each tier will have a storage limit per account: the bytes the account's
files take — the documents attached to its projects (their stored bytes),
the images it dropped or its parses captured, and the videos of its
documents (`lib/storage.ts`). Settings shows the used amount as a bar against
the limit (`components/storage-bar.tsx`). The limits are **not set**: both
are `null` in `STORAGE_LIMIT_BYTES` (`lib/tiers.ts`), the one place to set
them, and nothing gates on them until they are.

| Tier | Storage limit |
|---|---|
| Unitos Premium | not set |
| Unitos Ultra | not set |

## Unassigned

Everything not named above is ungated today because that is what the code
does. Naming a tier for any of it is a decision, not a cleanup: leave it here
until the owner makes one.

- Document count per project, project count per account
- AI usage: calls per day, which model answers, the digest's size budget
- Video length and transcription minutes
- Google Drive import
- Admin surfaces (already gated by `ADMIN_PASSWORD`, not by tier)
- Translation (SPEC.md §19): DeepL bills per character — $25 per million on the Pro API, 500k a month free on the Free API — and a document translates once per language. A characters-per-month cap, or the feature itself, is a natural Premium line; nobody has drawn it
- The assistant's web access (SPEC.md §7): each answer with Web on can run up to five searches at $0.005 each on top of the tokens
- Figure and table analysis (SPEC.md §4): runs at the model's highest reasoning effort, the most expensive call per use in the app
- Voice command (SPEC.md §6): transcription minutes, like video, plus one Claude Sonnet 5.6 call per command over the open document
- Compare two documents and Ask about a range: tokens like every derivation
- The assistant's suggestions (SPEC.md §29): one Claude Sonnet 5.6 call per command on selected words; up to twelve, one per window, for a whole document
- What an expired account keeps: today only offline work and large images close. Whether AI, documents, or sharing close too when the trial ends is undecided

## Open questions

- **The expired account.** The trial ends and nothing is granted: today the account keeps everything but offline work and large images. Say what else closes, if anything.
- **The image cap after the trial.** 5 MB per image, 25 MB the ceiling for every tier. Confirm or move either.
- **Video inside a note or a paragraph.** Nothing plays inside a note today, so there is nothing to gate: a dropped video is added as a video document. Say whether video documents themselves should become Premium, or whether this was only about video inside a note.

## Decisions, as they were made

- **2026-12-18** — The trial is Unitos Ultra: every new account gets Unitos
  Ultra free for two months, then chooses a tier. Superseded: the Premium
  trial of 2026-09-07. No column changed: the trial is still `PREMIUM` with
  `trialEndsAt` ahead, and it now reads as Ultra, so an account already on
  its trial has Ultra to the trial's end too. The sign-in page, the plan
  cards, the tier chip, the billing ask, and Settings say so.

- **2026-09-19** — The beta: while `BETA` is on, every account has Unitos
  Ultra in the app, and billing runs beside it, disconnected. The plan pages
  are up so ads can point at a purchase; a purchase is recorded and takes
  effect when the beta ends. Set at the environment; the admin billing page
  shows it.
- **2026-09-18** — Offline copies are Unitos Ultra (SPEC.md §17): Save for
  offline keeps a project's pages and images in the browser, and offline
  Unitos opens with only the saved projects, like Google Drive offline in
  Chrome. Offline work itself (the queued writes) stays Premium; AI stays
  online-only for everyone.
- **2026-09-16** — Both tiers sell monthly and yearly, not one price each:
  `STRIPE_PRICE_PREMIUM_MONTHLY`, `STRIPE_PRICE_PREMIUM_YEARLY`,
  `STRIPE_PRICE_ULTRA_MONTHLY`, `STRIPE_PRICE_ULTRA_YEARLY`. The plan page
  toggles between them and shows each tier's own yearly saving against its
  monthly price; the order page carries the choice through to Stripe
  Checkout. Prices still live in Stripe, not here.
- **2026-09-12** — Billing is built and off. Both tiers sell through Stripe
  as subscriptions on their own pages under `/billing` (plan page, order
  page, Stripe Checkout, confirmation, receipts), with the switch on the
  admin billing page. Off, the pages 404 and the app shows no link; the
  admin previews them. A paid subscription sets the tier bought; an ended
  one sets Premium until the paid period's end, expired after.
- **2026-09-08** — Every current account is Unitos Ultra: they have access to
  everything. One migration sets `tier = ULTRA` and clears `trialEndsAt` on
  every account row (`prisma/migrations/20260908160000_all_accounts_ultra`).
  A new account still starts on the Premium trial.
- **2026-09-08** — The tier does not show in the reader. The tier chip and
  the band stay on the dashboard and in Settings (the profile).
- **2026-09-08** — The tier shows everywhere the account shows. Unitos
  Premium is the white crystal, Unitos Ultra is the black diamond, beside the
  person's badge; Ultra's surfaces feel premium (obsidian and gold), Premium's
  the same but toned down. The admin sets any account's tier from the
  accounts page. The tier is read through one path on every surface.

- **2026-09-07** — Two tiers: Unitos Premium and Unitos Ultra. The free tier
  is gone. A new account gets Unitos Premium free for two months.
- **2026-09-07** — Visualize is Unitos Ultra (SPEC.md §20).
- **2026-09-08** — Tool conversations are Unitos Ultra (SPEC.md §21):
  continuing an Explain, Simplify, Analyze, or Visualize card into a
  conversation. Gated like Visualize — offered to every account, a non-Ultra
  account sees the mention at the end of every tool's output and gets the
  plain Ultra message on a press, the route answers 403.
- **2026-09-04** — Three tiers: Unitos Free, Unitos Premium, Unitos Ultra.
  Differences to be decided over time; each one lands here when it is stated.
  (Superseded on 2026-09-07: Free is gone.)
- **2026-09-04** — Images drop into a note and into the reader's edit mode.
  Small images are Free; larger images and video of any kind are Premium.
  (Free is now the expired state: the trial and Premium drop up to 25 MB.)
- **before this file** — Offline work is Premium (SPEC.md §17).
