import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/** AES-256-GCM seal of a TOTP secret: `iv:tag:ciphertext`, hex. */
export function sealTotpSecret(plaintext: string, key: Buffer): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`
}

export function openTotpSecret(stored: string, key: Buffer): string {
    const [ivHex, tagHex, ctHex] = stored.split(':')
    const tag = Buffer.from(tagHex ?? '', 'hex')
    if (!ivHex || tag.length !== 16 || !ctHex) throw new Error('Invalid encrypted TOTP secret format')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'), { authTagLength: 16 })
    decipher.setAuthTag(tag)
    const dec = Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()])
    return dec.toString('utf8')
}
