// The server half of authentication. Everything here runs only on the server, so the
// cookie handling and the domain imports stay inside server function handlers and the
// route files import nothing but these functions.

import { createServerFn } from '@tanstack/react-start'
import {
  deleteCookie,
  getCookie,
  setCookie,
} from '@tanstack/react-start/server'

import {
  SESSION_DAYS,
  createSession,
  deleteSession,
  registerUser,
  verifyCredentials,
} from '#/domain/auth.ts'
import { DuplicateAccount } from '#/domain/errors.ts'
import { COOKIE_NAME, readSessionUser } from '#/server/current-user.ts'

function startSession(userId: number) {
  return createSession(userId).then((token) => {
    setCookie(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_DAYS * 24 * 60 * 60,
      // Local development is served over plain http, so this cannot be always on.
      secure: process.env.NODE_ENV === 'production',
    })
  })
}

// Route guards run on the client as well as the server, so reaching the cookie has to
// go through a server function instead of being called directly.
export const getSessionUser = createServerFn().handler(() => readSessionUser())

export const logIn = createServerFn({ method: 'POST' })
  .validator((data: { email: string; password: string }) => data)
  .handler(async ({ data }) => {
    const user = await verifyCredentials(data.email, data.password)
    // One message whichever half was wrong, so this cannot be used to find out which
    // email addresses have accounts.
    if (!user) return { error: 'Email or password is not correct.' }

    await startSession(user.user_id)
    return { error: null }
  })

export const register = createServerFn({ method: 'POST' })
  .validator(
    (data: { username: string; email: string; password: string }) => data,
  )
  .handler(async ({ data }) => {
    try {
      const user = await registerUser(data)
      await startSession(user.user_id)
      return { error: null }
    } catch (err) {
      if (!(err instanceof DuplicateAccount)) throw err
      // Saying which field clashed would confirm that an account exists, so the
      // message covers both.
      return { error: 'That username or email is already taken.' }
    }
  })

export const logOut = createServerFn({ method: 'POST' }).handler(async () => {
  const token = getCookie(COOKIE_NAME)
  if (token) await deleteSession(token)
  deleteCookie(COOKIE_NAME, { path: '/' })
})
