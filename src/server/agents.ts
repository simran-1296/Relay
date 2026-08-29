// The agents roster and forms to create and edit agent profiles.

import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'

import { NotAllowed } from '#/domain/errors.ts'
import { createAgent, updateAgent } from '#/domain/agent.ts'
import { getProjectForUser, listAgentsForProject } from '#/domain/project.ts'
import { requireSessionUser } from '#/server/current-user.ts'

export const listAgents = createServerFn()
  .validator((key: string) => key)
  .handler(async ({ data: key }) => {
    const user = await requireSessionUser()
    const project = await getProjectForUser(key, user.user_id)
    if (!project) {
      throw new NotAllowed(`user ${user.user_id} cannot reach ${key}`)
    }

    return listAgentsForProject(project.project_id)
  })

export const createAgentProfile = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      projectKey: string
      username: string
      displayName: string
      model: string
      instructions: string
      turnLimit: number
      tokenBudget: number
      isActive: boolean
    }) => data,
  )
  .handler(async ({ data }) => {
    const user = await requireSessionUser()
    try {
      await createAgent({
        projectKey: data.projectKey,
        userId: user.user_id,
        username: data.username,
        displayName: data.displayName,
        model: data.model,
        instructions: data.instructions,
        turnLimit: data.turnLimit,
        tokenBudget: data.tokenBudget,
        isActive: data.isActive,
      })
      return { error: null }
    } catch (err) {
      if (err instanceof NotAllowed) {
        setResponseStatus(403)
        return { error: 'Only a project lead can create agents.' }
      }
      if (
        err instanceof Error &&
        err.message.includes('duplicate key value violates unique constraint')
      ) {
        return { error: 'Username is already in use.' }
      }
      throw err
    }
  })

export const updateAgentProfile = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      projectKey: string
      agentId: number
      displayName: string
      model: string
      instructions: string
      turnLimit: number
      tokenBudget: number
      isActive: boolean
    }) => data,
  )
  .handler(async ({ data }) => {
    const user = await requireSessionUser()
    try {
      await updateAgent({
        projectKey: data.projectKey,
        userId: user.user_id,
        agentId: data.agentId,
        displayName: data.displayName,
        model: data.model,
        instructions: data.instructions,
        turnLimit: data.turnLimit,
        tokenBudget: data.tokenBudget,
        isActive: data.isActive,
      })
      return { error: null }
    } catch (err) {
      if (err instanceof NotAllowed) {
        setResponseStatus(403)
        return { error: 'Only a project lead can update agents.' }
      }
      throw err
    }
  })
