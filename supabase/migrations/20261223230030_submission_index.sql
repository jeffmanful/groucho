-- One coalescing, fenced rebuild job per project. A successful publication replaces
-- the previous connected components in a single transaction.
create table public.submission_index_jobs (
  project_id uuid primary key references public.projects(id) on delete cascade,
  organisation_id uuid not null references public.organisations(id) on delete cascade,
  generation bigint not null default 0,
  config_revision integer not null,
  state text not null default 'pending' check (state in ('pending','running','ready','failed')),
  lease uuid, retry_at timestamptz, attempts integer not null default 0,
  published_at timestamptz
);
create table public.submission_index_rows (
  project_id uuid references public.submission_index_jobs on delete cascade,
  external_id text not null, source_version bigint not null check(source_version > 0),
  status text not null check(status in ('active','archived','deleted')),
  snapshot jsonb,
  primary key(project_id,external_id),
  check ((status='active') = (snapshot is not null))
);
create table public.submission_index_groups (
  project_id uuid references public.submission_index_jobs on delete cascade,
  fingerprint text not null, revision text not null,
  members text[] not null, evidence text[] not null, category text not null, confidence text not null,
  dismissed boolean not null default false,
  primary key(project_id,fingerprint)
);
create index submission_index_members on public.submission_index_groups using gin(members);
create table public.submission_index_reviews (
  project_id uuid references public.submission_index_jobs on delete cascade,
  review_id uuid not null, revision text not null, actor text not null, members text[] not null,
  dismissed boolean not null, created_at timestamptz not null default clock_timestamp(),
  primary key(project_id,review_id)
);
create index submission_index_review_history on public.submission_index_reviews(project_id,revision,created_at desc);
alter table public.submission_index_jobs enable row level security;
alter table public.submission_index_rows enable row level security;
alter table public.submission_index_groups enable row level security;
alter table public.submission_index_reviews enable row level security;
revoke all on public.submission_index_jobs,public.submission_index_rows,public.submission_index_groups,public.submission_index_reviews from public,anon,authenticated;
grant select,insert,update,delete on public.submission_index_jobs,public.submission_index_rows,public.submission_index_groups,public.submission_index_reviews to service_role;

