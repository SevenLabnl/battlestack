<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import { z } from 'zod'
import { PASSWORD_MIN_LENGTH } from '#shared/utils/password-policy'

definePageMeta({ middleware: 'admin' })

// Mirrors the `name` limit in the /api/users handlers.
const NAME_MAX_LENGTH = 80

interface UserRow {
    id: string
    name: string
    email: string
    role: 'admin' | 'user'
    createdAt: string
}

interface UserList {
    rows: UserRow[]
    total: number
    limit: number
    offset: number
}

const { t } = useI18n()
const toast = useToast()
const PAGE_SIZE = 10
const search = ref('')
// The query follows the search field 300ms after the last keystroke, not on every one.
const searchQuery = ref('')
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, (value) => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => (searchQuery.value = value), 300)
})
onBeforeUnmount(() => clearTimeout(searchTimer))
// 1-based, matching UPagination.
const page = ref(1)
// Sorted by the API, not by the table: the table only holds one page of rows.
const sorting = ref<{ id: string, desc: boolean }[]>([{ id: 'createdAt', desc: true }])
const roleFilter = ref<UserRow['role']>()
const createdFilter = ref<'today' | '7d' | '30d'>()
// SSR cookie forward: `requireRole` 401s otherwise.
const headers = useRequestHeaders(['cookie'])
const { data, status, refresh } = await useAsyncData<UserList>(
    'users-admin-list',
    () =>
        $fetch<UserList>('/api/users', {
            query: {
                search: searchQuery.value || undefined,
                limit: PAGE_SIZE,
                offset: (page.value - 1) * PAGE_SIZE,
                sort: sorting.value[0]?.id,
                order: sorting.value[0] ? (sorting.value[0].desc ? 'desc' : 'asc') : undefined,
                role: roleFilter.value,
                created: createdFilter.value,
            },
            headers,
        }),
    { watch: [searchQuery, page, sorting, roleFilter, createdFilter] },
)
// `sync`: the page resets in the same tick as the filter, so the list refetches once, not twice.
watch([searchQuery, sorting, roleFilter, createdFilter], () => (page.value = 1), { flush: 'sync' })

function filterChip<T extends string>(name: string, current: Ref<T | undefined>, options: { label: string, value: T }[]) {
    return {
        name,
        valueLabel: options.find((o) => o.value === current.value)?.label,
        clear: () => (current.value = undefined),
        items: options.map((o) => ({
            label: o.label,
            type: 'checkbox' as const,
            checked: current.value === o.value,
            onUpdateChecked: (checked: boolean) => (current.value = checked ? o.value : undefined),
        })),
    }
}

const filters = computed(() => [
    filterChip(t('userAdmin.filters.role'), roleFilter, [
        { label: t('userAdmin.roles.user'), value: 'user' },
        { label: t('userAdmin.roles.admin'), value: 'admin' },
    ]),
    filterChip(t('userAdmin.filters.created'), createdFilter, [
        { label: t('userAdmin.filters.today'), value: 'today' },
        { label: t('userAdmin.filters.last7Days'), value: '7d' },
        { label: t('userAdmin.filters.last30Days'), value: '30d' },
    ]),
])

const UButton = resolveComponent('UButton')

function sortableHeader(label: string) {
    // Structural type: `@tanstack/vue-table` is only a transitive dependency of `@nuxt/ui`.
    return ({ column }: { column: { getIsSorted: () => false | 'asc' | 'desc', toggleSorting: (desc?: boolean) => void } }) => {
        const sorted = column.getIsSorted()
        return h(UButton, {
            color: 'neutral',
            variant: 'ghost',
            label,
            icon: sorted === 'asc'
                ? 'i-lucide-arrow-up-narrow-wide'
                : sorted === 'desc'
                    ? 'i-lucide-arrow-down-wide-narrow'
                    : 'i-lucide-arrow-up-down',
            class: '-mx-2.5',
            onClick: () => column.toggleSorting(sorted === 'asc'),
        })
    }
}

