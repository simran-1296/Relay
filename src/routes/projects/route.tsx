import {
  Link,
  Outlet,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'

import { getSessionUser, logOut } from '#/server/auth.ts'
import { RelayMark } from '#/components/RelayMark.tsx'

// Guarding here rather than on each page means a new screen under /projects is signed
// in by default, instead of being exposed by someone forgetting to add a guard.
export const Route = createFileRoute('/projects')({
  component: ProjectsLayout,
  beforeLoad: async () => {
    const user = await getSessionUser()
    if (!user) throw redirect({ to: '/login' })
    return { user }
  },
})

function ProjectsLayout() {
  const { user } = Route.useRouteContext()
  const router = useRouter()

  async function handleLogOut() {
    await logOut()
    router.navigate({ to: '/login' })
  }

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-neutral-200 px-6 py-3">
        <Link to="/projects" className="flex items-center gap-2 font-semibold">
          <RelayMark />
          Relay
        </Link>
        <div className="flex items-center gap-4 text-sm">
          <span className="text-neutral-600">{user.display_name}</span>
          <button onClick={handleLogOut} className="underline">
            Log out
          </button>
        </div>
      </header>

      <Outlet />
    </div>
  )
}
