// The provider calls back-channel logout server-to-server, without an Origin header; the signed logout token is the check.
export default defineEventHandler((event) => {
    if (event.method === 'POST' && event.path.split('?')[0] === '/api/auth/sso/backchannel-logout') {
        event.context.skipOriginCheck = true
    }
})
