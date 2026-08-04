import { createFileRoute, redirect } from '@tanstack/react-router'

// Relay has no marketing page. The root sends people at the projects list, which sends
// them on to login if they are not signed in.
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    throw redirect({ to: '/projects' })
  },
})
