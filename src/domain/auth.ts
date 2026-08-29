// Registration, credential checking and session records. Only the web layer knows about
// cookies, and everything here deals in a raw token string, leaving the transport to it.

import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

import { query, queryOne } from '#/db/pool.ts'
import { DuplicateAccount } from '#/domain/errors.ts'
import type { UserRow } from '#/shared/rows.ts'

export const SESSION_DAYS = 30

function deriveKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) reject(err)
      else resolve(derivedKey)
    })
  })
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const derived = await deriveKey(password, salt)
  return `${salt}:${derived.toString('hex')}`
}

async function passwordMatches(
  password: string,
  stored: string,
): Promise<boolean> {
  const [salt, expected] = stored.split(':')
  if (!salt || !expected) return false

  const derived = await deriveKey(password, salt)
  const expectedBytes = Buffer.from(expected, 'hex')
  // timingSafeEqual throws on a length mismatch instead of returning false, so the
  // lengths have to be compared first and in the ordinary way.
  return (
    derived.length === expectedBytes.length &&
    timingSafeEqual(derived, expectedBytes)
  )
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export interface RegisterInput {
  username: string
  email: string
  password: string
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    err.code === '23505'
  )
}

export async function registerUser(input: RegisterInput): Promise<UserRow> {
  const passwordHash = await hashPassword(input.password)
  try {
    return await queryOne<UserRow>(
      `INSERT INTO "user" (username, email, display_name, user_type, password_hash)
       VALUES ($1, $2, $3, 'human', $4)
       RETURNING *`,
      [input.username, input.email, input.username, passwordHash],
    )
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new DuplicateAccount(
        `username ${input.username} or email ${input.email} already exists`,
      )
    }
    throw err
  }
}

export async function verifyCredentials(
  email: string,
  password: string,
): Promise<UserRow | null> {
  const [user] = await query<UserRow>('SELECT * FROM "user" WHERE email = $1', [
    email,
  ])
  // Agents hold no password and never sign in. Refusing them on user_type keeps that a
  // rule of its own instead of something a null hash happens to enforce.
  if (!user || user.user_type !== 'human' || !user.password_hash) return null

  return (await passwordMatches(password, user.password_hash)) ? user : null
}

export async function createSession(userId: number): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000)
  await query(
    'INSERT INTO session (user_id, token_sha256, expires_at) VALUES ($1, $2, $3)',
    [userId, tokenHash(token), expiresAt],
  )
  return token
}

export async function findUserBySessionToken(
  token: string,
): Promise<UserRow | null> {
  const [user] = await query<UserRow>(
    `SELECT u.* FROM session s
     JOIN "user" u ON u.user_id = s.user_id
     WHERE s.token_sha256 = $1 AND s.expires_at > now()`,
    [tokenHash(token)],
  )
  return user ?? null
}

export async function deleteSession(token: string): Promise<void> {
  await query('DELETE FROM session WHERE token_sha256 = $1', [tokenHash(token)])
}
