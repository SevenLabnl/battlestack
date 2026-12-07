<template>
    <div class="min-h-screen flex flex-col bg-muted">
        <!-- Column layout: the footer sits at the bottom of a short page instead of under the fold of a long one.
             The comment lives inside the root element on purpose: `vue/no-multiple-template-root` counts one at
             the template root as a second root node. -->
        <!-- The centre slot shows at every width, so page actions teleported into #header-actions stay visible on mobile. -->
        <UHeader :ui="{ root: 'bg-default', left: 'gap-6', center: 'flex' }">
            <template #left>
                <!-- `/`, not `/dashboard`: this feature emits `app/pages/index.vue`, so `/` always exists while `/dashboard` only exists
                     when `nuxt4:dashboard-shell` is installed; also avoids the brand and first nav item pointing at the same destination. -->
                <NuxtLink
                    to="/"
                    class="flex shrink-0 items-center text-base text-highlighted"
                >
                    <AppLogo />
                </NuxtLink>

                <UNavigationMenu
                    :items="menuNav"
                    content-orientation="vertical"
                    class="hidden lg:flex"
                />
            </template>

            <!-- A page adds actions here with `<Teleport to="#header-actions" defer>`, rendered client-side only. -->
            <div
                id="header-actions"
                class="contents"
            />

            <template #right>
                <UButton
                    icon="i-lucide-search"
                    color="neutral"
                    variant="outline"
                    :aria-label="t('shell.search')"
                    class="lg:w-60"
                    @click="searchOpen = true"
                >
                    <span class="hidden lg:inline text-dimmed font-normal">{{ t('shell.search') }}</span>
                    <template #trailing>
                        <span class="hidden lg:flex items-center gap-0.5 ms-auto">
                            <UKbd value="meta" />
                            <UKbd value="K" />
                        </span>
                    </template>
                </UButton>
                <!-- `v-if`: an empty `topbar` still renders a real <nav>, so `#right`'s
                     `gap-1.5` gap gets spent on an element that draws nothing. -->
                <UNavigationMenu
                    v-if="topbar.length > 0"
                    :items="topbar"
                />
                <!-- battlestack:auth -->
                <UDropdownMenu
                    v-if="showAvatar"
                    :items="avatarMenu"
                >
                    <button
                        type="button"
                        :aria-label="t('shell.accountMenu')"
                        class="flex items-center justify-center size-8 rounded-full bg-primary/10 text-primary text-xs font-semibold ring ring-primary/20 overflow-hidden focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    >
                        <!-- Decorative: the button already carries the accessible name via `aria-label`. `users.name` is nullable, so binding
                             `:alt` to it could leave the control with an empty accessible name for exactly the users who uploaded an avatar. -->
                        <img
                            v-if="avatarUrl"
                            :src="avatarUrl"
                            alt=""
                            class="h-full w-full object-cover"
                        />
                        <span v-else>{{ userInitials }}</span>
                    </button>
                </UDropdownMenu>
                <!-- /battlestack:auth -->
            </template>

            <template #body>
                <UNavigationMenu
                    :items="menuNav"
                    orientation="vertical"
                    class="-mx-2.5"
                />
            </template>
        </UHeader>

        <UModal
            v-model:open="searchOpen"
            :title="t('shell.search')"
            :description="t('shell.searchPlaceholder')"
        >
            <template #content>
                <UCommandPalette
                    :groups="searchGroups"
                    :placeholder="t('shell.searchPlaceholder')"
                    close
                    class="h-80"
                    @update:open="searchOpen = $event"
                />
            </template>
        </UModal>

        <UMain class="flex-1 p-4 sm:p-6">
            <UContainer>
                <slot />
            </UContainer>
        </UMain>

        <!-- battlestack:build-info -->
        <UFooter>
            <template #left>
                <AppBuildInfo />
            </template>
        </UFooter>
        <!-- /battlestack:build-info -->
    </div>
</template>

<script setup lang="ts">
import type { CommandPaletteGroup, NavigationMenuItem } from '@nuxt/ui'

const config = useAppConfig()
const runtimeConfig = useRuntimeConfig()
const { t } = useI18n()
const topbar = computed(() => config.topbar ?? [])

// battlestack:auth
const session = useUserSession()
const showAvatar = computed(() => !!session.loggedIn.value)
const userInitials = computed(() => {
    const name = String(session.user.value?.name || session.user.value?.email || '?')
    const words = name.split(/[\s@.]+/).filter(Boolean)
    return ((words[0]?.charAt(0) ?? '') + (words.length > 1 ? (words.at(-1)?.charAt(0) ?? '') : '')).toUpperCase() || '?'
})

