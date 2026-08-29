// REL-24: Create and edit agent profiles.
// Form to create a new agent or edit an existing one.
// Supports all fields: display name, model, instructions, turn limit, token budget, active toggle.

import { useState } from 'react'
import type { FormEvent } from 'react'

import {
  createAgentProfile,
  updateAgentProfile,
} from '#/server/agents.ts'
import type { ProjectAgent } from '#/domain/project.ts'

export default function AgentForm({
  projectKey,
  agent,
  onClose,
  onSaved,
}: {
  projectKey: string
  agent?: ProjectAgent
  onClose: () => void
  onSaved: () => void
}) {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isEdit = !!agent

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSubmitting(true)
    setError(null)

    try {
      const result = isEdit
        ? await updateAgentProfile({
            data: {
              projectKey,
              agentId: agent.user_id,
              displayName: String(form.get('displayName')),
              model: String(form.get('model')),
              instructions: String(form.get('instructions')),
              turnLimit: Number(form.get('turnLimit')),
              tokenBudget: Number(form.get('tokenBudget')),
              isActive: form.get('isActive') === 'on',
            },
          })
        : await createAgentProfile({
            data: {
              projectKey,
              username: String(form.get('username')),
              displayName: String(form.get('displayName')),
              model: String(form.get('model')),
              instructions: String(form.get('instructions')),
              turnLimit: Number(form.get('turnLimit')),
              tokenBudget: Number(form.get('tokenBudget')),
              isActive: form.get('isActive') === 'on',
            },
          })

      setSubmitting(false)
      if (result.error) {
        setError(result.error)
        return
      }
      onSaved()
    } catch (err) {
      setSubmitting(false)
      setError(
        err instanceof Error ? err.message : 'An unexpected error occurred',
      )
    }
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-neutral-900/40 px-6">
      <div className="w-full max-w-lg rounded bg-white shadow-lg">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <h2 className="text-sm font-semibold">
            {isEdit ? 'Edit agent' : 'Create agent'}
          </h2>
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
            {!isEdit && (
              <label className="flex flex-col gap-1 text-sm">
                Username
                <input
                  name="username"
                  type="text"
                  placeholder="e.g., claude-agent"
                  className="rounded border border-neutral-300 px-3 py-2"
                  required
                />
              </label>
            )}

            <label className="flex flex-col gap-1 text-sm">
              Display name
              <input
                name="displayName"
                type="text"
                defaultValue={agent?.display_name ?? ''}
                placeholder="e.g., Claude Agent"
                className="rounded border border-neutral-300 px-3 py-2"
                required
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              Model
              <input
                name="model"
                type="text"
                defaultValue={agent?.model_name ?? ''}
                placeholder="e.g., claude-sonnet-5"
                className="rounded border border-neutral-300 px-3 py-2"
                required
              />
            </label>

            <label className="flex flex-col gap-1 text-sm">
              Instructions
              <textarea
                name="instructions"
                rows={4}
                defaultValue={agent?.system_prompt ?? ''}
                placeholder="System prompt for the agent"
                className="rounded border border-neutral-300 px-3 py-2"
                required
              />
            </label>

            {error ? <p className="text-sm text-red-600">{error}</p> : null}

            <div className="flex gap-4">
              <label className="flex flex-1 flex-col gap-1 text-sm">
                Turn limit
                <input
                  name="turnLimit"
                  type="number"
                  min="1"
                  defaultValue={agent?.max_turns ?? 20}
                  className="rounded border border-neutral-300 px-3 py-2"
                  required
                />
              </label>

              <label className="flex flex-1 flex-col gap-1 text-sm">
                Token budget
                <input
                  name="tokenBudget"
                  type="number"
                  min="1"
                  defaultValue={agent?.token_budget ?? 30000}
                  className="rounded border border-neutral-300 px-3 py-2"
                  required
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                name="isActive"
                type="checkbox"
                defaultChecked={agent?.is_active ?? true}
                className="rounded border border-neutral-300"
              />
              Active
            </label>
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
              {submitting ? 'Saving' : isEdit ? 'Update' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
