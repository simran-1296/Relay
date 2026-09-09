import {
  Link,
  createFileRoute,
  redirect,
  useRouter,
} from '@tanstack/react-router'
import { useState } from 'react'
import type { FormEvent } from 'react'

import { getSessionUser, register } from '#/server/auth.ts'
import { RelayMark } from '#/components/RelayMark.tsx'

export const Route = createFileRoute('/register')({
  component: Register,
  beforeLoad: async () => {
    if (await getSessionUser()) throw redirect({ to: '/projects' })
  },
})

function Register() {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSubmitting(true)

    const result = await register({
      data: {
        username: String(form.get('username')),
        email: String(form.get('email')),
        password: String(form.get('password')),
      },
    })

    setSubmitting(false)
    if (result.error) setError(result.error)
    else router.navigate({ to: '/projects' })
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="mb-8 flex items-center justify-center gap-2 text-2xl font-semibold">
        <RelayMark />
        Relay
      </h1>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Username
          <input
            name="username"
            required
            autoComplete="username"
            className="rounded border border-neutral-300 px-3 py-2"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          Email
          <input
            name="email"
            type="email"
            required
            autoComplete="email"
            className="rounded border border-neutral-300 px-3 py-2"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          Password
          <input
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            className="rounded border border-neutral-300 px-3 py-2"
          />
        </label>

        {error ? <p className="text-sm text-red-600">{error}</p> : null}

        <button
          type="submit"
          disabled={submitting}
          className="rounded bg-neutral-900 px-3 py-2 text-sm text-white disabled:opacity-50"
        >
          {submitting ? 'Creating account' : 'Create account'}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-neutral-600">
        Already registered?{' '}
        <Link to="/login" className="underline">
          Log in
        </Link>
      </p>
    </main>
  )
}
