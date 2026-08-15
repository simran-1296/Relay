// A refusal, not a failure. The web layer maps this to 403, so a deliberate no is
// never reported as the system having broken.
export class NotAllowed extends Error {}

// CN5 refusing a second run on a ticket. Separate from NotAllowed because it is a
// conflict rather than a permission problem, and the picker shows it as a state.
export class RunAlreadyActive extends Error {}

// Validation error for invalid input. The web layer maps this to 400.
export class ValidationError extends Error {}
