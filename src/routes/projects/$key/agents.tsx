import { Link, createFileRoute } from '@tanstack/react-router'

import AssigneeChip from '#/components/AssigneeChip.tsx'
import { listAgents } from '#/server/agents.ts'

export const Route = createFileRoute('/projects/$key/agents')({
  component: Agents,
  loader: async ({ params }) => listAgents({ data: params.key }),
})

function Agents() {
  const agents = Route.useLoaderData()
  const { key } = Route.useParams()

  return (
    <main className="px-6 py-6">
      <h1 className="text-xl font-semibold">Agents</h1>

      <table className="mt-6 w-full max-w-3xl text-sm">
        <thead>
          <tr className="text-left text-xs tracking-wide text-neutral-500 uppercase">
            <th className="pb-2 font-semibold">Name</th>
            <th className="pb-2 font-semibold">Model</th>
            <th className="pb-2 font-semibold">Status</th>
            <th className="pb-2 font-semibold">Last run</th>
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => (
            <tr key={agent.user_id} className="border-t border-neutral-200">
              <td className="py-2">
                <span className="flex items-center gap-2">
                  <AssigneeChip userType="agent" />
                  {agent.display_name}
                </span>
              </td>
              <td className="py-2 font-mono text-xs text-neutral-600">
                {agent.model_name}
              </td>
              {/* Running is a run anywhere in the project instead of on a single ticket. */}
              <td className="py-2">
                {!agent.is_active
                  ? 'Inactive'
                  : agent.active_run_id
                    ? 'Running'
                    : 'Idle'}
              </td>
              <td className="py-2 text-neutral-600">
                {agent.last_run_id && agent.last_ticket_number ? (
                  <Link
                    to="/projects/$key/runs/$runId"
                    params={{ key, runId: String(agent.last_run_id) }}
                    className="underline"
                  >
                    {key}-{agent.last_ticket_number}
                    {agent.last_run_at
                      ? `  ${new Date(agent.last_run_at).toLocaleDateString('en-GB')}`
                      : ''}
                  </Link>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="mt-6 max-w-3xl text-sm text-neutral-500">
        An agent is a user account. It has no password and cannot log in. It
        acts only through the run pipeline.
      </p>
    </main>
  )
}
