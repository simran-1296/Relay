// Pull request creation through the REST API. Creating one twice for the same branch
// returns the existing pull request rather than failing or opening a duplicate.

import { Octokit } from '@octokit/rest'
import type { RepoTarget } from '#/github/git.ts'

export interface PullRequest {
  number: number
  url: string
  // False when an open pull request for the branch already existed. The worker records
  // this so a retried finish step is distinguishable from a first one in the run log.
  created: boolean
}

export interface OpenPullRequestInput {
  target: RepoTarget
  branch: string
  title: string
  body: string
}

export async function openPullRequest(
  input: OpenPullRequestInput,
): Promise<PullRequest> {
  const octokit = new Octokit({ auth: input.target.token })
  const { owner, repo, defaultBranch } = input.target

  // Checked before creating rather than catching the 422, because a 422 also covers a
  // branch with no commits and the two need different handling.
  const existing = await octokit.pulls.list({
    owner,
    repo,
    state: 'open',
    head: `${owner}:${input.branch}`,
  })
  const open = existing.data[0]
  if (open) {
    return { number: open.number, url: open.html_url, created: false }
  }

  const created = await octokit.pulls.create({
    owner,
    repo,
    head: input.branch,
    base: defaultBranch,
    title: input.title,
    body: input.body,
  })
  return {
    number: created.data.number,
    url: created.data.html_url,
    created: true,
  }
}
