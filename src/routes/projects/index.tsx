import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'

import { addProject, listProjects } from '#/server/projects.ts'

export const Route = createFileRoute('/projects/')({
  component: Projects,
  loader: () => listProjects(),
})

function Projects() {
  const projects = Route.useLoaderData()
  const router = useRouter()
  const [creating, setCreating] = useState(false)

  return (
    <main className="px-6 py-8">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-sm font-semibold tracking-wide text-neutral-500 uppercase">
          Projects
        </h1>
        <button
          onClick={() => setCreating(true)}
          className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white"
        >
          + New project
        </button>
      </div>

      {projects.length === 0 ? (
        <p className="text-sm text-neutral-600">
          No projects yet. Create one to connect a repository.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-200 border-y border-neutral-200">
          {projects.map((project) => (
            <li key={project.project_id}>
              <Link
                to="/projects/$key/settings"
                params={{ key: project.key }}
                className="flex items-center gap-4 py-3 text-sm hover:bg-neutral-50"
              >
                <span className="w-16 font-mono text-neutral-500">
                  {project.key}
                </span>
                <span className="flex-1 font-medium">{project.name}</span>
                <span className="flex-1 text-neutral-600">
                  {project.github_owner && project.github_repo
                    ? `${project.github_owner}/${project.github_repo}`
                    : 'No repository'}
                </span>
                <span className="text-neutral-600">
                  {project.open_tickets} open
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {creating ? (
        <NewProject
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false)
            router.invalidate()
          }}
        />
      ) : null}
    </main>
  )
}

function NewProject({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSubmitting(true)

    const result = await addProject({
      data: {
        name: String(form.get('name')),
        key: String(form.get('key')),
        githubOwner: String(form.get('githubOwner')),
        githubRepo: String(form.get('githubRepo')),
        defaultBranch: String(form.get('defaultBranch')),
        githubTokenRef: String(form.get('githubTokenRef')),
      },
    })

    setSubmitting(false)
    if (result.error) setError(result.error)
    else onCreated()
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-neutral-900/40 px-6">
      <div className="w-full max-w-md rounded bg-white shadow-lg">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <h2 className="text-sm font-semibold">New project</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="text-neutral-500"
          >
            x
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="flex flex-col gap-4 px-4 py-4">
            <label className="flex flex-col gap-1 text-sm">
              Name
              <input
                name="name"
                required
                className="rounded border border-neutral-300 px-3 py-2"
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              Key
              <input
                name="key"
                required
                maxLength={8}
                className="rounded border border-neutral-300 px-3 py-2 font-mono uppercase"
              />
              <span className="text-xs text-neutral-500">
                Tickets will read REL-1, REL-2. Cannot be changed afterwards.
              </span>
            </label>

            <p className="text-xs font-semibold tracking-wide text-neutral-500 uppercase">
              GitHub
            </p>

            <label className="flex flex-col gap-1 text-sm">
              Owner
              <input
                name="githubOwner"
                className="rounded border border-neutral-300 px-3 py-2"
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              Repository
              <input
                name="githubRepo"
                className="rounded border border-neutral-300 px-3 py-2"
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              Default branch
              <input
                name="defaultBranch"
                placeholder="main"
                className="rounded border border-neutral-300 px-3 py-2"
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              Token ref
              <input
                name="githubTokenRef"
                defaultValue="GITHUB_TOKEN"
                className="rounded border border-neutral-300 px-3 py-2 font-mono"
              />
              <span className="text-xs text-neutral-500">
                The name of an environment variable, resolved on the server. Not
                the token itself.
              </span>
            </label>

            {error ? <p className="text-sm text-red-600">{error}</p> : null}
          </div>

          <div className="flex justify-end gap-2 border-t border-neutral-200 px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-sm"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
            >
              {submitting ? 'Creating' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
