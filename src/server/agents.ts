// The agents roster. Read-only: profiles are created by the seed script, and the form
// that would create them is agent backlog instead of hand-built work.

import { createServerFn } from '@tanstack/react-start'

import { NotAllowed } from '#/domain/errors.ts'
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
