-- Instagram support. Run this in the Supabase SQL editor after schema.sql.
-- It only widens the allowed platforms; existing rows are untouched.

alter table public.accounts drop constraint if exists accounts_platform_check;
alter table public.accounts
  add constraint accounts_platform_check
  check (platform in ('bluesky', 'mastodon', 'instagram'));

-- Publish a single video as an Instagram Trial Reel (non-followers first).
alter table public.posts
  add column if not exists instagram_trial boolean not null default false;
