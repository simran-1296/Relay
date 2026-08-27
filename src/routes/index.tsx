import { createFileRoute, redirect } from '@tanstack/react-router'

// Root sends people at the projects list, and that sends
// them on to login if they are not signed in.
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    throw redirect({ to: '/projects' })
  },
})
