// The real client behind the model interface. Translates between the loop's message
// shapes and the Messages API and does nothing else: no retry, no fallback, no state.

import Anthropic from '@anthropic-ai/sdk'
import type {
  ConversationMessage,
  ModelClient,
  ModelRequest,
  ModelResponse,
  ToolCall,
} from '#/agent/client.ts'

// A cap on one reply, not on the run. The run's budget comes from AgentProfile and is
// enforced turn by turn in the loop.
const MAX_RESPONSE_TOKENS = 8192

function toMessages(messages: ConversationMessage[]): Anthropic.MessageParam[] {
  return messages.map((message): Anthropic.MessageParam => {
    if (message.role === 'user') {
      return { role: 'user', content: message.text }
    }

    if (message.role === 'assistant') {
      const content: Anthropic.ContentBlockParam[] = []
      // An empty text block is rejected, and a turn that only called tools has no text.
      if (message.text) content.push({ type: 'text', text: message.text })
      for (const call of message.toolCalls) {
        content.push({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: call.input,
        })
      }
      return { role: 'assistant', content }
    }

    // Tool results go back as a user turn. The API has no tool role, and all of a turn's
    // results must arrive in one message or the model stops calling tools in parallel.
    return {
      role: 'user',
      content: message.results.map((result) => ({
        type: 'tool_result',
        tool_use_id: result.toolCallId,
        content: result.content,
        is_error: result.isError,
      })),
    }
  })
}

export class AnthropicClient implements ModelClient {
  private readonly anthropic: Anthropic

  constructor(apiKey: string) {
    this.anthropic = new Anthropic({ apiKey })
  }

  async send(request: ModelRequest): Promise<ModelResponse> {
    const response = await this.anthropic.messages.create({
      model: request.model,
      max_tokens: MAX_RESPONSE_TOKENS,
      // Off by decision, not by default. Thinking tokens count against the run budget and
      // change how a run fails, and both are measured, so an SDK default that could move
      // under a version bump is not something to inherit.
      thinking: { type: 'disabled' },
      // Two blocks, and the breakpoint between them is the point. The first is identical
      // across every run of an agent so it caches; the second carries the branch and
      // would end the prefix on every request if it sat inside the cached block.
      system: [
        {
          type: 'text',
          text: request.system,
          cache_control: { type: 'ephemeral' },
        },
        { type: 'text', text: request.systemPerRun },
      ],
      tools: request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.input_schema as Anthropic.Tool.InputSchema,
      })),
      messages: toMessages(request.messages),
    })

    let text = ''
    const toolCalls: ToolCall[] = []
    for (const block of response.content) {
      if (block.type === 'text') text += block.text
      if (block.type === 'tool_use') {
        toolCalls.push({ id: block.id, name: block.name, input: block.input })
      }
    }

    return {
      // Null only on a streamed response, which this is not. Passing the literal through
      // means an unmapped value fails the run rather than being read as something known.
      stopReason: response.stop_reason ?? 'none',
      text,
      toolCalls,
      usage: {
        input_tokens: response.usage.input_tokens,
        output_tokens: response.usage.output_tokens,
        cache_read_input_tokens: response.usage.cache_read_input_tokens ?? 0,
        cache_creation_input_tokens:
          response.usage.cache_creation_input_tokens ?? 0,
      },
    }
  }
}
