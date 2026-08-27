// The loop talks to this and not to the anthropic sdk, so tests replay a recorded
// transcript instead of calling the api. Shapes mirror the messages api closely enough
// that the real client is a thin adapter.

export interface Usage {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export interface ToolResult {
  toolCallId: string
  content: string
  isError: boolean
}

export type ConversationMessage =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; toolCalls: ToolCall[] }
  | { role: 'tool'; results: ToolResult[] }

export interface ToolDefinition {
  name: string
  description: string
  input_schema: unknown
}

export interface ModelRequest {
  model: string
  // Two halves so the adapter can put the cache breakpoint between them. Everything in
  // system is identical run to run, and systemPerRun carries the branch, which never caches.
  system: string
  systemPerRun: string
  messages: ConversationMessage[]
  tools: ToolDefinition[]
}

export interface ModelResponse {
  // Left as a string instead of a union: the loop branches exhaustively and fails on
  // anything it does not recognize, so a new reason from the api must not be silently
  // swallowed by a type that cannot express it.
  stopReason: string
  text: string
  toolCalls: ToolCall[]
  usage: Usage
}

export interface ModelClient {
  send: (request: ModelRequest) => Promise<ModelResponse>
}

export class ScriptedModelClient implements ModelClient {
  private readonly responses: ModelResponse[]
  readonly requests: ModelRequest[] = []

  constructor(responses: ModelResponse[]) {
    this.responses = [...responses]
  }

  send(request: ModelRequest): Promise<ModelResponse> {
    this.requests.push(request)
    const next = this.responses.shift()
    if (!next) throw new Error('scripted client ran out of responses')
    return Promise.resolve(next)
  }
}