// Shared with `dashboard/profile.vue` via the `battlestack-avatar-url` useState key; upload/delete writes it, we read it here.
// Endpoint exists only when `nuxt:storage` is installed; failure is silent.
const avatarUrl = useState<string | null>('battlestack-avatar-url', () => null)
onMounted(async () => {
    if (!session.loggedIn.value) return
    if (avatarUrl.value) return
    try {
        const r = await $fetch<{ avatarUrl: string | null }>('/api/auth/avatar')
        avatarUrl.value = r.avatarUrl
    } catch {
        // no storage feature installed or no avatar yet
    }
})

const isAdmin = computed(
    () => (session.user.value as { role?: string } | null | undefined)?.role === 'admin',
)

const { logout } = useAuth()
async function onSignOut() {
    await logout()
}

const accountLinks = computed<NavigationMenuItem[]>(() =>
    session.loggedIn.value
        ? [
                { label: t('shell.profile'), to: '/dashboard/profile', icon: 'i-lucide-user' },
                { label: t('shell.security'), to: '/dashboard/security', icon: 'i-lucide-shield' },
            ]
        : [],
)

const avatarMenu = computed(() => [
    accountLinks.value.map(({ label, to, icon }) => ({ label, to, icon })),
    [
        { label: t('shell.signOut'), onSelect: onSignOut, icon: 'i-lucide-log-out' },
    ],
])
// /battlestack:auth
const publicFlags = computed(
    () =>
        runtimeConfig.public as {
            dashboard?: boolean
            userAdmin?: boolean
            mastraAdmin?: boolean
            promptMgmt?: boolean
            chat?: boolean
            rag?: boolean
        },
)

const nav = computed(() => {
    const base = [...((config.nav ?? []) as Array<Record<string, unknown>>)]

    // Gated, not hardcoded in `app.config.ts`: `nuxt4:landing-shell` is default-on in `nuxt4-minimal`, which never installs
    // `nuxt4:dashboard-shell`; a static entry advertised a route the scaffold never emits, so the whole bar 404'd.
    if (publicFlags.value.dashboard) {
        base.push({
            label: t('shell.dashboard'),
            to: '/dashboard',
            icon: 'i-lucide-layout-dashboard',
        })
    }

    if (publicFlags.value.chat) {
        base.push({
            label: t('shell.chat'),
            to: '/chat',
            icon: 'i-lucide-message-circle',
        })
    }

    if (!isAdmin.value) return base

    const children: Array<Record<string, unknown>> = []
    if (publicFlags.value.userAdmin) {
        children.push({
            label: t('shell.users'),
            description: t('shell.usersHint'),
            to: '/dashboard/users',
            icon: 'i-lucide-users',
        })
    }
    if (publicFlags.value.mastraAdmin) {
        children.push({
            label: t('shell.ai'),
            description: t('shell.aiHint'),
            to: '/dashboard/settings/ai',
            icon: 'i-lucide-bot',
        })
    }
    if (publicFlags.value.promptMgmt) {
        children.push({
            label: t('shell.prompts'),
            description: t('shell.promptsHint'),
            to: '/dashboard/prompts',
            icon: 'i-lucide-message-square-text',
        })
    }
    if (publicFlags.value.rag) {
        children.push({
            label: t('shell.rag'),
            description: t('shell.ragHint'),
            to: '/dashboard/rag',
            icon: 'i-lucide-library-big',
        })
    }
    if (children.length === 0) return base

    return [
        ...base,
        {
            label: t('shell.admin'),
            icon: 'i-lucide-shield',
            children,
        },
    ]
})

// Descriptions only feed the search; in the dropdown they wrap under every label.
const menuNav = computed(() =>
    nav.value.map((item) =>
        Array.isArray(item.children)
            ? { ...item, children: (item.children as NavigationMenuItem[]).map(({ description: _description, ...child }) => child) }
            : item,
    ),
)

const searchOpen = ref(false)
defineShortcuts({
    meta_k: () => {
        searchOpen.value = !searchOpen.value
    },
})

const searchGroups = computed<CommandPaletteGroup[]>(() => {
    const links = nav.value.flatMap((item) =>
        Array.isArray(item.children) ? (item.children as NavigationMenuItem[]) : [item as NavigationMenuItem],
    )
    return [{
        id: 'links',
        label: t('shell.goTo'),
        items: [...links, ...accountLinks.value].map(({ label, to, icon, description }) => ({
            label,
            to,
            icon,
            suffix: description,
            onSelect: () => {
                searchOpen.value = false
            },
        })),
    }]
})
</script>
