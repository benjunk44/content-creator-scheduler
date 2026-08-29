-- Media support. Run this in the Supabase SQL editor after schema.sql.

-- ---------------------------------------------------------------------------
-- A private bucket. Nothing here is publicly readable: the app reads through
-- your logged-in session, and the scheduler reads with the service role.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 104857600)   -- 100 MB ceiling per file
on conflict (id) do update set file_size_limit = excluded.file_size_limit;

-- Files are stored under <user-id>/<uuid>.<ext>, so ownership is the first
-- path segment. That is what these policies check.
drop policy if exists media_own_read   on storage.objects;
drop policy if exists media_own_write  on storage.objects;
drop policy if exists media_own_delete on storage.objects;

create policy media_own_read on storage.objects
  for select using (
    bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy media_own_write on storage.objects
  for insert with check (
    bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy media_own_delete on storage.objects
  for delete using (
    bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- The library record for each uploaded file.
-- ---------------------------------------------------------------------------
create table if not exists public.media_assets (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  storage_path  text not null,
  filename      text not null,
  mime_type     text not null,
  kind          text not null check (kind in ('image', 'video')),
  size_bytes    bigint not null,
  width         int,
  height        int,
  duration_secs numeric,
  -- Accessibility text. Lives here rather than on the post, because the same
  -- image describes itself the same way wherever it is used.
  alt_text      text,
  starred       boolean not null default false,
  created_at    timestamptz not null default now()
);

alter table public.media_assets enable row level security;

drop policy if exists owner_all on public.media_assets;
create policy owner_all on public.media_assets
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Which media a post carries. Ordered, because a carousel's order matters.
alter table public.posts
  add column if not exists media_ids uuid[] not null default '{}';