const columns = computed<TableColumn<UserRow>[]>(() => [
    { accessorKey: 'email', header: sortableHeader(t('userAdmin.columns.email')), enableSorting: true },
    { accessorKey: 'name', header: sortableHeader(t('userAdmin.columns.name')), enableSorting: true },
    { accessorKey: 'role', header: sortableHeader(t('userAdmin.columns.role')), enableSorting: true },
    { accessorKey: 'createdAt', header: sortableHeader(t('userAdmin.columns.createdAt')), enableSorting: true },
    { id: 'actions', header: () => h('span', { class: 'sr-only' }, t('userAdmin.actions.header')) },
])

const { user: sessionUser } = useUserSession()
const deleteTarget = ref<UserRow | null>(null)
const showDelete = computed({
    get: () => deleteTarget.value !== null,
    set: (open) => {
        if (!open) deleteTarget.value = null
    },
})

function rowActions(row: UserRow) {
    // The API refuses self-deletion; self-demotion would lock the admin out of this page.
    const isSelf = row.id === sessionUser.value?.id
    return [
        [
            { label: t('userAdmin.actions.edit'), icon: 'i-lucide-pencil', to: `/dashboard/users/${row.id}` },
            { label: t('userAdmin.actions.copyEmail'), icon: 'i-lucide-copy', onSelect: () => copyEmail(row.email) },
        ],
        [
            row.role === 'admin'
                ? { label: t('userAdmin.actions.makeUser'), icon: 'i-lucide-user', disabled: isSelf, onSelect: () => setRole(row, 'user') }
                : { label: t('userAdmin.actions.makeAdmin'), icon: 'i-lucide-shield', onSelect: () => setRole(row, 'admin') },
        ],
        [
            {
                label: t('userAdmin.actions.delete'),
                icon: 'i-lucide-trash-2',
                color: 'error' as const,
                disabled: isSelf,
                onSelect: () => (deleteTarget.value = row),
            },
        ],
    ]
}

async function copyEmail(email: string) {
    try {
        await navigator.clipboard.writeText(email)
        toast.add({ title: t('userAdmin.actions.emailCopied'), color: 'success' })
    } catch {
        toast.add({ title: t('userAdmin.actions.copyFailed'), color: 'error' })
    }
}

async function setRole(row: UserRow, role: UserRow['role']) {
    try {
        await $fetch(`/api/users/${row.id}`, { method: 'PUT', body: { role } })
        await refresh()
        toast.add({ title: t('userAdmin.actions.roleChanged'), color: 'success' })
    } catch (e) {
        toast.add({
            title: t('userAdmin.actions.roleChangeFailed'),
            description: serverErrorMessage(e, t('userAdmin.actions.roleChangeFailed')),
            color: 'error',
        })
    }
}

async function deleteUser() {
    const target = deleteTarget.value
    if (!target) return
    try {
        await $fetch(`/api/users/${target.id}`, { method: 'DELETE' })
        deleteTarget.value = null
        await refresh()
        toast.add({ title: t('userAdmin.edit.deletedTitle'), color: 'success' })
    } catch (e) {
        deleteTarget.value = null
        toast.add({
            title: t('userAdmin.edit.deleteFailedTitle'),
            description: serverErrorMessage(e, t('userAdmin.edit.deleteFailed')),
            color: 'error',
        })
    }
}

const roleItems = computed(() => [
    { label: t('userAdmin.roles.user'), value: 'user' },
    { label: t('userAdmin.roles.admin'), value: 'admin' },
])

const showCreate = ref(false)
const newUser = reactive({ email: '', password: '', name: '', role: 'user' as 'admin' | 'user' })
const createError = ref('')
const createSchema = computed(() =>
    z.object({
        email: z.email(t('auth.signup.validation.email')),
        name: z.string().max(NAME_MAX_LENGTH, t('userAdmin.validation.nameTooLong', { max: NAME_MAX_LENGTH })),
        password: passwordPolicySchema(t),
    }),
)

