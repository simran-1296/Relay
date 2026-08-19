ALTER TABLE agent_run DROP CONSTRAINT agent_run_failure_reason_check;

-- Without this reason check a container that would fail to start will be recorded as a github error
ALTER TABLE agent_run ADD CONSTRAINT agent_run_failure_reason_check
  CHECK (failure_reason IN ('worker_lost', 'budget_exceeded', 'max_turns', 'response_truncated', 'tool_error', 'github_error', 'refusal', 'unrecognised_stop', 'agent_blocked', 'no_completion_marker', 'sandbox_error'));
