// Server functions for the project screens. Each function resolves the session itself
// instead of trusting a user id from the browser.

import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'

import { InvalidProject, NotAllowed } from '#/domain/errors.ts'
import {
  createProject,
  getProjectForUser,
  listProjectsForUser,
  updateProjectDescription,
  updateProjectGithub,
} from '#/domain/project.ts'
import { requireSessionUser } from '#/server/current-user.ts'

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
      description?: string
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
        description: data.description?.trim() || undefined,
        githubOwner: data.githubOwner.trim() || undefined,
        githubRepo: data.githubRepo.trim() || undefined,
        defaultBranch: data.defaultBranch.trim() || undefined,
        githubTokenRef: data.githubTokenRef.trim() || undefined,
        createdBy: user.user_id,
      })
      return { key: project.key, error: null }
    } catch (err) {
      if (err instanceof InvalidProject) {
        setResponseStatus(400)
        return {
          key: null,
          error: 'Description must be 500 characters or fewer.',
        }
      }
      // The only other constraint someone can trip from this form is the unique key, and
      // unlike an account name there is nothing to be learned from saying so.
      return {
        key: null,
        error: `Project key ${data.key.trim().toUpperCase()} is already in use.`,
      }
    }
  })

export const saveProjectDescription = createServerFn({ method: 'POST' })
  .validator((data: { key: string; description: string }) => data)
  .handler(async ({ data }) => {
    const user = await requireSessionUser()
    try {
      await updateProjectDescription({
        key: data.key,
        userId: user.user_id,
        description: data.description.trim() || null,
      })
      return { error: null }
    } catch (err) {
      if (err instanceof InvalidProject) {
        setResponseStatus(400)
        return { error: 'Description must be 500 characters or fewer.' }
      }
      if (!(err instanceof NotAllowed)) throw err
      setResponseStatus(403)
      return { error: 'Only a project lead can change these.' }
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
