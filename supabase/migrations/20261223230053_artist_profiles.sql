-- Publishing and restoring both append a revision. A concurrent publisher
-- using the same base revision loses the primary-key race.
create table public.submission_artist_profiles (
  project_id uuid not null references public.projects(id) on delete cascade,
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  revision integer not null check (revision > 0),
  profile jsonb not null,
  published_by text not null,
  published_at timestamptz not null default now(),
  primary key(project_id,revision)
);
alter table public.submission_artist_profiles enable row level security;
revoke all on public.submission_artist_profiles from public,anon,authenticated,service_role;
grant select,insert on public.submission_artist_profiles to service_role;
