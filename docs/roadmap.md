# Roadmap

This turns the full product spec into something sequenced and honest: what
exists, what's blocked by things outside our control, and what order the rest
should happen in.

The spec describes a product in the shape of Later / Hootsuite / Planoly.
Those are companies with engineering teams and years of work behind them.
Nothing here says it can't be built — but the sequencing matters enormously,
and the hard part is not the code.

---

## The binding constraint: platform access, not engineering

Every destination platform in the spec requires an approved developer app
before it will accept a post over its API. That approval — not the adapter
code — is what determines whether a platform is reachable. Each adapter is
roughly a few hundred lines; getting permission to use it can take weeks and
sometimes isn't available at all.

There are two very different paths through this, and which one applies changes
everything:

**Path A — posting only to accounts you own.** Most platforms let an app in
development/sandbox mode act on accounts that hold a role on that app
(admin, developer, tester). Since you own the accounts, you can grant
yourself those roles. This skips full App Review entirely for several
platforms.

**Path B — other people's accounts.** This requires full App Review: a
privacy policy, terms of service, a verified business entity, a demo video,
and a review cycle that can be rejected. This is a company-shaped
undertaking, not a weekend one.

### Per-platform read

Verify each of these before committing time — platform policies change often,
and this table is a snapshot, not a guarantee.

| Platform | Path A (own accounts) | Notes |
| --- | --- | --- |
| **Bluesky** | ✅ Shipped | No approval of any kind. App passwords only. |
| **Mastodon** | ✅ Shipped | Self-issued token on your own instance. |
| **Instagram** | 🟡 Likely workable | Needs a Meta app + an IG Business/Creator account linked to a Facebook Page. Dev mode covers accounts you administer. Publishing permission is the gate. |
| **Facebook Pages** | 🟡 Likely workable | Same Meta app. Pages only — personal profiles are not publishable by API. |
| **Threads** | 🟡 Likely workable | Threads API, authenticated through Instagram identity. Newest of the Meta set; expect rough edges. |
| **Pinterest** | 🟡 Likely workable | Has a trial-access tier that covers your own boards. |
| **YouTube Shorts** | 🟡 Workable but quota-bound | A video upload costs ~1600 quota units against a default daily allowance of 10,000 — roughly six uploads a day before an audit is needed. Fine for personal use. |
| **TikTok** | 🔴 Partly blocked | The Content Posting API works unaudited, but unaudited apps can only post content restricted to private/self-view. Public posting needs an audit. This is why mature products fall back to notification publishing. |
| **Snapchat** | 🔴 Effectively closed | Publishing access is partner-gated. Not realistically obtainable for an individual. |

**What this means in practice:** the spec's notification-publishing path
(§24) is not a nice-to-have fallback. For TikTok and for most native
Instagram features — music, stickers, polls, effects — it is the *only*
route. The spec is right to treat that as a first-class product concept
rather than an error state.

---

## What already exists

More of the spec's foundation is in place than it looks, because the central
abstraction was built in from the start.

| Spec section | Status |
| --- | --- |
| §7 Canonical post model | ✅ `posts` (the content) → `deliveries` (one row per destination) |
| §67 Platform adapter contract | ✅ `supabase/functions/_shared/{bluesky,mastodon}.ts` |
| §33 Scheduling engine | ✅ `pg_cron` → `run-scheduler`, durable, survives restarts |
| §34 Idempotency | ✅ Status-claim on the post row; idempotency key on Mastodon sends |
| §35 Retry strategy | ✅ 3 attempts, then a terminal failure with the real error |
| §36 Failed posts | ✅ Per-delivery error surfaced in the UI, not a raw dump |
| §37 Post statuses | 🟡 6 of 10 states; missing approval and notification states |
| §64 Security | ✅ OAuth-style scoped credentials, secrets isolated from the browser, RLS, no passwords stored |
| §85 No browser automation | ✅ Official APIs only |
| §19 AI caption writer | ✅ Plus the voice-profile system, which the spec doesn't have |

The gap between what's here and §87's diagram is real but structural rather
than architectural — the shape is already right.

---

## The first schema change the spec forces

Right now a `delivery` is a pointer: which post, which account. The spec's
core requirement — a different caption, different media, and a different post
type per destination — means deliveries need to carry their own content:

```
deliveries
  + caption_override    text        -- null = inherit from the post
  + media_ids           uuid[]
  + post_type           text        -- image | video | reel | story | carousel
  + first_comment       text
  + alt_text            text
```

That single change is what turns the current one-body-many-targets model into
the spec's ContentItem → per-platform Post model. Everything downstream —
per-platform composer, capability-driven UI, validation — depends on it.

---

## The capability matrix (§6) should land early

Cheap to build, and it stops platform rules from being scattered through the
code. A `platform_capabilities` table keyed by platform + account type +
post type, holding limits and supported features, means adding a platform
becomes configuration plus one adapter file — not edits across the UI.

