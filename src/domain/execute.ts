// Takes a queued run through to a pull request. Called synchronously by the web process
// for now, and by the worker once one exists. Nothing here knows which is calling.

import { AnthropicClient } from '#/agent/anthropic.ts'
import { runAgent } from '#/agent/loop.ts'
import { buildSystemPrompt, ending } from '#/agent/preamble.ts'
import { costOf, ratesFor } from '#/agent/pricing.ts'
import { query, queryOne } from '#/db/pool.ts'
import { addComment } from '#/domain/comment.ts'
import {
  appendRunEvent,
  reviewTargetFor,
  runBillingUsage,
} from '#/domain/run.ts'
import {
  branchName,
  cloneRepo,
  commitAll,
  createBranch,
  pushBranch,
} from '#/github/git.ts'
import {
  fetchPullRequestDiff,
  openPullRequest,
  postPullRequestComment,
} from '#/github/pull-request.ts'
import { SandboxError, startSandbox } from '#/sandbox/container.ts'
import type { Sandbox } from '#/sandbox/container.ts'
import { requiredEnv } from '#/shared/env.ts'
import type { RunTrigger } from '#/shared/values.ts'

interface RunContext {
  run_id: number
  ticket_id: number
  agent_id: number
  trigger: RunTrigger
  agent_name: string
  model_name: string
  system_prompt: string
  max_turns: number
  token_budget: number
  project_key: string
  ticket_number: number
  title: string
  description: string | null
  github_owner: string
  github_repo: string
  default_branch: string
  github_token_ref: string
}

// One query rather than five, because every field is needed before anything starts and a
// run that is missing its repository should fail before it clones anything.
async function context(runId: number): Promise<RunContext> {
  return queryOne<RunContext>(
    `SELECT r.run_id, r.ticket_id, r.agent_id, r."trigger",
            u.display_name AS agent_name,
            p.model_name, p.system_prompt, p.max_turns, p.token_budget,
            pr.key AS project_key, pr.github_owner, pr.github_repo,
            pr.default_branch, pr.github_token_ref,
            t.number AS ticket_number, t.title, t.description
     FROM agent_run r
     JOIN "user" u ON u.user_id = r.agent_id
     JOIN agent_profile p ON p.user_id = r.agent_id
     JOIN ticket t ON t.ticket_id = r.ticket_id
     JOIN project pr ON pr.project_id = t.project_id
     WHERE r.run_id = $1`,
    [runId],
  )
}

// The agent is told to end with this line. Taking the subject from the agent rather than
// generating one keeps the commit its own work, which is the attribution the log carries.
function commitSubject(finalText: string, ticketKey: string): string {
  const line = finalText
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.startsWith('COMMIT:'))
  const subject = line?.slice('COMMIT:'.length).trim()
  return subject || `chore: changes for ${ticketKey}`
}

