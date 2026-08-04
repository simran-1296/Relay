// A refusal, not a failure. The web layer maps this to 403, so a deliberate no is
// never reported as the system having broken.
export class NotAllowed extends Error {}