Adopt this before the third platform, not after the fifth.

---

## Suggested order

Deliberately different from the spec's §83, because it front-loads the things
that are cheap and unblock everything else, and defers the things that need
outside approval.

**Now — finish what's running**
End-to-end proof on Bluesky: schedule, publish, verify, collect voice samples.
A pipeline proven on one platform is proven for all of them.

**Next — deepen before widening**
Per-destination customization (the schema change above), the capability
matrix, drafts and editing, a calendar view, media library with upload to
Supabase Storage. All achievable, none gated by anyone else.

**Then — one hard platform**
Instagram, via a Meta developer app in development mode. This is the real
test of Path A. If it works, Facebook and Threads follow on the same app with
much less effort.

**After that — notification publishing**
Needed for TikTok and for native Instagram features. Requires a mobile
wrapper or at minimum a mobile web push flow. Substantial, and the point at
which "web app" stops being sufficient.

**Later — measurement**
Analytics ingestion, best-time-to-post, link-in-bio. All depend on having
published a meaningful volume first; recommendations built on ten posts are
noise.

**Only if this becomes a product for other people**
Workspaces, access groups, roles, approval workflows, audit log, social
inbox. These exist to solve coordination problems between people. For one
person they are pure overhead — and building them early would slow every
other feature down.

---

## Decisions taken

**This is a personal tool, for accounts we own.** Single user, no sign-ups.
That settles the approval question — Path A throughout — and removes a large
share of the spec outright.

**Instagram is the next platform**, after Bluesky is proven end to end.

### What the personal-tool decision removes

These exist to coordinate work between people. With one person they are pure
overhead, and building them would slow down everything that matters. Dropped
unless the decision changes:

| Spec section | Status |
| --- | --- |
| §3 Workspaces, Access Groups | ✂️ Dropped — RLS on one user already does this |
| §46 Roles and permissions | ✂️ Dropped — one user, all permissions |
| §47 Approval workflow | ✂️ Dropped — you approving your own post is just the approve button |
| §74 Audit log | ✂️ Dropped — the post history already is the log |
| §48 Social inbox | ✂️ Deferred — a separate product, and needs its own API permissions |
| §4 Social Sets | ↩️ Reinstated as **Profiles** — see below. Dropping this was a mistake: one person with two personas needs it as much as an agency does. |
| §18 Multi-step composer | 🔄 Simplified — per-destination tabs, not a wizard |

Roughly a third of the spec, gone. What's left gets built properly instead.

### Still open

1. **Native app, or web only?** Notification publishing needs push, which
   needs at minimum service-worker web push — and on iOS, realistically a
   real app. Decide when TikTok or Instagram Stories become the goal, not
   before.
2. **Storage budget.** A media library holding video is the one piece with
   real running cost. Worth setting a ceiling before designing around it.

### Instagram prerequisites

These are the long pole and can be sorted at any time, independently of the
code:

1. The Instagram account must be **Business** or **Creator**, not Personal.
2. It must be **linked to a Facebook Page** — a Page you own; it does not
   need to be used for anything.
3. A **Meta developer account** at developers.facebook.com.
4. An app, with yourself as admin, kept in **development mode** — which is
   exactly what lets it act on accounts you administer without App Review.

Steps 1 and 2 involve waiting on Instagram and Facebook rather than on us,
which is why they're worth starting early.

---

## Profiles (reinstates spec §4)

A **Profile** is a named group of social accounts you post to together — the
spec's Social Set, minus the multi-user machinery. One person running a
personal account and a business account needs this exactly as much as an
agency does; the earlier decision to drop it confused "multiple people" with
"multiple personas".

```
profiles
  id, user_id, name, emoji, sort_order, is_default, created_at

accounts      + profile_id      -- an account belongs to exactly one profile
posts         + profile_id      -- which persona this was written for
voice_samples + profile_id
voice_profile   keyed by profile_id, not user_id
```

The UI change is small: a profile switcher in the header, and Compose,
Queue, and Accounts all filter to the active one.

**Each profile gets its own voice.** This is the part that matters and the
reason the change is worth making now rather than later. A voice profile
built from both personas at once averages them into something that sounds
like neither. Splitting it later means re-sorting every sample by hand, so
the `profile_id` column should land before samples start accumulating.

Assumed unless corrected: separate voices per profile, no sharing between
them.

## Learning from performance

Currently the voice profile learns how you *write*. With post metrics it can
also learn what *works* — which openings, lengths, topics, and times actually
performed — and feed that into drafting.

```
post_metrics
  post_id, delivery_id, captured_at,
  likes, reposts, replies, views, follows_attributed
```

Bluesky exposes engagement counts on a post record, so this is reachable
today, without waiting on Instagram. Sequence: capture metrics on a schedule
→ let the voice refresh read them → drafts become "sounds like you, in the
shape that worked".

