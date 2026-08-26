# Server functions

Written for this repository rather than copied from the framework's documentation, so it
describes what the code here actually does. Working examples are in `src/server/`.

A server function is a function that only ever runs on the server. The browser calls it
like an ordinary async function and the framework does the request for you. Anything it
closes over stays on the server, which is why database access and session handling live
inside one and never in a component.

## The shape

```ts
import { createServerFn } from '@tanstack/react-start'

export const listProjects = createServerFn().handler(async () => {
  const user = await requireSessionUser()
  return listProjectsForUser(user.user_id)
})
```

Call it from a component or a route loader with `await listProjects()`.

## Taking arguments

Arguments go through a validator first, and the handler receives them as `data`:

```ts
export const loadTicket = createServerFn()
  .validator((data: { key: string; number: number }) => data)
  .handler(async ({ data }) => {
    return getTicketByNumber(data.key, data.number)
  })
```

Call it as `loadTicket({ data: { key: 'REL', number: 9 } })`. The `data` wrapper is
required and is easy to forget.

## Writes

A function that changes anything declares its method:

```ts
export const saveTicket = createServerFn({ method: 'POST' })
  .validator((data: { key: string; status: TicketStatus }) => data)
  .handler(async ({ data }) => { ... })
```

## Two rules this codebase holds to

**Resolve the session inside the function, never take a user id from the browser.**
Every function in `src/server/` calls `requireSessionUser()` itself. A user id passed in as
an argument is a claim the browser made about itself.

**Return rows, not classes.** Whatever a server function returns is serialised to reach the
browser, so it has to be plain data. Dates survive. A `jsonb` column typed as `unknown`
does not, and the compiler will refuse it: summarise it into a string on the server first.
`src/server/runs.ts` does that for run events.

## Where to look

|                              |                                                        |
| ---------------------------- | ------------------------------------------------------ |
| `src/server/tickets.ts`      | Reads, writes, and the membership check pattern        |
| `src/server/runs.ts`         | Guarding by project, and summarising a `jsonb` payload |
| `src/server/current-user.ts` | `requireSessionUser`                                   |
