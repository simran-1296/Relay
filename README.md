# Relay

A project tracker where AI coding agents work alongside humans. Assigning a ticket to an agent starts a run, so the agent works in a sandbox and opens a real pull request.

## Requirements

- Node, version pinned in `.tool-versions`. Types are stripped natively, so there is no build step for the server or the worker
- Docker, for the local Postgres instance and for the per-run agent sandbox

## Setup

```
npm install
docker compose up -d
docker compose exec postgres createdb -U relay relay_test
```

The compose file creates one database. The test suite uses a second one so that tests which mutate rows never touch development data, and nothing here creates it, hence the `createdb` above.

Then write the two environment files by hand. Copy `.env.example` to `.env` and fill in the values, and create `.env.test` beside it holding one line:

```
DATABASE_URL=postgres://relay:relay@localhost:5432/relay_test
```

Finally apply the migrations and, if you want something to look at, load the sample data:

```
npm run migrate
npm run seed
```

The seed creates a project with key `REL`, tickets across every status and runs in each terminal state. The human user it creates is `hooman`, whose password is set in `src/db/seed.ts`.

## Running

```
npm run dev          # web app on port 3000
npm run worker       # worker process, in a second terminal
```

## Worker

The worker polls for agent runs and processes them outside the web request cycle. Start one with `npm run worker`. You can run several worker processes at once against the same database to process runs concurrently.

## Tests

```
npm test             # server and worker, node's built-in test runner
npm run test:web     # components, vitest
```

`npm test` applies migrations to `relay_test` first, so the setup above has to have been done. Neither suite calls the Anthropic API: the agent loop talks to an interface, and the tests give it a client that replays a recorded transcript.

## Checks

```
npm run typecheck
npm run lint
npm run check
```

Three scaffold files fail the prettier check on purpose and are left as generated: `.cta.json`, `prettier.config.js` and `src/styles.css`.

## Build

```
npm run build
node .output/server/index.mjs
```

Nitro is the server adapter, so the output is a self-contained Node server that runs on any Node host. The worker is a separate process and is not part of that bundle.

## Layout

Routing is file-based under `src/routes`, and `src/routeTree.gen.ts` is generated from it by the router CLI rather than edited. `src/domain` holds the rules and is the only route into the run pipeline. `src/agent` is the model conversation, `src/sandbox` the container, `src/github` git and the pull requests, and `migrations` the numbered SQL files.

`docs/framework/` holds two short notes on TanStack Start as this project uses it. They are committed because an agent has no network and the clone is all it can read.
