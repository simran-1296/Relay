// Server functions for the project screens. Each function resolves the session itself
// instead of trusting a user id from the browser.

import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'

import { NotAllowed } from '#/domain/errors.ts'
import {
  createProject,
  getProjectForUser,
  listProjectsForUser,
  updateProjectGithub,
} from '#/domain/project.ts'
import { checkGithubConnection } from '#/github/connection.ts'
import { requireSessionUser } from '#/server/current-user.ts'
import { requiredEnv } from '#/shared/env.ts'

export const listProjects = createServerFn().handler(async () => {
  const user = await requireSessionUser()
  return listProjectsForUser(user.user_id)
})

export const loadProject = createServerFn()
  .validator((key: string) => key)
  .handler(async ({ data: key }) => {
    const user = await requireSessionUser()
    return getProjectForUser(key, user.user_id)
  })

export const addProject = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      name: string
      key: string
      githubOwner: string
      githubRepo: string
      defaultBranch: string
      githubTokenRef: string
    }) => data,
  )
  .handler(async ({ data }) => {
    const user = await requireSessionUser()
    try {
      const project = await createProject({
        name: data.name.trim(),
        key: data.key,
        githubOwner: data.githubOwner.trim() || undefined,
        githubRepo: data.githubRepo.trim() || undefined,
        defaultBranch: data.defaultBranch.trim() || undefined,
        githubTokenRef: data.githubTokenRef.trim() || undefined,
        createdBy: user.user_id,
      })
      return { key: project.key, error: null }
    } catch {
      // The only constraint someone can trip from this form is the unique key, and
      // unlike an account name there is nothing to be learned from saying so.
      return {
        key: null,
        error: `Project key ${data.key.trim().toUpperCase()} is already in use.`,
      }
    }
  })

export const saveProjectGithub = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      key: string
      githubOwner: string
      githubRepo: string
      defaultBranch: string
      githubTokenRef: string
    }) => data,
  )
  .handler(async ({ data }) => {
    const user = await requireSessionUser()
    try {
      await updateProjectGithub({
        key: data.key,
        userId: user.user_id,
        githubOwner: data.githubOwner.trim() || null,
        githubRepo: data.githubRepo.trim() || null,
        defaultBranch: data.defaultBranch.trim() || null,
        githubTokenRef: data.githubTokenRef.trim() || 'GITHUB_TOKEN',
      })
      return { error: null }
    } catch (err) {
      if (!(err instanceof NotAllowed)) throw err
      setResponseStatus(403)
      return { error: 'Only a project lead can change these.' }
    }
  })

export const testProjectGithub = createServerFn()
  .validator((key: string) => key)
  .handler(async ({ data: key }) => {
    const user = await requireSessionUser()
    const project = await getProjectForUser(key, user.user_id)
    if (!project) throw new NotAllowed(`user ${user.user_id} cannot reach project ${key}`)

    if (!project.github_owner || !project.github_repo) {
      return { ok: false, message: 'Set an owner and repository before testing.' }
    }

    let token: string
    try {
      token = requiredEnv(project.github_token_ref)
    } catch {
      return {
        ok: false,
        message: `The ${project.github_token_ref} environment variable is not set.`,
      }
    }

    return checkGithubConnection({
      owner: project.github_owner,
      repo: project.github_repo,
      token,
    })
  })
