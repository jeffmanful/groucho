-- Curator actions for submission triage: squash duplicate/spam entries into one primary entry,
-- flag submissions (spam/suspicious/duplicate/needs_review), and attach curator notes.

CREATE TABLE public.submission_triage_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  fingerprint text,
  finding_category text CHECK (
    finding_category IS NULL
    OR finding_category IN ('collision', 'group', 'possible_spam')
  ),
  action_type text NOT NULL CHECK (action_type IN ('squash', 'flag', 'note')),
  primary_submission_id text,
  target_submission_ids text[] NOT NULL CHECK (cardinality(target_submission_ids) >= 1),
  flag text CHECK (
    flag IS NULL
    OR flag IN ('spam', 'suspicious', 'duplicate', 'needs_review')
  ),
  note text,
  actor_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT submission_triage_actions_squash_check CHECK (
    action_type <> 'squash'
    OR (
      primary_submission_id IS NOT NULL
      AND primary_submission_id = ANY(target_submission_ids)
      AND cardinality(target_submission_ids) >= 2
    )
  ),
  CONSTRAINT submission_triage_actions_flag_required_check CHECK (
    action_type <> 'flag' OR flag IS NOT NULL
  ),
  CONSTRAINT submission_triage_actions_note_required_check CHECK (
    action_type <> 'note' OR (note IS NOT NULL AND length(trim(note)) > 0)
  )
);

CREATE INDEX submission_triage_actions_project_created_idx
  ON public.submission_triage_actions (project_id, created_at DESC);

CREATE INDEX submission_triage_actions_project_fingerprint_idx
  ON public.submission_triage_actions (project_id, fingerprint)
  WHERE fingerprint IS NOT NULL;

ALTER TABLE public.submission_triage_actions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.submission_triage_actions FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.submission_triage_actions TO service_role;
