// A refusal, not a failure. The web layer maps this to 403, so saying no is never
// reported as the system having broken.
export class NotAllowed extends Error {}

// Raised before the insert, so an over-long title never reaches the database.
export class InvalidTicket extends Error {}

// One-active-run index refusing a second run on a ticket. Separate from NotAllowed
// because it is a conflict, not a permission problem, and the picker shows it as a state.
export class RunAlreadyActive extends Error {}

// Assignment to an inactive agent. Separate from NotAllowed because the assignee
// picker is supposed to prevent this in the UI, but a stale page can bypass it.
export class AgentInactive extends Error {}
