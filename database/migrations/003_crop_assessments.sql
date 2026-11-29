CREATE TABLE account_crop_assessments (
  owner_key text NOT NULL,
  assessment_id uuid NOT NULL,
  record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (owner_key, assessment_id)
);