This is the genuinely valuable idea underneath Buzzfy's marketing, and it
costs a table and a cron job rather than a video pipeline.

## Variant testing

Generate several versions of one idea, publish them at different times, and
let the metrics say which shape wins. The text equivalent of Buzzfy's reel
variants, and buildable now: Claude already drafts three options per brief.

Needs: a `variant_group_id` on posts so results can be compared as a set.

## Content recycling

Mark a post as evergreen; the scheduler refills empty recurring slots from
the pool of evergreen posts, oldest-published first, never repeating within a
configurable window. Pairs with performance data — recycle what performed,
not merely what exists.

```
posts + is_evergreen, last_recycled_at, recycle_category
```

Probably the highest-value feature on this list for one person trying to post
consistently: it turns a good post into a recurring asset instead of a
one-off.

## Feed curation

Pull items from RSS feeds as drafting prompts, so "what do I post about"
starts from a list rather than a blank page. Low effort, but only worth it if
you share other people's material; skip it if you post original work only.

## Explicitly not building

- **Video variant generation** (re-pacing, re-subtitling, audio swaps) —
  needs a transcoding pipeline; months of work for a feature that only
  applies once Instagram is connected.
- **Trending audio** — licensed audio can only be attached inside
  Instagram's own app. No API path exists. Notification publishing territory.
- **Video variant generation is the blocker, not Trial Reels.** Corrected
  from an earlier note here: Trial Reels *are* publishable through the
  Content Publishing API. What stays out of reach is generating the
  variants to publish -- see the section below.
- **Follower-growth automation** — the "50K on autopilot" framing. Follower
  count is not an audience, and tools that chase it tend to drift into
  behaviour platforms ban.


---

## Trial Reels — what is actually reachable

Verified against Meta's Content Publishing documentation, replacing an
earlier "unknown" in this file.

**Publishing works.** A trial reel is an ordinary reel container carrying
`trial_params` with `graduation_strategy: SS_PERFORMANCE`, published through
the same two-step call as anything else: `POST /{ig-user-id}/media`, then
`POST /{ig-user-id}/media_publish`. Instagram shows it only to non-followers.

**Three gates worth knowing before planning around it:**

| Gate | Detail |
| --- | --- |
| Follower count | Requires a public account with **1,000+ followers**. Below that there is no feature to publish into. |
| Collaborators | Not supported on trial reels. |
| Rate limit | 100 API-published posts per rolling 24 hours across all content types. Daily variants sit far inside this. |

**Splitting the autopilot into its parts**, cheapest first:

1. **Republish a proven reel as a trial reel** — no video processing at all.
   Take something that performed, send it to a fresh non-follower audience.
   Needs only the Instagram adapter and the performance data.
2. **Vary the framing, not the footage** — same video, new caption, new
   cover frame, new hook text. Most of the testable surface of a reel is
   not the footage. Still no transcoding.
3. **Vary the footage** — re-pacing, burned-in subtitles, swapped audio.
   The expensive one: a transcoding pipeline, and trending audio remains
   unavailable through any API regardless.

Steps 1 and 2 deliver most of the idea for a fraction of the work. Step 3 is
where the real engineering sits, and it is not worth matching for a
single-person tool.

**Prerequisite chain, in order:** Instagram connected → posting works →
metrics captured → "which reel performed" answerable → recycling → trial
reels. None of it is reachable until the first link exists.

---

## Growth rules worth borrowing

Source: a public Instagram carousel by another creator (20 Dec 2026), read
via a relayed text summary rather than the slides. Her follower numbers are
self-reported and not consistent with each other (25K to 275K in a year in the
caption; about 50K in March in the summary), so nothing here depends on them.
What is useful is the list of seven habits and how each maps to this tool.

| Habit | Where it lands here | Status |
| --- | --- | --- |
| 1. Know who you are building for | Content pillars (Europe how-tos, comedy, life abroad) plus an audience-location check in Instagram and YouTube analytics | Pillars agreed; location check pending |
| 2. Plan the month | Batch-draft a month of ideas by pillar; month-calendar view in the app | Not built |
| 3. Test everything in trial reels | `instagram_trial` flag, publishes a single video as a Trial Reel | Built. Daily volume is limited by content supply, not the 100-posts/24h API cap |
| 4. Stop editing your own videos | Script -> ElevenLabs voice -> captioned video pipeline | Burned-in subtitle tool next |
| 5. Own your distribution | Beacons page with referral links; an email list later | Beacons copy pending |
| 6. Grade your work every Sunday | Weekly review report built on captured post metrics | Needs metrics capture first |
| 7. Take the risk even if you get hate | Not a feature | n/a |

Starting volume is a decision for the account owner: this tool can publish
three trial reels a day, but only if there are three distinct pieces of
content to test. Variants should change hook text, cover and caption, not
mirror or re-encode the footage.
