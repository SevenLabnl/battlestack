import { isRegistrationBlockedByVerification } from '#shared/utils/registration'

export default defineNitroPlugin(() => {
    if (!isRegistrationBlockedByVerification(useRuntimeConfig().public)) return
    console.warn(
        '[auth] NUXT_PUBLIC_ALLOW_REGISTRATION is on, but signup stays closed: e-mail verification is not enforced. '
        + 'Install nuxt4:auth-verification and set NUXT_PUBLIC_REQUIRE_EMAIL_VERIFICATION=true, '
        + 'or set NUXT_PUBLIC_ALLOW_UNVERIFIED_REGISTRATION=true to accept unverified addresses.',
    )
})