watch(showCreate, (open) => {
    if (open) createError.value = ''
})

async function createUser() {
    createError.value = ''
    try {
        await $fetch('/api/users', { method: 'POST', body: newUser })
        showCreate.value = false
        Object.assign(newUser, { email: '', password: '', name: '', role: 'user' })
        await refresh()
        toast.add({ title: t('userAdmin.create.successTitle'), color: 'success' })
    } catch (e) {
        const msg = passwordPolicyServerMessage(e, t) ?? serverErrorMessage(e, t('userAdmin.create.failed'))
        createError.value = msg
        toast.add({ title: t('userAdmin.create.failedTitle'), description: msg, color: 'error' })
    }
}
</script>

<template>
    <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
            <h1 class="text-2xl font-bold tracking-tight">
                {{ t('userAdmin.title') }}
            </h1>
            <UButton
                icon="i-lucide-plus"
                @click="showCreate = true"
            >
                {{ t('userAdmin.new') }}
            </UButton>
        </div>

        <div class="flex flex-wrap items-center gap-2">
            <UInput
                v-model="search"
                type="search"
                :placeholder="t('userAdmin.searchPlaceholder')"
                icon="i-lucide-search"
                autocomplete="off"
                data-lpignore="true"
                data-1p-ignore="true"
                class="w-full sm:w-96"
            />
            <template
                v-for="filter in filters"
                :key="filter.name"
            >
                <UFieldGroup v-if="filter.valueLabel">
                    <UDropdownMenu :items="filter.items">
                        <UButton
                            color="primary"
                            variant="subtle"
                            :label="t('userAdmin.filters.value', { name: filter.name, value: filter.valueLabel })"
                        />
                    </UDropdownMenu>
                    <UButton
                        color="primary"
                        variant="subtle"
                        icon="i-lucide-x"
                        :aria-label="t('userAdmin.filters.clear', { name: filter.name })"
                        @click="filter.clear()"
                    />
                </UFieldGroup>
                <UDropdownMenu
                    v-else
                    :items="filter.items"
                >
                    <UButton
                        color="neutral"
                        variant="outline"
                        icon="i-lucide-plus"
                        :label="filter.name"
                    />
                </UDropdownMenu>
            </template>
        </div>

        <UCard :ui="{ body: 'p-0 sm:p-0' }">
            <UTable
                v-model:sorting="sorting"
                :ui="{ root: 'border-0 rounded-none' }"
                :sorting-options="{ manualSorting: true }"
                :data="data?.rows ?? []"
                :columns="columns"
                :loading="status === 'pending'"
            >
                <template #email-cell="{ row }">
                    <NuxtLink
                        :to="`/dashboard/users/${row.original.id}`"
                        class="text-primary-600 hover:underline"
                    >
                        {{ row.original.email }}
                    </NuxtLink>
                </template>
                <template #role-cell="{ row }">
                    <UBadge :color="row.original.role === 'admin' ? 'primary' : 'neutral'">
                        {{ t(`userAdmin.roles.${row.original.role}`) }}
                    </UBadge>
                </template>
                <template #createdAt-cell="{ row }">
                    {{ new Date(row.original.createdAt).toLocaleDateString() }}
                </template>
                <template #actions-cell="{ row }">
                    <div class="text-end">
                        <UDropdownMenu
                            :items="rowActions(row.original)"
                            :content="{ align: 'end' }"
                        >
                            <UButton
                                icon="i-lucide-ellipsis-vertical"
                                color="neutral"
                                variant="ghost"
                                :aria-label="t('userAdmin.actions.label', { email: row.original.email })"
                            />
                        </UDropdownMenu>
                    </div>
                </template>
            </UTable>

            <template
                v-if="(data?.total ?? 0) > 0"
                #footer
            >
                <div class="flex flex-col-reverse items-center gap-3 text-sm sm:flex-row sm:justify-between">
                    <span class="text-muted">
                        {{
                            t('userAdmin.pagination.range', {
                                from: (page - 1) * PAGE_SIZE + 1,
                                to: Math.min(page * PAGE_SIZE, data?.total ?? 0),
                                total: data?.total ?? 0,
                            })
                        }}
                    </span>
                    <UPagination
                        v-model:page="page"
                        :total="data?.total ?? 0"
                        :items-per-page="PAGE_SIZE"
                        show-edges
                        :sibling-count="1"
                        color="neutral"
                        variant="ghost"
                        active-color="primary"
                        active-variant="subtle"
                    />
                </div>
            </template>
        </UCard>

        <UModal v-model:open="showDelete">
            <template #content>
                <UCard>
                    <template #header>
                        {{ t('userAdmin.edit.deleteTitle') }}
                    </template>
                    <i18n-t
                        keypath="userAdmin.edit.deleteConfirm"
                        tag="p"
                    >
                        <template #email>
                            <b>{{ deleteTarget?.email }}</b>
                        </template>
                    </i18n-t>
                    <div class="mt-4 flex gap-2 justify-end">
                        <UButton
                            color="neutral"
                            variant="ghost"
                            @click="showDelete = false"
                        >
                            {{ t('userAdmin.edit.cancel') }}
                        </UButton>
                        <UButton
                            color="error"
                            loading-auto
                            @click="deleteUser"
                        >
                            {{ t('userAdmin.edit.deleteConfirmAction') }}
                        </UButton>
                    </div>
                </UCard>
            </template>
        </UModal>

        <UModal v-model:open="showCreate">
            <template #content>
                <UCard>
                    <template #header>
                        {{ t('userAdmin.create.title') }}
                    </template>
                    <UForm
                        :state="newUser"
                        :schema="createSchema"
                        novalidate
                        class="space-y-3"
                        @submit="createUser"
                    >
                        <UFormField
                            :label="t('userAdmin.create.email')"
                            name="email"
                            :help="t('auth.signup.emailHint')"
                            eager-validation
                            required
                        >
                            <UInput
                                v-model="newUser.email"
                                type="email"
                                autocomplete="email"
                                required
                                class="w-full"
                            />
                        </UFormField>
                        <UFormField
                            :label="t('userAdmin.create.name')"
                            name="name"
                            eager-validation
                        >
                            <UInput
                                v-model="newUser.name"
                                class="w-full"
                            />
                        </UFormField>
                        <UFormField
                            :label="t('userAdmin.create.password')"
                            name="password"
                            :help="t('auth.signup.passwordHint', { min: PASSWORD_MIN_LENGTH })"
                            eager-validation
                            required
                        >
                            <UInput
                                v-model="newUser.password"
                                type="password"
                                autocomplete="new-password"
                                required
                                class="w-full"
                            />
                        </UFormField>
                        <UFormField :label="t('userAdmin.create.role')">
                            <USelect
                                v-model="newUser.role"
                                :items="roleItems"
                            />
                        </UFormField>
                        <p
                            v-if="createError"
                            role="alert"
                            class="text-sm text-error"
                        >
                            {{ createError }}
                        </p>
                        <div class="flex gap-2 justify-end">
                            <UButton
                                color="neutral"
                                variant="ghost"
                                @click="showCreate = false"
                            >
                                {{
                                    t('userAdmin.create.cancel')
                                }}
                            </UButton>
                            <UButton
                                type="submit"
                                color="primary"
                                loading-auto
                            >
                                {{
                                    t('userAdmin.create.submit')
                                }}
                            </UButton>
                        </div>
                    </UForm>
                </UCard>
            </template>
        </UModal>
    </div>
</template>
