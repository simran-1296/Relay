// Resolves a GitHub token from the environment by name. The project row stores the name
// of the variable, never the token itself, so a database dump carries no credential.

export function githubToken(ref: string): string {
  const token = process.env[ref]
  if (!token) throw new Error(`${ref} is not set in the environment`)
  return token
}
