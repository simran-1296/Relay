// Ticket reads for the board. The project is resolved through the session's membership
// first, so a key alone is not enough to see anyone's tickets.

import { createServerFn } from '@tanstack/react-start'

import { NotAllowed } from '#/domain/errors.ts'
import { getProjectForUser } from '#/domain/project.ts'
import { listTickets } from '#/domain/ticket.ts'
import { requireSessionUser } from '#/server/current-user.ts'

export const listBoardTickets = createServerFn()
  .validator((key: string) => key)
  .handler(async ({ data: key }) => {
    const user = await requireSessionUser()
    const project = await getProjectForUser(key, user.user_id)
    if (!project)
      throw new NotAllowed(`user ${user.user_id} cannot reach ${key}`)

    return listTickets(project.project_id)
  })
