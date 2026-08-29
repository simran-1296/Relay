import { createFileRoute, useLoaderData } from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'

import { saveProjectGithub, testProjectGithub } from '#/server/projects.ts'

export const Route = createFileRoute('/projects/$key/settings')({
  component: Settings,
})

function Settings() {
  const project = useLoaderData({ from: '/projects/$key' })
  const [saved, setSaved] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{
    ok: boolean
    message: string
  } | null>(null)
  const isLead = project.role === 'lead'

  async function handleTest() {
    setTesting(true)
    setTestResult(null)
    const result = await testProjectGithub({ data: project.key })
    setTestResult(result)
    setTesting(false)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSubmitting(true)

    await saveProjectGithub({
      data: {
        key: project.key,
        githubOwner: String(form.get('githubOwner')),
        githubRepo: String(form.get('githubRepo')),
        defaultBranch: String(form.get('defaultBranch')),
        githubTokenRef: String(form.get('githubTokenRef')),
      },
    })

    setSubmitting(false)
    setSaved(true)
  }

  return (
    <main className="px-6 py-8">
      <form onSubmit={handleSubmit} className="max-w-lg">
        <p className="mb-4 text-xs font-semibold tracking-wide text-neutral-500 uppercase">
          GitHub connection
        </p>

        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm">
            Owner
            <input
              name="githubOwner"
              defaultValue={project.github_owner ?? ''}
              disabled={!isLead}
              className="rounded border border-neutral-300 px-3 py-2 disabled:bg-neutral-100"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm">
            Repository
            <input
              name="githubRepo"
              defaultValue={project.github_repo ?? ''}
              disabled={!isLead}
              className="rounded border border-neutral-300 px-3 py-2 disabled:bg-neutral-100"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm">
            Default branch
            <input
              name="defaultBranch"
              defaultValue={project.default_branch ?? ''}
              placeholder="main"
              disabled={!isLead}
              className="rounded border border-neutral-300 px-3 py-2 disabled:bg-neutral-100"
            />
          </label>

          <label className="flex flex-col gap-1 text-sm">
            Token ref
            <input
              name="githubTokenRef"
              defaultValue={project.github_token_ref}
              disabled={!isLead}
              className="rounded border border-neutral-300 px-3 py-2 font-mono disabled:bg-neutral-100"
            />
            <span className="text-xs text-neutral-500">
              The name of an environment variable, resolved on the server at run
              time. No token is stored here.
            </span>
          </label>
        </div>

        {isLead ? (
          <div className="mt-6 flex items-center gap-3">
            <button
              type="submit"
              disabled={submitting}
              className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
            >
              {submitting ? 'Saving' : 'Save changes'}
            </button>
            {saved ? (
              <span className="text-sm text-neutral-600">Saved</span>
            ) : null}
          </div>
        ) : (
          <p className="mt-6 text-sm text-neutral-600">
            Only a project lead can change these.
          </p>
        )}
      </form>
    </main>
  )
}
