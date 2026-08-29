// REL-23: Test the GitHub connection from project settings.
// Checks a repository is reachable with the stored token.
// Read-only: repos.get proves access without touching anything.

import { Octokit } from '@octokit/rest'
import type { RepoTarget } from '#/github/git.ts'

export interface ConnectionCheck {
  ok: boolean
  message: string
}

export async function checkGithubConnection(
  target: Pick<RepoTarget, 'owner' | 'repo' | 'token'>,
): Promise<ConnectionCheck> {
  const octokit = new Octokit({ auth: target.token })
  try {
    const { data } = await octokit.repos.get({
      owner: target.owner,
      repo: target.repo,
    })
    return {
      ok: true,
      message: `Connected to ${data.full_name}${data.private ? ' (private)' : ''}.`,
    }
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'status' in err
        ? Number((err as { status: unknown }).status)
        : null
    if (status === 401) return { ok: false, message: 'The stored token was rejected.' }
    if (status === 404)
      return {
        ok: false,
        message: `${target.owner}/${target.repo} was not found, or the token cannot see it.`,
      }
    const detail = err instanceof Error ? err.message : String(err)
    return { ok: false, message: `GitHub connection failed: ${detail}` }
  }
}
