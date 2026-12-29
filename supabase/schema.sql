create extension if not exists pgcrypto;

create table if not exists public.projects (
  id text primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  topic text not null,
  language text not null check (language in ('te', 'en')),
  script text not null default '',
  status text not null default 'draft' check (status in ('draft', 'queued', 'processing', 'ready', 'failed')),
  project_data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_owner_updated_idx
  on public.projects (owner_id, updated_at desc);

create table if not exists public.video_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  project_id text not null references public.projects (id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'retrying', 'completed', 'failed', 'cancelled')),
  stage text not null default 'queued',
  progress integer not null default 0 check (progress between 0 and 100),
  attempt integer not null default 0 check (attempt >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  input_data jsonb not null,
  result_data jsonb,
  estimated_cost_usd numeric(12, 6),
  actual_cost_usd numeric(12, 6),
  cost_breakdown jsonb not null default '{}'::jsonb,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  lease_expires_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.video_jobs
  add column if not exists lease_expires_at timestamptz;

create index if not exists video_jobs_queue_idx
  on public.video_jobs (status, next_attempt_at, created_at);
create index if not exists video_jobs_owner_created_idx
  on public.video_jobs (owner_id, created_at desc);
create index if not exists video_jobs_expired_lease_idx
  on public.video_jobs (lease_expires_at)
  where status = 'processing';

alter table public.projects enable row level security;
alter table public.video_jobs enable row level security;

drop policy if exists "Owners can read their projects" on public.projects;
create policy "Owners can read their projects"
  on public.projects for select to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "Owners can insert their projects" on public.projects;
create policy "Owners can insert their projects"
  on public.projects for insert to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists "Owners can update their projects" on public.projects;
create policy "Owners can update their projects"
  on public.projects for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "Owners can read their render jobs" on public.video_jobs;
create policy "Owners can read their render jobs"
  on public.video_jobs for select to authenticated
  using (owner_id = (select auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'video-assets',
  'video-assets',
  false,
  125829120,
  array['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/webm', 'audio/ogg', 'audio/flac', 'audio/aac', 'application/x-subrip']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can upload to their asset folder" on storage.objects;
create policy "Users can upload to their asset folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'video-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can read their asset folder" on storage.objects;
create policy "Users can read their asset folder"
  on storage.objects for select to authenticated
  using (bucket_id = 'video-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can update their asset folder" on storage.objects;
create policy "Users can update their asset folder"
  on storage.objects for update to authenticated
  using (bucket_id = 'video-assets' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'video-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can remove their asset folder" on storage.objects;
create policy "Users can remove their asset folder"
  on storage.objects for delete to authenticated
  using (bucket_id = 'video-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

create or replace function public.claim_video_job()
returns setof public.video_jobs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  claimed public.video_jobs%rowtype;
begin
  with expired as (
    update public.video_jobs as j
      set status = 'failed',
          stage = 'failed',
          last_error = 'Worker lease expired after the final retry.',
          failed_at = now(),
          updated_at = now()
      where j.status = 'processing'
        and j.lease_expires_at <= now()
        and j.attempt >= j.max_attempts
      returning j.owner_id, j.project_id
  )
  update public.projects as p
    set status = 'failed',
        project_data = jsonb_set(p.project_data, '{status}', to_jsonb('failed'::text), true),
        updated_at = now()
    from expired as e
    where p.id = e.project_id and p.owner_id = e.owner_id;

  select j.* into claimed
    from public.video_jobs as j
    where (
      (j.status in ('queued', 'retrying') and j.next_attempt_at <= now())
      or (j.status = 'processing' and j.lease_expires_at <= now() and j.attempt < j.max_attempts)
    )
    order by j.created_at
    for update skip locked
    limit 1;

  if not found then
    return;
  end if;

  update public.video_jobs as j
    set status = 'processing',
        stage = 'starting',
        progress = greatest(j.progress, 1),
        attempt = j.attempt + 1,
        lease_expires_at = now() + interval '30 minutes',
        started_at = coalesce(j.started_at, now()),
        updated_at = now()
    where j.id = claimed.id
    returning j.* into claimed;

  return next claimed;
end;
$$;

revoke all on function public.claim_video_job() from public, anon, authenticated;
grant execute on function public.claim_video_job() to service_role;