export async function executeRun(runId: number): Promise<void> {
  const ctx = await context(runId)
  const ticketKey = `${ctx.project_key}-${ctx.ticket_number}`
  const target = {
    owner: ctx.github_owner,
    repo: ctx.github_repo,
    defaultBranch: ctx.default_branch,
    token: requiredEnv(ctx.github_token_ref),
  }
  const event = (type: 'status_change' | 'error', payload: unknown) =>
    appendRunEvent({ runId, eventType: type, payload })

  // One statement, because being alive and being asked to stop are both facts about this
  // instant and the reaper reads the first of them.
  const beat = async () => {
    const [row] = await query<{ cancel_requested_at: Date | null }>(
      'UPDATE agent_run SET heartbeat_at = now() WHERE run_id = $1 RETURNING cancel_requested_at',
      [runId],
    )
    return { cancelled: row?.cancel_requested_at != null }
  }

  let sandbox: Sandbox | null = null
  try {
    // Already Running: claiming the row is what set it, and doing it here as well would
    // mean a run could be executing before anything had claimed it.
    await event('status_change', { to: 'Running' })
    await addComment({
      ticketId: ctx.ticket_id,
      authorId: ctx.agent_id,
      body: `Starting run ${runId} on ${ctx.github_owner}/${ctx.github_repo}.`,
    })

    // Before anything is spent. A model with no published rate would otherwise finish its
    // run and then be unable to say what it cost.
    const rates = ratesFor(ctx.model_name)

    // A review run reads one diff and changes nothing. It is the same pipeline: same
    // claim, same sandbox, same guardrails, same event log. What differs is what it is
    // given, and that it commits nothing at the end.
    const review = ctx.trigger === 'review'
    const reviewed = review ? await reviewTargetFor(ctx.ticket_id) : null
    if (review && !reviewed?.pr_number) {
      throw new Error(`ticket ${ctx.ticket_id} has no pull request to review`)
    }
    const diff =
      reviewed?.pr_number == null
        ? ''
        : await fetchPullRequestDiff(target, reviewed.pr_number)

    // Started inside the try, so a machine with no Docker daemon fails the run with a
    // reason on the row instead of leaving it Running for the reaper to find.
    sandbox = await startSandbox(runId, target)

    // The reviewer clones the branch under review, so what its tools read is what the
    // diff proposes. A writer clones the default branch and cuts a new one.
    const branch =
      reviewed?.branch_name ??
      branchName(ctx.project_key, ctx.ticket_number, ctx.title)
    const baseSha = await cloneRepo(sandbox, target, branch)
    if (!review) await createBranch(sandbox.git, branch)

    // From here until the push the container holds no network at all, so every moment at
    // which the agent acts is a moment nothing is reachable from inside it.
    await sandbox.detachNetwork()
    await sandbox.assertOffline()

    await query(
      'UPDATE agent_run SET base_sha = $2, branch_name = $3 WHERE run_id = $1',
      [runId, baseSha, branch],
    )

    const prompt = buildSystemPrompt({
      agentSystemPrompt: ctx.system_prompt,
      repo: `${ctx.github_owner}/${ctx.github_repo}`,
      branch,
      kind: review ? 'review' : 'write',
    })

    const ticketText =
      `${ticketKey}: ${ctx.title}\n\n${ctx.description ?? ''}`.trim()

    const result = await runAgent({
      client: new AnthropicClient(requiredEnv('ANTHROPIC_API_KEY')),
      model: ctx.model_name,
      systemPrompt: prompt.stable,
      systemPerRun: prompt.perRun,
      task: review ? `${ticketText}\n\n## The diff\n\n${diff}` : ticketText,
      runTool: sandbox.runTool,
      atTurnBoundary: beat,
      maxTurns: ctx.max_turns,
      tokenBudget: ctx.token_budget,
      onEvent: async (e) => {
        await appendRunEvent({ runId, eventType: e.type, payload: e.payload })
      },
    })

    // The last turn is the longest gap with nothing recorded, and the push and the pull
    // request follow it, so the run says it is alive once more before that tail begins.
    await beat()

    // A cancelled run stops where it stopped: nothing is committed and no pull request
    // opens, because a person asked it to stop and a pull request arriving afterwards
    // would be a surprise.
    // TODO: the files it wrote go with the container. pushing the branch without opening
    // a pull request would keep them, but nothing would show it until the run screens
    const cancelled = result.outcome === 'Cancelled'

    const committed =
      cancelled || review
        ? false
        : await commitAll(
            sandbox.git,
            commitSubject(result.finalText, ticketKey),
            {
              name: ctx.agent_name,
              email: `${ctx.agent_name.toLowerCase()}@relay.local`,
            },
          )

    // The loop only knows the model stopped talking. Whether the ticket was done is
    // something only the agent can say, and a run that wrote nothing did not do it
    // whatever it says. A run that cannot state its own outcome is not counted as one:
    // that is a distinct value rather than a silent pass, so it stays visible.
    const said = ending(result.finalText)
    const agentReason =
      said === 'blocked'
        ? 'agent_blocked'
        : said === 'unmarked'
          ? 'no_completion_marker'
          : !committed && !review
            ? 'agent_blocked'
            : null

    const outcome =
      result.outcome === 'Succeeded' && agentReason ? 'Failed' : result.outcome

    // A reason belongs only on a Failed row, which the CHECK constraint also says. Without
    // this a cancelled run would carry no_completion_marker and be refused by the database.
    const failureReason =
      outcome === 'Failed' ? (result.failureReason ?? agentReason) : null

    let pullRequest = null
    if (committed) {
      await sandbox.attachNetwork()
      await pushBranch(sandbox.git, branch)
      await sandbox.detachNetwork()
      pullRequest = await openPullRequest({
        target,
        branch,
        title: `${ticketKey} ${ctx.title}`,
        body: `${result.finalText}\n\nOpened by ${ctx.agent_name} on run ${runId}.`,
      })
    }

    // Summed from the turn events rather than from result.usage, which holds the largest
    // single prompt because that is what the budget weighs.
    const billed = await runBillingUsage(runId)

    await query(
      `UPDATE agent_run
       SET status = $2, failure_reason = $3, error_summary = $4, finished_at = now(),
           input_tokens = $5, output_tokens = $6,
           cache_read_input_tokens = $7, cache_creation_input_tokens = $8,
           pr_number = $9, pr_url = $10, pr_state = $11, cost_estimate = $12
       WHERE run_id = $1 AND status = 'Running'`,
      [
        runId,
        outcome,
        // A guardrail reason from the loop wins: budget_exceeded describes why the run
        // stopped, and what the agent then said about it is the softer fact.
        failureReason,
        result.detail ??
          (failureReason
            ? `${said}, ${committed ? 'files changed' : 'no files changed'}`
            : null),
        result.usage.input_tokens,
        result.usage.output_tokens,
        result.usage.cache_read_input_tokens,
        result.usage.cache_creation_input_tokens,
        pullRequest?.number ?? null,
        pullRequest?.url ?? null,
        pullRequest ? 'Open' : null,
        costOf(rates, billed),
      ],
    )
    await event('status_change', { to: outcome, said, committed })

    // The review goes where the work is, not only where the run is. Nothing acts on it:
    // the writer never sees it, no state moves, and the human decides what it is worth.
    const reviewUrl =
      review && outcome === 'Succeeded' && reviewed?.pr_number
        ? await postPullRequestComment(
            target,
            reviewed.pr_number,
            `${result.finalText}\n\nReviewed by ${ctx.agent_name} on run ${runId}.`,
          )
        : null

    const tail = pullRequest
      ? `Pull request: ${pullRequest.url}`
      : reviewUrl
        ? `Review posted: ${reviewUrl}`
        : cancelled
          ? 'Cancelled before it finished, so no pull request was opened.'
          : review
            ? 'The review was not posted.'
            : 'No files changed, so no pull request was opened.'

    // The event log is the dataset; this is the half a person reads on the ticket.
    await addComment({
      ticketId: ctx.ticket_id,
      authorId: ctx.agent_id,
      body: `${result.finalText}\n\n${tail}`,
    })
  } catch (err) {
    // A run that threw is Failed with a reason, never left Running. Nothing retries it.
    // TODO: only covers a throw. kill the process mid-run and the row stays Running,
    // and CN5 then refuses every later run on that ticket. needs the heartbeat reaper
    const summary = err instanceof Error ? err.message : String(err)
    await event('error', { message: summary })
    await query(
      `UPDATE agent_run
       SET status = 'Failed', failure_reason = $3, error_summary = $2,
           finished_at = now()
       WHERE run_id = $1 AND status = 'Running'`,
      [
        runId,
        summary,
        err instanceof SandboxError ? 'sandbox_error' : 'github_error',
      ],
    )
    throw err
  } finally {
    try {
      await sandbox?.destroy()
    } catch {
      // Throwing here would replace whatever the run actually failed on. A container that
      // outlives its run is what the janitor is for.
    }
  }
}
