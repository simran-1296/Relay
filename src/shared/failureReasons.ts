// REL-30: Make failure reasons readable to someone who did not build the system.
// Maps the stored failure_reason values to plain wording for display.
// Covers every value the FailureReason type allows, none of them change.

import type { FailureReason } from '#/shared/values.ts'

const FAILURE_REASON_TEXT: Record<FailureReason, string> = {
  worker_lost: 'The worker running this task stopped responding',
  budget_exceeded: 'The run used up its token budget',
  max_turns: 'The run used up its allowed number of turns',
  response_truncated: "The model's response was cut off",
  tool_error: 'A tool the agent used failed',
  github_error: 'GitHub returned an error',
  refusal: 'The model declined to complete the task',
  unrecognised_stop: 'The model stopped in an unexpected way',
  agent_blocked: 'The agent reported it could not proceed',
  no_completion_marker: 'The run ended without reporting whether it finished',
  sandbox_error: 'The sandbox running the task failed',
}

export function describeFailureReason(reason: FailureReason): string {
  return FAILURE_REASON_TEXT[reason]
}
