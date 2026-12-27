-- Read a single published generation without invoking the mutating I2 job command.
create function public.submission_artist_overview(p_org uuid, p_project uuid, bucket text, page_number integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  job public.submission_index_jobs;
  result jsonb;
begin
  if page_number < 1 or page_number > 1000000 or bucket not in ('all','returning','profiles','missing')
    then raise exception 'Invalid overview request'; end if;
  select j.* into job from public.submission_index_jobs j
    join public.submission_triage_configs c on c.project_id=j.project_id and c.organisation_id=j.organisation_id
    where j.project_id=p_project and j.organisation_id=p_org and j.config_revision=c.revision and c.status='ready';
  if not found then return jsonb_build_object('state','unavailable'); end if;
  if job.state <> 'ready' then return jsonb_build_object('state',job.state); end if;

  with entries as (
    select external_id as id, (snapshot->>'created_at')::timestamptz as submitted,
      snapshot #>> '{artist,key}' as artist, snapshot->'artist' as context,
      jsonb_array_length(snapshot->'tracks')=0 as missing
    from public.submission_index_rows where project_id=p_project and status='active'
  ), flags as (
    select id,submitted,missing,
      artist is not null and submitted > min(submitted) over (partition by artist) as returning_artist,
      array[context->>'instagram',context->>'youtube',context->>'tiktok'] && array['conflict','invalid'] as profiles
    from entries where context is not null
  ), visible as (
    select id,submitted from flags where bucket='all' or (bucket='returning' and returning_artist)
      or (bucket='profiles' and profiles) or (bucket='missing' and missing)
    order by submitted desc,id desc limit 12 offset (page_number-1)*12
  ), evidence as (
    select public.submission_artist_evidence(p_org,p_project,
      jsonb_build_object('ids',array(select id from visible))) as batch
  )
  select jsonb_build_object('state','ready','publishedAt',job.published_at,
    'active',(select count(*) from entries),
    'counts',(select jsonb_build_object('all',count(*),'returning',count(*) filter(where returning_artist),
      'profiles',count(*) filter(where profiles),'missing',count(*) filter(where missing)) from flags),
    'items',coalesce((select jsonb_agg(item order by v.submitted desc,v.id desc)
      from evidence, lateral jsonb_array_elements(batch->'items') item
      join visible v on v.id=item->>'id'),'[]'::jsonb))
  into result;
  return result;
end $$;
revoke all on function public.submission_artist_overview(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.submission_artist_overview(uuid,uuid,text,integer) to service_role;
