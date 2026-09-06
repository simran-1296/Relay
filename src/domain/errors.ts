// A refusal, not a failure. The web layer maps this to 403, so saying no is never
// reported as the system having broken.
export class NotAllowed extends Error {}

// Raised before the insert, so an over-long title never reaches the database.
export class InvalidTicket extends Error {}

// Raised before the insert or update, so an over-long description never reaches the database.
export class InvalidProject extends Error {}

// One-active-run index refusing a second run on a ticket. Separate from NotAllowed
// because it is a conflict, not a permission problem, and the picker shows it as a state.
export class RunAlreadyActive extends Error {}

// Raised before the insert, so a comment that is empty or only whitespace never
// reaches the database.
export class InvalidComment extends Error {}

// The username or email unique constraint refusing a registration. Named so the web
// layer can show one message instead of the raw constraint violation.
export class DuplicateAccount extends Error {}

// Refuses an assignment to an agent whose profile is switched off. Separate from
// NotAllowed because this is about the agent's state, not the caller's permission.
export class AgentInactive extends Error {}
