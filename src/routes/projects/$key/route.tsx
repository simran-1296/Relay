import { Outlet, createFileRoute, notFound } from '@tanstack/react-router'

import { loadProject } from '#/server/projects.ts'

// The key is resolved once here rather than in each page, so two screens cannot
// disagree about whether a project exists.
export const Route = createFileRoute('/projects/$key')({
  component: ProjectLayout,
  loader: async ({ params }) => {
    const project = await loadProject({ data: params.key })
    // A project the viewer has no membership on reads the same as one that is not
    // there, so the set of keys cannot be probed from outside.
    if (!project) throw notFound()
    return project
  },
})

function ProjectLayout() {
  const project = Route.useLoaderData()

  return (
    <>
      <div className="border-b border-neutral-200 px-6 pt-4">
        <p className="text-sm text-neutral-600">
          <span className="font-mono">{project.key}</span> {project.name}
        </p>
        {/* Board and Agents belong in this bar too, and appear as those screens land. */}
        <nav className="mt-3 pb-2 text-sm font-medium">Settings</nav>
      </div>

      <Outlet />
    </>
  )
}
