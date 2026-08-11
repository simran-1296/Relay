ALTER TABLE agent_run DROP CONSTRAINT agent_run_failure_reason_check;

-- unrecognised_stop covers any stop reason with no mapping, pause_turn included. The
-- literal value is kept in error_summary.
ALTER TABLE agent_run ADD CONSTRAINT agent_run_failure_reason_check
  CHECK (failure_reason IN ('worker_lost', 'budget_exceeded', 'max_turns', 'response_truncated', 'tool_error', 'github_error', 'refusal', 'unrecognised_stop'));

-- Null until a workspace is cloned. The row is created at assignment, in Queued.
ALTER TABLE agent_run ADD COLUMN base_sha text;
