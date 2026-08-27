// The container half of a tool call. Reads one call as json on stdin, runs it against the
// clone, and writes the result as json on stdout. It adds no behaviour of its own: the
// tools it calls are the same file the host ships.

import { runTool } from '#/agent/tools.ts'

const WORKSPACE = '/workspace'

let body = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) body += chunk

const call = JSON.parse(body) as { name: string; input: unknown }
process.stdout.write(
  JSON.stringify(await runTool(call.name, call.input, WORKSPACE)),
)
