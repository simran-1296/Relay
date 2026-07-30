CREATE TABLE agent_run (
  run_id serial PRIMARY KEY,
  ticket_id integer NOT NULL REFERENCES ticket (ticket_id),
  agent_id integer NOT NULL REFERENCES "user" (user_id),
  status text NOT NULL DEFAULT 'Queued'
    CHECK (status IN ('Queued', 'Running', 'Succeeded', 'Failed', 'Cancelled')),
  -- TODO: not sure 'retry' is the right term, trying to mean human reassigning after a failed run
  "trigger" text NOT NULL CHECK ("trigger" IN ('assignment', 'mention', 'retry')),
  branch_name text,
  pr_number integer,
  pr_url text,
  pr_state text CHECK (pr_state IN ('Open', 'Merged', 'Closed')),
  started_at timestamptz,
  finished_at timestamptz,
  error_summary text,
  failure_reason text
    CHECK (failure_reason IN ('worker_lost', 'budget_exceeded', 'max_turns', 'response_truncated', 'tool_error', 'github_error')),
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  cache_read_input_tokens integer NOT NULL DEFAULT 0,
  cache_creation_input_tokens integer NOT NULL DEFAULT 0,
  cost_estimate numeric(10, 4) NOT NULL DEFAULT 0,
  worker_id text,
  heartbeat_at timestamptz,
  CHECK (failure_reason IS NULL OR status = 'Failed')
);

CREATE UNIQUE INDEX one_active_run_per_ticket ON agent_run (ticket_id) WHERE status IN ('Queued', 'Running');

CREATE TABLE run_event (
  event_id serial PRIMARY KEY,
  run_id integer NOT NULL REFERENCES agent_run (run_id),
  seq integer NOT NULL,
  "timestamp" timestamptz NOT NULL DEFAULT now(),
  event_type text NOT NULL
    CHECK (event_type IN ('plan', 'tool_call', 'tool_result', 'llm_message', 'status_change', 'error')),
  payload jsonb NOT NULL
);

CREATE INDEX run_event_run_id_seq ON run_event (run_id, seq);
