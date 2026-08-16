-- Content Creator & Scheduler — database schema
-- Run this once in the Supabase SQL editor (Dashboard → SQL Editor → New query).

-- ---------------------------------------------------------------------------
-- Accounts: one row per connected social account.
-- ---------------------------------------------------------------------------
create table if not exists public.accounts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  platform    text not null check (platform in ('bluesky', 'mastodon')),
  handle      text not null,
  -- bluesky: PDS url (https://bsky.social). mastodon: instance url.
  instance    text not null,
  -- bluesky only, filled in on first successful login.
  remote_did  text,
  is_active   boolean not null default true,
  last_ok_at  timestamptz,
  last_error  text,
  created_at  timestamptz not null default now(),
  unique (user_id, platform, handle)
);

-- ---------------------------------------------------------------------------
-- Secrets live in their own table with NO policies, which means no logged-in
-- user can read them over the API -- only the service role (edge functions)
-- can. Writes go through the save-account function, never the browser.
-- ---------------------------------------------------------------------------
create table if not exists public.account_secrets (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  secret     text not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Posts and their per-account delivery records.
-- ---------------------------------------------------------------------------
create table if not exists public.posts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  body         text not null,
  status       text not null default 'draft'
               check (status in ('draft','scheduled','posting','posted','failed','cancelled')),
  origin       text not null default 'human' check (origin in ('human','ai')),
  approved_at  timestamptz,
  scheduled_at timestamptz,
  posted_at    timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists posts_due_idx
  on public.posts (status, scheduled_at)
  where status = 'scheduled';

create table if not exists public.deliveries (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts(id) on delete cascade,
  account_id uuid not null references public.accounts(id) on delete cascade,
  status     text not null default 'pending' check (status in ('pending','sent','failed')),
  remote_id  text,
  remote_url text,
  error      text,
  attempts   int not null default 0,
  sent_at    timestamptz,
  unique (post_id, account_id)
);

-- ---------------------------------------------------------------------------
-- Voice: the raw material the generator learns from, plus the distilled
-- profile it actually reads at generation time.
-- ---------------------------------------------------------------------------
create table if not exists public.voice_samples (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  content    text not null,
  note       text,
  source     text not null default 'approved_post'
             check (source in ('approved_post','pasted','imported')),
  created_at timestamptz not null default now()
);

create table if not exists public.voice_profile (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  summary      text not null default '',
  sample_count int  not null default 0,
  updated_at   timestamptz not null default now()
);

-- Loose notes and ideas -- the raw input for drafting sessions.
create table if not exists public.ideas (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  content    text not null,
  used       boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.settings (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  -- Off by default. Nothing posts without an explicit approval until you
  -- decide the voice profile is good enough to trust unattended.
  autopost_enabled boolean not null default false,
  timezone         text not null default 'UTC',
  updated_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Row Level Security. Every table is locked to its owner.
-- ---------------------------------------------------------------------------
alter table public.accounts        enable row level security;
alter table public.account_secrets enable row level security;
alter table public.posts           enable row level security;
alter table public.deliveries      enable row level security;
alter table public.voice_samples   enable row level security;
alter table public.voice_profile   enable row level security;
alter table public.ideas           enable row level security;
alter table public.settings        enable row level security;

-- account_secrets intentionally gets no policies at all.

do $$
declare t text;
begin
  foreach t in array array['accounts','posts','voice_samples','voice_profile','ideas','settings']
  loop
    execute format($f$
      drop policy if exists owner_all on public.%I;
      create policy owner_all on public.%I
        for all
        using (auth.uid() = user_id)
        with check (auth.uid() = user_id);
    $f$, t, t);
  end loop;
end $$;

drop policy if exists owner_all on public.deliveries;
create policy owner_all on public.deliveries
  for all
  using (exists (
    select 1 from public.posts p
    where p.id = deliveries.post_id and p.user_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.posts p
    where p.id = deliveries.post_id and p.user_id = auth.uid()
  ));

-- ---------------------------------------------------------------------------
-- Keep updated_at honest.
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists posts_touch on public.posts;
create trigger posts_touch before update on public.posts
  for each row execute function public.touch_updated_at();
