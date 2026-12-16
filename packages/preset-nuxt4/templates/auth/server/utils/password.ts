import { randomBytes } from 'node:crypto'
import { hash, verify } from '@node-rs/argon2'

/** Hash a password with argon2. */
export function hashUserPassword(plain: string): Promise<string> {
    return hash(plain)
}

let dummyHash: Promise<string> | undefined

/** Verify a password against an argon2 hash. A missing hash is rejected after the same argon2 work, so timing does not reveal it. */
export async function verifyUserPassword(stored: string | null | undefined, plain: string): Promise<boolean> {
    if (stored) return verify(stored, plain)
    dummyHash ??= hash(randomBytes(32).toString('hex'))
    await verify(await dummyHash, plain)
    return false
}
