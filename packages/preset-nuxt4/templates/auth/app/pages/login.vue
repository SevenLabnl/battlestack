<template>
    <div class="space-y-6">
        <div class="space-y-1">
            <h1 class="text-2xl font-semibold text-highlighted">
                {{ step === 'mfa' ? t('auth.login.mfaTitle') : t('auth.login.title') }}
            </h1>
            <p
                v-if="step === 'credentials'"
                class="text-sm text-muted"
            >
                {{ t('auth.login.description') }}
            </p>
        </div>

        <p
            v-if="signInError && step === 'credentials'"
            class="text-sm text-error"
        >
            {{ signInError }}
        </p>

        <div
            v-if="ssoEnabled && step === 'credentials'"
            class="space-y-2"
        >
            <UButton
                block
                icon="i-lucide-log-in"
                to="/api/auth/sso/login"
                external
            >
                {{ t('auth.login.sso.button', { label: ssoLabel }) }}
            </UButton>
            <div class="flex items-center gap-3 pt-2 text-xs text-muted">
                <div class="h-px flex-1 bg-default" />
                <span>{{ t('auth.login.orSeparator') }}</span>
                <div class="h-px flex-1 bg-default" />
            </div>
        </div>

        <UForm
            v-if="step === 'credentials'"
            :state="state"
            :schema="loginSchema"
            class="space-y-4"
            @submit="onSubmit"
        >
            <UFormField
                :label="t('auth.login.email')"
                name="email"
                required
            >
                <!-- data-allow-mismatch: password managers (LastPass, 1Password, etc.) inject sibling DOM into credential
                         inputs after SSR lands and before hydration, which otherwise prints cascading mismatch warnings. -->
                <div data-allow-mismatch>
                    <UInput
                        v-model="state.email"
                        type="email"
                        autocomplete="email"
                        :placeholder="t('auth.login.emailPlaceholder')"
                        size="lg"
                        class="w-full"
                    />
                </div>
            </UFormField>
            <UFormField
                :label="t('auth.login.password')"
                name="password"
                required
            >
                <div data-allow-mismatch>
                    <UInput
                        v-model="state.password"
                        :type="showPassword ? 'text' : 'password'"
                        autocomplete="current-password"
                        size="lg"
                        class="w-full"
                    >
                        <template #trailing>
                            <UButton
                                :icon="showPassword ? 'i-lucide-eye-off' : 'i-lucide-eye'"
                                variant="link"
                                color="neutral"
                                size="sm"
                                :aria-label="
                                    showPassword
                                        ? t('auth.login.hidePassword')
                                        : t('auth.login.showPassword')
                                "
                                @click="showPassword = !showPassword"
                            />
                        </template>
                    </UInput>
                </div>
            </UFormField>
            <div
                v-if="recoveryEnabled"
                class="flex justify-end"
            >
                <ULink
                    to="/forgot-password"
                    class="text-sm font-medium text-primary"
                >
                    {{ t('auth.login.forgotPassword') }}
                </ULink>
            </div>
            <UButton
                type="submit"
                :loading="loading"
                size="lg"
                block
            >
                {{ t('auth.login.submit') }}
            </UButton>
            <p
                v-if="error"
                class="text-sm text-error"
            >
                {{ error }}
            </p>
            <p
                v-if="needsVerification && verificationSent"
                class="text-sm text-muted"
            >
                {{ t('auth.login.verification.sent') }}
            </p>
            <UButton
                v-else-if="needsVerification"
                variant="link"
                size="sm"
                :loading="resending"
                class="px-0"
                @click="resendVerification"
            >
                {{ t('auth.login.verification.resend') }}
            </UButton>

            <div
                v-if="passkeysEnabled || anyOauthEnabled"
                class="space-y-4 pt-2"
            >
                <USeparator
                    :label="t('auth.login.orSeparator')"
                    :ui="{ label: 'text-xs text-muted' }"
                />
                <UButton
                    v-if="passkeysEnabled"
                    size="lg"
                    block
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-key"
                    :loading="passkeyLoading"
                    @click="onPasskeyLogin"
                >
                    {{ t('auth.login.passkey') }}
                </UButton>
                <UButton
                    v-if="oauthProviders.github"
                    block
                    color="neutral"
                    variant="outline"
                    icon="i-simple-icons-github"
                    to="/api/auth/oauth/github"
                    external
                >
                    {{ t('auth.login.oauth.github') }}
                </UButton>
                <UButton
                    v-if="oauthProviders.google"
                    block
                    color="neutral"
                    variant="outline"
                    icon="i-logos-google-icon"
                    to="/api/auth/oauth/google"
                    external
                >
                    {{ t('auth.login.oauth.google') }}
                </UButton>
            </div>
        </UForm>

        <UForm
            v-else
            :state="mfaState"
            :schema="mfaSchema"
            class="space-y-4"
            @submit="onMfaSubmit"
        >
            <UFormField
                :label="t('auth.login.mfaCode')"
                name="code"
                :description="t('auth.login.mfaHint')"
            >
                <UInput
                    v-model="mfaState.code"
                    autocomplete="one-time-code"
                    maxlength="19"
                    class="w-full font-mono"
                />
            </UFormField>
            <UButton
                type="submit"
                :loading="loading"
                block
            >
                {{
                    t('auth.login.mfaSubmit')
                }}
            </UButton>
            <p
                v-if="error"
                class="text-sm text-error"
            >
                {{ error }}
            </p>
        </UForm>

        <p
            v-if="step === 'credentials'"
            class="text-xs text-muted"
        >
            <template v-if="registrationEnabled">
                {{ t('auth.login.noAccount') }}
                <ULink
                    to="/signup"
                    class="font-medium text-primary"
                >
                    {{ t('auth.login.signup') }}
                </ULink>
            </template>
            <template v-else>
                {{ t('auth.login.inviteOnly') }}
            </template>
        </p>
    </div>
