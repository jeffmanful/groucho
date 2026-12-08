-- Submission triage: project-scoped schema config, curator dismissals, triage runs, and submissions API key scope.

-- 1. Extend API key scopes to allow 'submissions' alongside 'conversations' and 'applications' (strictly one scope per key).
ALTER TABLE public.api_keys
  DROP CONSTRAINT IF EXISTS api_keys_scopes_check;

ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_scopes_check
    CHECK (scopes <@ ARRAY['conversations', 'applications', 'submissions']::text[] AND cardinality(scopes) = 1);

COMMENT ON COLUMN public.api_keys.scopes IS
  'conversations: start and run applicant conversations. applications: list applications and record decisions (server use only). submissions: discover schema and run submission triage (server use only).';

-- 2. Saved project triage configuration (learned field roles, rules, clarifying Q&A, redacted shape summary).
CREATE TABLE public.submission_triage_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ready')),
  project_context text NOT NULL DEFAULT '',
  id_field text,
  timestamp_field text,
  fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  clarifying_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  sample_shape jsonb,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT submission_triage_configs_project_unique UNIQUE (project_id)
);

-- 3. Curator dismissals remembered per project by deterministic fingerprint.
CREATE TABLE public.submission_triage_dismissals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  fingerprint text NOT NULL,
  category text NOT NULL CHECK (category IN ('collision', 'group', 'possible_spam')),
  submission_ids text[] NOT NULL CHECK (cardinality(submission_ids) >= 1),
  evidence_signature text,
  reason text,
  actor_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT submission_triage_dismissals_project_fingerprint_unique UNIQUE (project_id, fingerprint)
);

CREATE INDEX submission_triage_dismissals_project_created_idx
  ON public.submission_triage_dismissals (project_id, created_at DESC);

-- 4. Persisted batch triage run history and summary.
CREATE TABLE public.submission_triage_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  config_revision integer NOT NULL CHECK (config_revision >= 1),
  submission_count integer NOT NULL CHECK (submission_count >= 0),
  summary jsonb NOT NULL,
  result jsonb NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX submission_triage_runs_project_created_idx
  ON public.submission_triage_runs (project_id, created_at DESC);

-- 5. Lock down all triage tables as service-only (matching session privacy & application decisions conventions).
ALTER TABLE public.submission_triage_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submission_triage_dismissals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submission_triage_runs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.submission_triage_configs,
  public.submission_triage_dismissals,
  public.submission_triage_runs
FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  public.submission_triage_configs,
  public.submission_triage_dismissals,
  public.submission_triage_runs
TO service_role;
