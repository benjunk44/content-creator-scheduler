-- Instagram support. Run this in the Supabase SQL editor after schema.sql.
-- It only widens the allowed platforms; existing rows are untouched.

alter table public.accounts drop constraint if exists accounts_platform_check;
alter table public.accounts
  add constraint accounts_platform_check
  check (platform in ('bluesky', 'mastodon', 'instagram'));