</template>

<script setup lang="ts">
import { z } from 'zod'

definePageMeta({ layout: 'auth' })

const { t, te } = useI18n()

const loginSchema = z.object({
    email: z.email(t('auth.login.validation.email')),
    password: z.string().min(1, t('auth.login.validation.password')),
})

// Accept either a 6-digit TOTP or a backup code (`xxxx-xxxx-xxxx-xxxx`, dashes optional).
const mfaSchema = z.object({
    code: z
        .string()
        .min(6)
        .refine(
            (v) =>
                /^\d{6}$/.test(v)
                || /^[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}$/i.test(v),
            t('auth.login.validation.mfaCode'),
        ),
})

const step = ref<'credentials' | 'mfa'>('credentials')
const showPassword = ref(false)
const state = reactive({ email: '', password: '' })
const mfaState = reactive({ code: '' })
const mfaToken = ref<string | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
// Email-verification gate (nuxt:auth-verification): login can 403 with
// `EMAIL_NOT_VERIFIED`; offer a resend without needing a session.
const needsVerification = ref(false)
const verificationSent = ref(false)
const resending = ref(false)
const { login, completeMfaChallenge } = useAuth()
const config = useRuntimeConfig()
const recoveryEnabled = config.public.authRecovery === true
const registrationEnabled = config.public.allowRegistration === true
const passkeysEnabled = (config.public as { authPasskeys?: boolean }).authPasskeys === true
const oauthRaw = (config.public as { oauthProviders?: Record<string, boolean> }).oauthProviders
const oauthProviders = {
    github: oauthRaw?.github === true,
    google: oauthRaw?.google === true,
}
const anyOauthEnabled = oauthProviders.github || oauthProviders.google
const passkeyLoading = ref(false)
const ssoRaw = (config.public as { sso?: { enabled?: boolean, label?: string } }).sso
const ssoEnabled = ssoRaw?.enabled === true
const ssoLabel = ssoRaw?.label || t('auth.login.sso.defaultLabel')
const route = useRoute()
const ssoErrorCode = ref(typeof route.query.sso_error === 'string' ? route.query.sso_error : null)
const ssoError = computed(() => {
    const code = ssoErrorCode.value
    if (!code) return null
    const key = `auth.login.sso.errors.${code}`
    return te(key) ? t(key, { label: ssoLabel }) : t('auth.login.sso.errors.provider_error', { label: ssoLabel })
})
const oauthErrorCode = ref(typeof route.query.oauth_error === 'string' ? route.query.oauth_error : null)
const oauthError = computed(() => {
    const code = oauthErrorCode.value
    if (!code) return null
    const key = `auth.login.oauth.errors.${code}`
    return te(key) ? t(key) : t('auth.login.oauth.errors.provider_error')
})
const signInError = computed(() => ssoError.value ?? oauthError.value)

