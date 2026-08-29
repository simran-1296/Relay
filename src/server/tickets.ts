// Ticket reads and edits. The project is resolved through the session's membership
// first, so a key alone is not enough to reach anyone's tickets.

import { createServerFn } from '@tanstack/react-start'
import { setResponseStatus } from '@tanstack/react-start/server'

import { addComment, listComments } from '#/domain/comment.ts'
import { InvalidTicket, NotAllowed, RunAlreadyActive } from '#/domain/errors.ts'
import { getProjectForUser, listProjectMembers } from '#/domain/project.ts'
import {
  activeRunForTicket,
  getRunProgress,
  latestRunForTicket,
} from '#/domain/run.ts'
import {
  assignTicket,
  createTicket,
  getTicketByNumber,
  listTickets,
  updateTicket,
} from '#/domain/ticket.ts'
import { requireSessionUser } from '#/server/current-user.ts'
import type { TicketPriority, TicketStatus } from '#/shared/values.ts'

// Membership is checked here instead of inside updateTicket because the worker and
// the webhook will call that function with no user at all.
async function findTicket(key: string, number: number) {
  const user = await requireSessionUser()
  const project = await getProjectForUser(key, user.user_id)
  if (!project) return null

  const ticket = await getTicketByNumber(project.project_id, number)
  return ticket ? { user, ticket } : null
}

// A ticket in a project you are not a member of is indistinguishable from one that does
// not exist, so neither the key nor the number can be probed from outside.
async function requireTicket(key: string, number: number) {
  const found = await findTicket(key, number)
  if (!found) throw new NotAllowed(`no ticket ${key}-${number} for this user`)
  return found
}

export const listBoardTickets = createServerFn()
  .validator((key: string) => key)
  .handler(async ({ data: key }) => {
    const user = await requireSessionUser()
    const project = await getProjectForUser(key, user.user_id)
    if (!project)
      throw new NotAllowed(`user ${user.user_id} cannot reach ${key}`)

    return listTickets(project.project_id)
  })

export const loadTicket = createServerFn()
  .validator((data: { key: string; number: number }) => data)
  .handler(async ({ data }) => {
    const found = await findTicket(data.key, data.number)
    if (!found) return null

    // The picker reads activeRun to disable itself, and the panel needs the terminal ones
    // too, which are the same row whenever a run is live.
    const latestRun = await latestRunForTicket(found.ticket.ticket_id)

    return {
      ticket: found.ticket,
      comments: await listComments(found.ticket.ticket_id),
      activeRun: await activeRunForTicket(found.ticket.ticket_id),
      latestRun,
      runProgress: latestRun ? await getRunProgress(latestRun.run_id) : null,
    }
  })

export const saveTicket = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      key: string
      number: number
      description?: string
      status?: TicketStatus
      priority?: TicketPriority
    }) => data,
  )
  .handler(async ({ data }) => {
    try {
      const { ticket } = await requireTicket(data.key, data.number)
      await updateTicket({
        ticketId: ticket.ticket_id,
        description: data.description,
        status: data.status,
        priority: data.priority,
      })
      return { error: null }
    } catch (err) {
      if (!(err instanceof NotAllowed)) throw err
      setResponseStatus(403)
      return { error: 'That ticket is not yours to change.' }
    }
  })

export const listMembers = createServerFn()
  .validator((key: string) => key)
  .handler(async ({ data: key }) => {
    const user = await requireSessionUser()
    const project = await getProjectForUser(key, user.user_id)
    if (!project)
      throw new NotAllowed(`user ${user.user_id} cannot reach ${key}`)

    return listProjectMembers(project.project_id)
  })

export const addTicket = createServerFn({ method: 'POST' })
  .validator(
    (data: {
      key: string
      title: string
      description: string
      status: TicketStatus
      priority: TicketPriority
      assigneeId: number | null
    }) => data,
  )
  .handler(async ({ data }) => {
    const user = await requireSessionUser()
    const project = await getProjectForUser(data.key, user.user_id)
    if (!project)
      throw new NotAllowed(`user ${user.user_id} cannot reach ${data.key}`)

    try {
      const ticket = await createTicket({
        projectId: project.project_id,
        title: data.title.trim(),
        description: data.description.trim() || undefined,
        status: data.status,
        priority: data.priority,
        creatorId: user.user_id,
        assigneeId: data.assigneeId ?? undefined,
      })
      return { number: ticket.number, error: null }
    } catch (err) {
      if (!(err instanceof InvalidTicket)) throw err
      setResponseStatus(400)
      return { number: null, error: 'Title must be 200 characters or fewer.' }
    }
  })

export const setAssignee = createServerFn({ method: 'POST' })
  .validator(
    (data: { key: string; number: number; assigneeId: number | null }) => data,
  )
  .handler(async ({ data }) => {
    try {
      const { ticket } = await requireTicket(data.key, data.number)
      // Returns as soon as the row is committed. The run is Queued and a worker
      // claims it, nothing here waits on a model call.
      await assignTicket(ticket.ticket_id, data.assigneeId)
      return { error: null }
    } catch (err) {
      // The picker is meant to be disabled while a run is active, so this is the
      // backstop for a stale page and not the path anyone should see.
      if (err instanceof RunAlreadyActive) {
        setResponseStatus(409)
        return { error: 'That ticket already has a run in progress.' }
      }
      if (!(err instanceof NotAllowed)) throw err
      setResponseStatus(403)
      return { error: 'That ticket is not yours to assign.' }
    }
  })

export const postComment = createServerFn({ method: 'POST' })
  .validator((data: { key: string; number: number; body: string }) => data)
  .handler(async ({ data }) => {
    try {
      const { user, ticket } = await requireTicket(data.key, data.number)
      await addComment({
        ticketId: ticket.ticket_id,
        authorId: user.user_id,
        body: data.body,
      })
      return { error: null }
    } catch (err) {
      if (!(err instanceof NotAllowed)) throw err
      setResponseStatus(403)
      return { error: 'That ticket is not yours to comment on.' }
    }
  })

export const changeTicketStatus = createServerFn({ method: 'POST' })
  .validator(
    (data: { key: string; number: number; status: TicketStatus }) => data,
  )
  .handler(async ({ data }) => {
    try {
      const { ticket } = await requireTicket(data.key, data.number)
      await updateTicket({
        ticketId: ticket.ticket_id,
        status: data.status,
      })
      return { error: null }
    } catch (err) {
      if (!(err instanceof NotAllowed)) throw err
      setResponseStatus(403)
      return { error: 'That ticket is not yours to change.' }
    }
  })
