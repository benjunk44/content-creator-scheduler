# Content Creator & Scheduler

A private web app for drafting posts with Claude in your own voice, approving
them, and having them post themselves on a schedule. Built for one person —
you — with Bluesky and Mastodon as the first platforms.

Install it to your phone's home screen and it behaves like an app; it's a
website underneath, so there's no app store involved.

## The core idea

Two things stay separate on purpose:

- **Claude drafts.** It can write, and that's all it can do. The drafting code
  physically cannot publish anything.
- **You approve.** Only an explicit approval moves a post into the schedule.
  The publisher only ever touches posts you already approved.

The "it learns my voice" part is honest about what it is: nothing is trained
and no model changes. Posts you approve pile up as **samples**. When you
refresh the voice profile, Claude reads those samples and writes a description
of how you write, which is included with every future drafting request. You can
read that description, edit the samples behind it, or delete it entirely.

## Stack

- React + TypeScript + Vite + Tailwind, installable as a PWA
- Supabase — Postgres for data, Auth for sign-in, Edge Functions for anything
  that touches a credential, `pg_cron` for the every-minute publisher
- Claude API (`claude-opus-5`) for drafting and voice analysis

## Setup

Five steps. Work through them in order — later ones depend on earlier ones.

### 1. Supabase project

Create a free project at [supabase.com](https://supabase.com). From
**Project Settings → Data API**, copy the project URL and the publishable
(anon) key:

```bash
cp .env.example .env    # then paste both values in
npm install
```

Both of those values are safe in a browser — Row Level Security is what
actually protects your data. The `service_role` key is not safe and must never
go in `.env`.

### 2. Database

Open **SQL Editor → New query** in the Supabase dashboard, paste all of
`supabase/schema.sql`, and run it. That creates every table and locks each one
to its owner.

Credentials go in `account_secrets`, which is the one table with *no* access
policies at all — no browser session can read it, only the scheduler running
server-side.

### 3. Claude API key

The Claude API is billed separately from a Claude subscription — a
subscription doesn't include API usage.

1. Go to [console.anthropic.com](https://console.anthropic.com) and sign in
2. **Settings → Billing**, add a payment method and buy some credits ($5 is
   plenty to start — drafting a social post is a fraction of a cent)
3. **API Keys → Create Key**, name it `content-scheduler`, and copy it
4. Copy it now — the console won't show it again

That key goes into Supabase, never into this repo. In the dashboard:
**Edge Functions → Secrets**, and add:

| Name | Value |
| --- | --- |
| `ANTHROPIC_API_KEY` | the key from step 3 |
| `SCHEDULER_SECRET` | any long random string you invent |

`SCHEDULER_SECRET` stops anyone who finds the function URL from triggering
your publisher. Generate one with `openssl rand -hex 32`.

### 4. Edge functions

These deploy from GitHub — set it up once, then never think about it again.

Add two repository secrets under **Settings → Secrets and variables →
Actions → New repository secret**:

| Name | Where to get it |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens) → Generate new token |
| `SUPABASE_PROJECT_REF` | Supabase → Project Settings → General → Reference ID |

Then open the **Actions** tab, pick **Deploy edge functions**, and hit **Run
workflow**. After that it redeploys on every push that touches
`supabase/functions/`.

`run-scheduler` deploys with `--no-verify-jwt` because cron calls it, not a
signed-in user; it authenticates with `SCHEDULER_SECRET` instead.

<details>
<summary>Deploying by hand instead</summary>

```bash
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF
npx supabase functions deploy run-scheduler --no-verify-jwt
npx supabase functions deploy generate-draft
npx supabase functions deploy refresh-voice
npx supabase functions deploy save-account
```

</details>

### 5. The clock

Open `supabase/cron.sql`, replace `<PROJECT-REF>` and `<SCHEDULER-SECRET>`
with your real values, and run it in the SQL editor. That's what makes posts
publish while your phone is in your pocket.

Verify it registered:

```sql
select jobname, schedule, active from cron.job;
select * from cron.job_run_details order by start_time desc limit 10;
```

### 6. Put it on the web

The database and scheduler already run in the cloud, but the app itself needs
hosting before your phone can open it. Cloudflare Pages is free and deploys
straight from this repo.

At [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** →
**Create** → **Pages** → **Connect to Git**, pick this repository, then set:

| Setting | Value |
| --- | --- |
| Framework preset | Vite |
| Build command | `npm run build` |
| Build output directory | `dist` |

Under **Environment variables**, add the same two values from your `.env`:

| Name | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | your project URL |
| `VITE_SUPABASE_ANON_KEY` | your publishable (anon) key |

These get baked into the built JavaScript and are visible to anyone who views
source. That is expected and safe — Row Level Security is what protects your
data, not the secrecy of these values. The `service_role` key is the one that
must never appear here.

Deploy, then open the `*.pages.dev` URL on your phone and use **Add to Home
Screen**. Every push to `main` rebuilds it automatically.

One last thing: back in Supabase → **Authentication → URL Configuration**, add
your Pages URL to **Site URL** and **Redirect URLs**, or the email sign-in link
will bounce you to `localhost`.

### Running it locally

```bash
npm run dev
```

Sign in with your email, then connect an account under **Accounts**.

## Connecting accounts

Neither platform wants your actual password, and this app never asks for one.

**Bluesky** uses an *app password*: Settings → Privacy and Security → App
Passwords → Add. It's a scoped, revocable credential — revoking it cuts this
app off without touching your login.

**Mastodon** uses an access token: Preferences → Development → New
application, tick `write:statuses`, save, then copy "Your access token".

Both are verified against the real platform before they're stored, so a typo
fails at connect time rather than silently at 9am on a Tuesday.

## Using it

1. **Compose** — describe what you want to say, get three drafts, edit the one
   you like, pick accounts and a time, approve.
2. **Queue** — everything drafted, scheduled, posted, or failed. Posted items
   have an "Add to voice" button; that's how samples accumulate.
3. **Voice** — the sample library and the profile built from it. Refresh the
   profile after you've added a batch.
4. **Accounts** — connect and disconnect.

Around 15 samples is where drafts start sounding like you rather than like
generic social copy. The Voice tab tracks that.

## What it deliberately won't do

- **Auto-post without approval.** `settings.autopost_enabled` exists and
  defaults to `false`; nothing reads it yet. Building that switch is a
  deliberate later decision, not something that quietly turns itself on.
- **Store your account passwords.** Only scoped, revocable, per-app
  credentials.
- **Log into platforms by driving a browser.** That gets accounts flagged and
  breaks constantly.

## Adding a platform later

Each platform is one file in `supabase/functions/_shared/` exporting a `post()`
function, plus a case in `run-scheduler/index.ts` and an option in the
Accounts form. X/Twitter needs a paid API tier; Instagram, Threads, and
LinkedIn need a reviewed developer app. The scheduler itself doesn't change.