function clearSignInError() {
    ssoErrorCode.value = null
    oauthErrorCode.value = null
}

/** Whether a failed sign-in was refused because the account must use SSO; shows that message when so. */
function showSsoRequired(e: unknown): boolean {
    const body = (e as { data?: { code?: string, data?: { code?: string } } }).data
    if (body?.code !== 'SSO_REQUIRED' && body?.data?.code !== 'SSO_REQUIRED') return false
    ssoErrorCode.value = 'SSO_REQUIRED'
    return true
}

// `usePasskey` wraps `useWebAuthn`, which calls `onMounted` internally; invoking it from inside an async button
// handler throws "no active component instance" and loses WebAuthn ceremony state, so resolve it once here at setup time.
type PasskeyApi = { signIn: (email: string) => Promise<unknown> }
const nuxtApp = useNuxtApp() as unknown as { $battlestackPasskey?: () => PasskeyApi }
const passkey
    = passkeysEnabled && typeof nuxtApp.$battlestackPasskey === 'function'
        ? nuxtApp.$battlestackPasskey()
        : null
const { fetch: refreshSession } = useUserSession()

async function onSubmit() {
    loading.value = true
    error.value = null
    clearSignInError()
    needsVerification.value = false
    verificationSent.value = false
    try {
        const res = await login(state.email, state.password)
        if ('requiresMfa' in res) {
            mfaToken.value = res.mfaToken
            step.value = 'mfa'
            return
        }
        await navigateTo('/dashboard')
    } catch (e: unknown) {
        if (showSsoRequired(e)) return
        if ((e as { data?: { code?: string } }).data?.code === 'EMAIL_NOT_VERIFIED') {
            needsVerification.value = true
            error.value = t('auth.login.verification.required')
        } else {
            error.value = serverErrorMessage(e, t('auth.login.errors.generic'))
        }
    } finally {
        loading.value = false
    }
}

async function resendVerification() {
    resending.value = true
    try {
        await $fetch('/api/auth/resend-verification', {
            method: 'POST',
            body: { email: state.email },
        })
        verificationSent.value = true
    } catch {
        // Endpoint always returns ok; ignore transient failures.
        verificationSent.value = true
    } finally {
        resending.value = false
    }
}

async function onPasskeyLogin() {
    if (!passkey) return
    passkeyLoading.value = true
    error.value = null
    clearSignInError()
    try {
        await passkey.signIn(state.email)
        // `useWebAuthn` sets the server-side session, but `useUserSession`'s SPA cache still reports `loggedIn: false` until next mount.
        // Force-refresh before navigating so route middleware passes.
        await refreshSession()
        await navigateTo('/dashboard')
    } catch (e: unknown) {
        if (!showSsoRequired(e)) error.value = serverErrorMessage(e, t('auth.login.errors.passkey'))
    } finally {
        passkeyLoading.value = false
    }
}

async function onMfaSubmit() {
    if (!mfaToken.value) return
    loading.value = true
    error.value = null
    try {
        await completeMfaChallenge(mfaToken.value, mfaState.code)
        await navigateTo('/dashboard')
    } catch (e: unknown) {
        error.value = serverErrorMessage(e, t('auth.login.errors.mfa'))
    } finally {
        loading.value = false
    }
}
</script>