create function public.submission_index_command(p_org uuid,p_project uuid,op text,arg jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  cfg integer;
  job submission_index_jobs;
  oldrow submission_index_rows;
  grp submission_index_groups;
  prior submission_index_reviews;
  item jsonb;
  changed boolean := false;
  erased text[] := '{}';
  ids text[];
  output jsonb;
begin
  select revision into cfg from submission_triage_configs
    where project_id=p_project and organisation_id=p_org and status='ready' for share;
  if not found then return '{"error":"configuration"}'; end if;
  insert into submission_index_jobs(project_id,organisation_id,config_revision)
    values(p_project,p_org,cfg) on conflict do nothing;
  select * into strict job from submission_index_jobs where project_id=p_project and organisation_id=p_org for update;
  if job.config_revision <> cfg then
    update submission_index_jobs set generation=generation+1,config_revision=cfg,state='pending',
      attempts=0,lease=null,retry_at=null where project_id=p_project returning * into job;
  end if;

  if op='sync' then
    -- Validate the whole batch before applying any writes.
    for item in select * from jsonb_array_elements(arg->'rows') loop
      select * into oldrow from submission_index_rows where project_id=p_project and external_id=item->>'id';
      if found then
        if oldrow.status='deleted' and item->>'status'<>'deleted' then return '{"error":"erased"}'; end if;
        if oldrow.source_version > (item->>'version')::bigint or
          (oldrow.source_version = (item->>'version')::bigint and
            (oldrow.status <> item->>'status' or oldrow.snapshot is distinct from item->'snapshot'))
          then return '{"error":"conflict"}'; end if;
      end if;
      if item->>'status'='deleted' then erased:=array_append(erased,item->>'id'); end if;
    end loop;
    insert into submission_index_rows(project_id,external_id,source_version,status,snapshot)
      select p_project,x->>'id',(x->>'version')::bigint,x->>'status',x->'snapshot'
      from jsonb_array_elements(arg->'rows') x
      on conflict(project_id,external_id) do update set source_version=excluded.source_version,
        status=excluded.status,snapshot=excluded.snapshot
      where submission_index_rows.source_version<excluded.source_version;
    changed:=found;
    if changed then
      update submission_index_jobs set generation=generation+1,state='pending',attempts=0,
        lease=null,retry_at=null where project_id=p_project returning * into job;
      if cardinality(erased)>0 then
        delete from submission_index_groups where project_id=p_project and members && erased;
        delete from submission_index_reviews where project_id=p_project and members && erased;
        delete from submission_triage_dismissals where project_id=p_project and submission_ids && erased;
        delete from submission_triage_actions where project_id=p_project and target_submission_ids && erased;
        delete from submission_triage_runs where project_id=p_project and
          ((result->'submissionLabels') ?| erased or exists (
            select 1 from jsonb_array_elements(result->'appliedActions') a where (a->'targetSubmissionIds') ?| erased));
      end if;
    end if;
    return jsonb_build_object('generation',job.generation,'changed',changed);

  elsif op='claim' then
    if job.state='ready' or job.retry_at>now() then return null; end if;
    if job.attempts>=4 and not coalesce((arg->>'retry')::boolean,false) then
      update submission_index_jobs set state='failed' where project_id=p_project;
      return null;
    end if;
    update submission_index_jobs set state='running',lease=gen_random_uuid(),retry_at=now()+interval '4 minutes',
      attempts=case when attempts>=4 then 1 else attempts+1 end
      where project_id=p_project returning * into job;
    return jsonb_build_object('lease',job.lease,'revision',cfg);

  elsif op in ('publish','fail') then
    if job.lease is null or job.lease is distinct from (arg->>'lease')::uuid or job.retry_at<=now()
      then return '{"error":"conflict"}'; end if;
    if op='fail' then
      update submission_index_jobs set state=case when attempts>=4 then 'failed' else 'pending' end,
        lease=null,retry_at=now()+interval '5 seconds' * (2^attempts) where project_id=p_project;
      return '{}';
    end if;
    -- Only inherit an I1 dismissal on first observation. New evidence changes revision.
    insert into submission_index_groups(project_id,fingerprint,revision,members,evidence,category,confidence,dismissed)
      select p_project,g.fingerprint,g.revision,g.members,g.evidence,g.category,g.confidence,
        coalesce((select r.dismissed from submission_index_reviews r
          where r.project_id=p_project and r.revision=g.revision order by r.created_at desc limit 1),
          job.published_at is null and exists(select 1 from submission_triage_dismissals d
            where d.project_id=p_project and d.fingerprint=g.fingerprint))
      from jsonb_to_recordset(arg->'groups') g(fingerprint text,revision text,members text[],evidence text[],category text,confidence text)
      on conflict(project_id,fingerprint) do update set revision=excluded.revision,
        members=excluded.members,evidence=excluded.evidence,category=excluded.category,confidence=excluded.confidence,
        dismissed=case when submission_index_groups.revision=excluded.revision then submission_index_groups.dismissed else excluded.dismissed end;
    delete from submission_index_groups where project_id=p_project and fingerprint not in
      (select x->>'fingerprint' from jsonb_array_elements(arg->'groups') x);
    update submission_index_jobs set state='ready',published_at=clock_timestamp(),lease=null,retry_at=null,attempts=0
      where project_id=p_project;
    return '{}';

  elsif op='review' then
    select * into prior from submission_index_reviews where project_id=p_project and review_id=(arg->>'reviewId')::uuid;
    if found then
      if prior.revision=arg->>'revision' and prior.actor=arg->>'actor' and prior.dismissed=(arg->>'dismissed')::boolean
        then return '{}'; end if;
      return '{"error":"conflict"}';
    end if;
    select * into grp from submission_index_groups where project_id=p_project and fingerprint=arg->>'fingerprint';
    if not found or job.state<>'ready' or grp.revision<>arg->>'revision'
      or grp.dismissed=(arg->>'dismissed')::boolean then return '{"error":"conflict"}'; end if;
    insert into submission_index_reviews(project_id,review_id,revision,actor,members,dismissed)
      values(p_project,(arg->>'reviewId')::uuid,grp.revision,arg->>'actor',grp.members,not grp.dismissed);
    update submission_index_groups set dismissed=not grp.dismissed where project_id=p_project and fingerprint=grp.fingerprint;
    return '{}';

  elsif op='lookup' then
    ids:=array(select jsonb_array_elements_text(arg->'ids'));
    select jsonb_build_object('generation',job.generation,'state',job.state,'publishedAt',job.published_at,
      'total',(select count(*) from submission_index_rows where project_id=p_project and status='active'),
      'indexed',array(select external_id from submission_index_rows where project_id=p_project and status='active' and external_id=any(ids)),
      'groups',coalesce((select jsonb_agg(to_jsonb(g)-'project_id') from submission_index_groups g
        where job.state='ready' and project_id=p_project and members && ids),'[]')) into output;
    return output;
  end if;
  raise exception 'Invalid index operation';
end $$;
revoke all on function public.submission_index_command(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.submission_index_command(uuid,uuid,text,jsonb) to service_role;
