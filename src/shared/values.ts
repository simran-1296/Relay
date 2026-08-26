// TypeScript mirrors of the CHECK constraints. Both change in the same commit, or the
// compiler accepts a value Postgres then rejects.

export type UserType = 'human' | 'agent'

export type TicketStatus =
  'Backlog' | 'Todo' | 'In Progress' | 'In Review' | 'Done' | 'Cancelled'

export type TicketPriority = 'Urgent' | 'High' | 'Medium' | 'Low' | 'None'

export type MembershipRole = 'lead' | 'member'

export type RunStatus =
  'Queued' | 'Running' | 'Succeeded' | 'Failed' | 'Cancelled'

export type RunTrigger = 'assignment' | 'mention' | 'review'

export type PrState = 'Open' | 'Merged' | 'Closed'

export type EventType =
  | 'turn'
  | 'tool_call'
  | 'tool_result'
  | 'llm_message'
  | 'status_change'
  | 'error'
  | 'comment'

export type FailureReason =
  | 'worker_lost'
  | 'budget_exceeded'
  | 'max_turns'
  | 'response_truncated'
  | 'tool_error'
  | 'github_error'
  | 'refusal'
  | 'unrecognised_stop'
  | 'agent_blocked'
  | 'no_completion_marker'
  | 'sandbox_error'
