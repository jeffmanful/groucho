-- The host owns identity links. Build history at read time so edits, archives
-- and permanent erasures cannot leave a second stale copy of a relationship.
alter table public.submission_index_rows add column evidence_at timestamptz;
create function public.stamp_submission_evidence() returns trigger
language plpgsql set search_path='' as $$
begin
  new.evidence_at := case when new.snapshot ? 'artist' then statement_timestamp() end;
  return new;
end $$;
revoke all on function public.stamp_submission_evidence() from public,anon,authenticated;
create trigger stamp_submission_evidence before insert or update of snapshot
  on public.submission_index_rows for each row execute function public.stamp_submission_evidence();

create index submission_index_artist_history on public.submission_index_rows
  (project_id, (snapshot #>> '{artist,key}')) where status='active';

create function public.submission_artist_evidence(p_org uuid,p_project uuid,arg jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
  with active as not materialized (
    select r.external_id, r.source_version, r.evidence_at,
      r.snapshot->'artist' as context, r.snapshot #>> '{artist,key}' as artist_key,
      (r.snapshot->>'created_at')::timestamptz as submitted,
      r.snapshot->'tracks' as works
    from public.submission_index_rows r
    where r.project_id=p_project and r.status='active' and r.snapshot ? 'artist'
  )
  select jsonb_build_object('items',coalesce(jsonb_agg(
    (s.context - 'key') || jsonb_build_object(
      'id',s.external_id,'version',s.source_version,'source','host','observedAt',s.evidence_at,
      'uses',jsonb_build_array('display','comparison'),
      'previousCount',case when s.artist_key is not null then history.total end,
      'recentIds',coalesce(history.recent,'{}'::text[]),
      'workCount', (select count(distinct w) from jsonb_array_elements_text(s.works) w),
      'repeatedCount',case when s.artist_key is not null then (
        select count(distinct w) from jsonb_array_elements_text(s.works) w
        where exists(select from active p where p.artist_key=s.artist_key and p.submitted<s.submitted and p.works ? w)
      ) end
    ) order by s.external_id
  ),'[]'::jsonb))
  from active s
  cross join lateral (
    select count(*) as total,(array_agg(p.external_id order by p.submitted desc,p.external_id))[1:5] as recent
    from active p where p.artist_key=s.artist_key and p.submitted<s.submitted
  ) history
  where s.external_id in (select jsonb_array_elements_text(arg->'ids'))
    and exists(select from public.submission_index_jobs j join public.submission_triage_configs c
      on c.project_id=j.project_id and c.organisation_id=j.organisation_id
      where j.project_id=p_project and j.organisation_id=p_org and j.state='ready'
      and c.status='ready' and c.revision=j.config_revision)
$$;
revoke all on function public.submission_artist_evidence(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.submission_artist_evidence(uuid,uuid,jsonb) to service_role;
