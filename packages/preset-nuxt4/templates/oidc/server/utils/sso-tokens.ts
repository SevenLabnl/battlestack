import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

// Tokens at rest are sealed with a key derived from the OIDC client secret, so no extra secret is needed.
function key(secret: string): Buffer {
    return createHash('sha256').update(`sso-login-tokens:${secret}`).digest()
}

/** AES-256-GCM seal: `iv.tag.ciphertext`, base64url. */
export function sealSsoToken(plain: string, secret: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key(secret), iv)
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.')
}

/** The sealed value, or null when it does not open (for example after the client secret was rotated). */
export function openSsoToken(sealed: string, secret: string): string | null {
    const [iv, tag, data] = sealed.split('.').map((p) => Buffer.from(p, 'base64url'))
    if (!iv || tag?.length !== 16 || !data) return null
    try {
        const decipher = createDecipheriv('aes-256-gcm', key(secret), iv, { authTagLength: 16 })
        decipher.setAuthTag(tag)
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
    } catch {
        return null
    }
}
