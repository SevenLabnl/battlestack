import { describe, expect, it } from 'vitest'
import { s3RequestHandler } from '#server/utils/storage'

describe('s3RequestHandler', () => {
    it('bounds connecting and idle sockets by default', () => {
        expect(s3RequestHandler({})).toEqual({ connectionTimeout: 5_000, socketTimeout: 30_000 })
    })

    it('takes runtimeConfig overrides, including 0 to disable', () => {
        expect(s3RequestHandler({ s3ConnectionTimeoutMs: '2000', s3SocketTimeoutMs: 0 }))
            .toEqual({ connectionTimeout: 2_000, socketTimeout: 0 })
    })

    it('falls back on an empty or invalid value', () => {
        expect(s3RequestHandler({ s3ConnectionTimeoutMs: '', s3SocketTimeoutMs: 'soon' }))
            .toEqual({ connectionTimeout: 5_000, socketTimeout: 30_000 })
    })
})
