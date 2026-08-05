// Server-only, and nothing under src/routes/ may import this. These are plain functions
// rather than server functions, so a route importing one keeps it in the client bundle
// and pulls the database driver into the browser with it.

import { getCookie } from '@tanstack/react-start/server'

import { findUserBySessionToken } from '#/domain/auth.ts'

export const COOKIE_NAME = 'relay_session'

// Whatever a route guard returns is serialised into the page for the browser to pick
// up, so this deliberately carries no password hash and no email.
export interface SessionUser {
  user_id: number
  username: string
  display_name: string
}

export async function readSessionUser(): Promise<SessionUser | null> {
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

// Server functions acting on someone's behalf resolve them through this, rather than
// accepting a user id from the browser and believing it.
export async function requireSessionUser(): Promise<SessionUser> {
  const user = await readSessionUser()
  if (!user) throw new Error('no signed-in user for this request')
  return user
}
