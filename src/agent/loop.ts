// One conversation per run, bounded by the turn and token caps on the agent's profile.
// Every exit names a reason. There is no path out of here that ends without one.

import type {
  ConversationMessage,
  ModelClient,
  ToolResult,
  Usage,
} from '#/agent/client.ts'
import { toolDefinitions } from '#/agent/tools.ts'
import type { EventType, FailureReason } from '#/shared/values.ts'

export interface RunAgentInput {
  client: ModelClient
  model: string
  systemPrompt: string
  // Split from systemPrompt only so the adapter can cache the half that never changes.
  systemPerRun: string
  task: string
  // Where the tools actually run. In a run that is the sandbox container; in the tests it
  // is a temporary directory, which is the only reason the loop can be tested at all.
  runTool: (
    name: string,
    input: unknown,
  ) => Promise<{ content: string; isError: boolean }>
  // Called at each turn boundary, before the model is asked again. Records that the run is
  // alive and says whether a stop has been requested, in one round trip rather than two
  // because both are answers about the same instant.
  atTurnBoundary?: () => Promise<{ cancelled: boolean }>
  maxTurns: number
  tokenBudget: number
  // CN3 lives here. The loop knows what happened and the database is somewhere else, so
  // it hands each step to a caller that decides where it goes. Awaited, because an event
  // written after the run finished would be out of order in the log the evaluation reads.
  onEvent?: (event: { type: EventType; payload: unknown }) => Promise<void>
}

export interface AgentResult {
  outcome: 'Succeeded' | 'Failed' | 'Cancelled'
  failureReason: FailureReason | null
  // Populated when the model stops for a reason the loop does not recognise, so the
  // literal string survives into the run record instead of being flattened.
  detail: string | null
  turns: number
  usage: Usage
  finalText: string
}

const EMPTY_USAGE: Usage = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
}

// Every turn re-sends the whole conversation, so a turn's input_tokens already contains
// every earlier turn's. Summing them charges the same tokens once per remaining turn and
// grows with the square of the turn count. The running maximum is the sum of the per-turn
// increases, which is what the conversation actually holds.
// The billing figure is the cumulative one and is not this. Recover it by summing the
// turn events for a run, which are append-only and keep each turn's raw usage.
function add(total: Usage, turn: Usage): Usage {
  return {
    input_tokens: Math.max(total.input_tokens, turn.input_tokens),
    output_tokens: total.output_tokens + turn.output_tokens,
    cache_read_input_tokens:
      total.cache_read_input_tokens + turn.cache_read_input_tokens,
    cache_creation_input_tokens:
      total.cache_creation_input_tokens + turn.cache_creation_input_tokens,
  }
}

// Takes one turn, not the accumulated total. A turn's input already contains every earlier
// completion, so adding the summed output to it would count all but the last one twice.
// Cache reads and writes are excluded on purpose. The budget is a spend guard, and a
// cache read is billed at a fraction of a fresh input token.
function billable(turn: Usage): number {
  return turn.input_tokens + turn.output_tokens
}

export async function runAgent(input: RunAgentInput): Promise<AgentResult> {
  const messages: ConversationMessage[] = [{ role: 'user', text: input.task }]
  const tools = toolDefinitions()

  let usage = EMPTY_USAGE
  let turns = 0
  let finalText = ''

  const done = (
    outcome: AgentResult['outcome'],
    failureReason: FailureReason | null,
    detail: string | null = null,
  ): AgentResult => ({
    outcome,
    failureReason,
    detail,
    turns,
    usage,
    finalText,
  })

  const emit = async (event: { type: EventType; payload: unknown }) => {
    if (input.onEvent) await input.onEvent(event)
  }

  for (;;) {
    if (turns >= input.maxTurns) return done('Failed', 'max_turns')

    // Cooperative, so the run stops between turns rather than mid-call: the model is never
    // abandoned halfway and the event log always ends on a turn boundary.
    if (input.atTurnBoundary && (await input.atTurnBoundary()).cancelled) {
      return done('Cancelled', null)
    }

    const response = await input.client.send({
      model: input.model,
      system: input.systemPrompt,
      systemPerRun: input.systemPerRun,
      messages,
      tools,
    })
    turns += 1
    usage = add(usage, response.usage)
    finalText = response.text || finalText

    await emit({
      type: 'turn',
      payload: { turn: turns, usage: response.usage },
    })
    if (response.text) {
      await emit({ type: 'llm_message', payload: { text: response.text } })
    }

    // Checked after the turn rather than before it, because the cost of a turn is only
    // known once it has happened.
    if (billable(response.usage) > input.tokenBudget) {
      return done('Failed', 'budget_exceeded')
    }

    switch (response.stopReason) {
      case 'tool_use':
        break
      case 'end_turn':
        return done('Succeeded', null)
      case 'max_tokens':
        return done('Failed', 'response_truncated')
      case 'refusal':
        return done('Failed', 'refusal')
      default:
        // pause_turn lands here too. It is continuable in principle, but this loop has no
        // resume path, so it is recorded as a stop rather than quietly carried on.
        return done('Failed', 'unrecognised_stop', response.stopReason)
    }

    messages.push({
      role: 'assistant',
      text: response.text,
      toolCalls: response.toolCalls,
    })

    const results: ToolResult[] = []
    for (const call of response.toolCalls) {
      await emit({
        type: 'tool_call',
        payload: { name: call.name, input: call.input },
      })
      const { content, isError } = await input.runTool(call.name, call.input)
      await emit({
        type: 'tool_result',
        payload: { name: call.name, isError, content },
      })
      results.push({ toolCallId: call.id, content, isError })
    }
    messages.push({ role: 'tool', results })
  }
}
