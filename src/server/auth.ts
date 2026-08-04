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
  findUserBySessionToken,
  registerUser,
  verifyCredentials,
} from '#/domain/auth.ts'

const COOKIE_NAME = 'relay_session'

// Whatever a route guard returns is serialised into the page for the browser to pick
// up, so this deliberately carries no password hash and no email.
export interface SessionUser {
  user_id: number
  username: string
  display_name: string
}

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

async function readSessionUser(): Promise<SessionUser | null> {
  const token = getCookie(COOKIE_NAME)
  if (!token) return null

  const user = await findUserBySessionToken(token)
  if (!user) return null

  return {
    user_id: user.user_id,
    username: user.username,
    display_name: user.display_name,
  }
}

// Any server function acting on someone's behalf resolves them from the cookie through
// this, rather than accepting a user id from the browser and believing it.
export async function requireSessionUser(): Promise<SessionUser> {
  const user = await readSessionUser()
  if (!user) throw new Error('no signed-in user for this request')
  return user
}

// Route guards run on the client as well as the server, so reaching the cookie has to
// go through a server function rather than being called directly.
export const getSessionUser = createServerFn().handler(
  async (): Promise<SessionUser | null> => readSessionUser(),
)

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
    } catch {
      // Almost always the unique constraint on username or email. Saying which one
      // clashed would confirm that an account exists, so the message covers both.
      return { error: 'That username or email is already taken.' }
    }
  })

export const logOut = createServerFn({ method: 'POST' }).handler(async () => {
  const token = getCookie(COOKIE_NAME)
  if (token) await deleteSession(token)
  deleteCookie(COOKIE_NAME, { path: '/' })
})
