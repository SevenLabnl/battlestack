// In `shared/types` so both TS programs `nuxi typecheck` runs see it, and callers typecheck whether or not the optional listener is installed.
// Augment `nitropack/types` specifically: that is where `useNitroApp().hooks` resolves `NitroRuntimeHooks` from.
import type { H3Event } from 'h3'

export {}

declare module 'nitropack/types' {
    interface NitroRuntimeHooks {
        /**
         * Fired after a new user row is created via self-service signup.
         * `nuxt:auth-verification` listens to issue the verification email.
         */
        'auth:user-registered': (user: {
            id: string
            email: string
            locale: string | null
        }) => void | Promise<void>

        /**
         * Fired after a password checked out, before the session is made. A listener throws to refuse password login for the account,
         * e.g. one that signs in through an identity provider.
         */
        'auth:password-login': (ctx: {
            event: H3Event
            user: { id: string, email: string }
        }) => void | Promise<void>

        /**
         * Fired before every new session row. A listener throws to refuse it. `method` is what the caller passed to
         * `createDbSession`, e.g. `sso` from a single sign-on callback; null for the built-in sign-in paths.
         */
        'auth:session-create': (ctx: {
            event: H3Event
            userId: string
            method: string | null
        }) => void | Promise<void>

        /**
         * Fired where a session is checked outside the server middleware, such as a WebSocket. A listener sets
         * `live` to false to end the session there.
         */
        'auth:session-live': (ctx: {
            userId: string
            sessionId: string
            live: boolean
        }) => void | Promise<void>

        /**
         * Fired before the session row is deleted. A listener may set `redirectTo`; `useAuth().logout()`
         * then navigates there instead of `/login`, e.g. to end the session at an identity provider.
         */
        'auth:logout': (ctx: {
            event: H3Event
            userId: string | null
            sessionId: string | null
            redirectTo?: string
        }) => void | Promise<void>
    }
}
