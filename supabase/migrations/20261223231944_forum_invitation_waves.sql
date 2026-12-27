-- The receipt survives revocation or deletion of individual invitations.
create table public.forum_invitation_waves (
  project_id uuid references public.projects(id) on delete cascade,
  wave text check (wave ~ '^[A-Za-z0-9_-]{1,64}$'),
  snapshot text not null check (snapshot ~ '^[a-f0-9]{64}$'),
  recipient_count integer not null check (recipient_count between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (project_id, wave)
);
alter table public.forum_invitation_waves enable row level security;
revoke all on public.forum_invitation_waves from public,anon,authenticated,service_role;
grant select,insert on public.forum_invitation_waves to service_role;
alter table public.application_invitations add column wave text;
create unique index application_invitation_recipient_per_wave
  on public.application_invitations(project_id,wave,email) where wave is not null;

create function public.issue_forum_wave(
  p_org uuid,p_project uuid,p_wave text,p_snapshot text,p_rows jsonb,p_actor text,p_user uuid
) returns text language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.projects where id=p_project and organisation_id=p_org
    and settings->>'conversation_engine'='colors_forum'
    and settings->'application_invitation_required'='true'::jsonb
    and settings->'archived'='false'::jsonb
    and settings#>'{decision_policy,automatic_acceptance_enabled}'='false'::jsonb
    and settings#>'{decision_policy,automatic_decline_enabled}'='false'::jsonb
    for share;
  if not found then return 'closed'; end if;

  insert into public.forum_invitation_waves(project_id,wave,snapshot,recipient_count)
    values(p_project,p_wave,p_snapshot,jsonb_array_length(p_rows))
    on conflict(project_id,wave) do nothing;
  if not found then
    if exists(select 1 from public.forum_invitation_waves where project_id=p_project
      and wave=p_wave and snapshot=p_snapshot) then return 'replay'; end if;
    return 'conflict';
  end if;

  insert into public.application_invitations(
    organisation_id,project_id,wave,email,audience,token_hash,expires_at,created_by_email,created_by_user_id)
    select p_org,p_project,p_wave,r.email,r.audience,r.token_hash,r.expires_at,p_actor,p_user
    from jsonb_to_recordset(p_rows) r(email text,audience text,token_hash text,expires_at timestamptz);
  return 'issued';
end $$;
revoke all on function public.issue_forum_wave(uuid,uuid,text,text,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.issue_forum_wave(uuid,uuid,text,text,jsonb,text,uuid) to service_role;
