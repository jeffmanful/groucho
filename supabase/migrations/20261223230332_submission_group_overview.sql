create function public.submission_group_overview(p_org uuid,p_project uuid,bucket text,page_number integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with matches as (
    select fingerprint,category,members,confidence,evidence from public.submission_index_groups
    where project_id=p_project and not dismissed
  ), visible as (
    select category,members,confidence,evidence from matches where category=bucket
    order by cardinality(members) desc,fingerprint limit 12 offset (page_number-1)*12
  )
  select jsonb_build_object(
    'total',(select count(*) from matches),
    'affected',(select count(distinct id) from matches, lateral unnest(members) id),
    'counts',(select jsonb_build_object('collision',count(*) filter(where category='collision'),
      'group',count(*) filter(where category='group'),'possible_spam',count(*) filter(where category='possible_spam')) from matches),
    'rows',coalesce((select jsonb_agg(to_jsonb(v)) from visible v),'[]'::jsonb))
  from public.submission_index_jobs j join public.submission_triage_configs c
    on c.project_id=j.project_id and c.organisation_id=j.organisation_id and c.revision=j.config_revision
  where j.project_id=p_project and j.organisation_id=p_org and j.state='ready' and c.status='ready'
$$;
revoke all on function public.submission_group_overview(uuid,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.submission_group_overview(uuid,uuid,text,integer) to service_role;
