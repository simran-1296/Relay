ALTER TABLE agent_run DROP CONSTRAINT agent_run_failure_reason_check;

-- unrecognised_stop is the API's stop reason; agent_blocked is the agent's own report.
-- Different layers, so neither replaces the other and pause_turn still lands on the first.
-- A Blocked value on status was considered and rejected: it would separate an honest
-- report from a crash, but every consumer of status would gain a case, and the failure
-- reason already carries the distinction the evaluation reads.
-- The two stay separate because silence is not a report. Folding no_completion_marker
-- into agent_blocked would lose exactly what the finishing contract was added to see.
ALTER TABLE agent_run ADD CONSTRAINT agent_run_failure_reason_check
  CHECK (failure_reason IN ('worker_lost', 'budget_exceeded', 'max_turns', 'response_truncated', 'tool_error', 'github_error', 'refusal', 'unrecognised_stop', 'agent_blocked', 'no_completion_marker'));
