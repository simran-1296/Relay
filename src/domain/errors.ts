// A refusal, not a failure. The web layer maps this to 403, so saying no is never
// reported as the system having broken.
export class NotAllowed extends Error {}

// Raised before the insert, so an over-long title never reaches the database.
export class InvalidTicket extends Error {}

// One-active-run index refusing a second run on a ticket. Separate from NotAllowed
// because it is a conflict, not a permission problem, and the picker shows it as a state.
export class RunAlreadyActive extends Error {}

// Assigning to an agent whose profile is inactive. Separate from NotAllowed because
// this is a state of the agent, not a permission the caller lacks.
export class AgentInactive extends Error {}
