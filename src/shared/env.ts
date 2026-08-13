// Resolves a required environment variable by name. Credentials are referenced by the
// name of their variable and never stored, so a database dump carries no secret.

export function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set in the environment`)
  return value
}
