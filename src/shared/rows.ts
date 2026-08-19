// One interface per table, column names matching the database exactly. Nothing maps
// between these and query results, so they change with the migration.

import type {
  EventType,
  FailureReason,
  MembershipRole,
  PrState,
  RunStatus,
  RunTrigger,
  TicketPriority,
  TicketStatus,
  UserType,
} from '#/shared/values.ts'

// Agents are users too, told apart by user_type, which is what lets a single assignee
// column point at either kind.
export interface UserRow {
  user_id: number
  username: string
  email: string
  display_name: string
  user_type: UserType
  avatar_url: string | null
  password_hash: string | null
  created_at: Date
}

export interface AgentProfileRow {
  agent_profile_id: number
  user_id: number
  model_name: string
  system_prompt: string
  max_turns: number
  token_budget: number
  is_active: boolean
}

export interface ProjectRow {
  project_id: number
  name: string
  key: string
  description: string | null
  github_owner: string | null
  github_repo: string | null
  default_branch: string | null
  github_token_ref: string
  next_ticket_number: number
  created_by: number
  created_at: Date
}

export interface ProjectMembershipRow {
  membership_id: number
  project_id: number
  user_id: number
  role: MembershipRole
  joined_at: Date
}

export interface TicketRow {
  ticket_id: number
  project_id: number
  number: number
  title: string
  description: string | null
  status: TicketStatus
  priority: TicketPriority
  creator_id: number
  assignee_id: number | null
  parent_ticket_id: number | null
  created_at: Date
  updated_at: Date
}

export interface CommentRow {
  comment_id: number
  ticket_id: number
  author_id: number
  body: string
  created_at: Date
}

export interface AgentRunRow {
  run_id: number
  ticket_id: number
  agent_id: number
  status: RunStatus
  trigger: RunTrigger
  branch_name: string | null
  pr_number: number | null
  pr_url: string | null
  pr_state: PrState | null
  created_at: Date
  started_at: Date | null
  finished_at: Date | null
  error_summary: string | null
  failure_reason: FailureReason | null
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
  // numeric arrives from the driver as a string. Convert at the point of use.
  cost_estimate: string
  worker_id: string | null
  heartbeat_at: Date | null
  // Set when a person asks the run to stop. The run keeps status Running until it reaches
  // a turn boundary and stops itself, which is the Cancelling the interface shows.
  cancel_requested_at: Date | null
  // Null until the workspace is cloned, which is after the row is created.
  base_sha: string | null
}

export interface RunEventRow {
  event_id: number
  run_id: number
  seq: number
  timestamp: Date
  event_type: EventType
  payload: unknown
}

// Only the hash of a session token is stored, so the raw token exists in the browser
// cookie and nowhere else.
export interface SessionRow {
  session_id: number
  user_id: number
  token_sha256: string
  created_at: Date
  expires_at: Date
}
