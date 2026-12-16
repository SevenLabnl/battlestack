<script setup lang="ts">
definePageMeta({ middleware: 'admin' })

interface PromptRow {
    id: string
    key: string
    name: string
    description: string
    content: string
    defaultContent: string
    defaultChanged: boolean
    version: number
    updatedAt: string
}

interface PromptList {
    rows: PromptRow[]
    total: number
    limit: number
    offset: number
}

const { t } = useI18n()
// SSR cookie forward: `requireRole` 401s otherwise.
const headers = useRequestHeaders(['cookie'])
const toast = useToast()
const { data, pending, refresh } = await useAsyncData<PromptList>('prompts-admin-list', () =>
    $fetch<PromptList>('/api/prompts', { headers }),
)

const editing = ref<Record<string, string>>({})
const errors = ref<Record<string, string>>({})

function startEdit(p: PromptRow) {
    editing.value[p.id] = p.content
    errors.value[p.id] = ''
}

async function save(p: PromptRow) {
    const content = editing.value[p.id]
    if (typeof content !== 'string') return
    errors.value[p.id] = ''
    try {
        await $fetch(`/api/prompts/${p.id}`, {
            method: 'PUT',
            body: { content },
        })
        Reflect.deleteProperty(editing.value, p.id)
        await refresh()
        toast.add({ title: t('prompts.savedTitle', { name: p.name }), color: 'success' })
    } catch (e) {
        const msg = serverErrorMessage(e, t('prompts.saveFailed'))
        errors.value[p.id] = msg
        toast.add({ title: t('prompts.saveFailedTitle'), description: msg, color: 'error' })
    }
}

interface DiffLine {
    text: string
    changed: boolean
}

/** Marks the lines of `text` that `other` does not contain. */
function markLines(text: string, other: string): DiffLine[] {
    const otherLines = new Set(other.split('\n'))
    return text.split('\n').map((line) => ({ text: line, changed: !otherLines.has(line) }))
}

async function keep(p: PromptRow) {
    try {
        await $fetch(`/api/prompts/${p.id}/keep`, { method: 'POST' })
        await refresh()
        toast.add({ title: t('prompts.keptTitle', { name: p.name }), color: 'success' })
    } catch (e) {
        const msg = serverErrorMessage(e, t('prompts.keepFailed'))
        errors.value[p.id] = msg
        toast.add({ title: t('prompts.keepFailedTitle'), description: msg, color: 'error' })
    }
}

async function reset(p: PromptRow) {
    if (!confirm(t('prompts.resetConfirm', { key: p.key }))) return
    try {
        await $fetch(`/api/prompts/${p.id}/reset`, { method: 'POST' })
        Reflect.deleteProperty(editing.value, p.id)
        await refresh()
        toast.add({ title: t('prompts.resetTitle', { name: p.name }), color: 'success' })
    } catch (e) {
        const msg = serverErrorMessage(e, t('prompts.resetFailed'))
        errors.value[p.id] = msg
        toast.add({ title: t('prompts.resetFailedTitle'), description: msg, color: 'error' })
    }
}
</script>

<template>
    <div class="space-y-6">
        <div>
            <h1 class="text-2xl font-bold tracking-tight">
                {{ t('prompts.title') }}
            </h1>
            <p class="mt-1 text-muted">
                {{ t('prompts.subtitle') }}
            </p>
        </div>

        <div v-if="pending">
            {{ t('prompts.loading') }}
        </div>
        <div
            v-else
            class="space-y-4"
        >
            <UCard
                v-for="p in data?.rows ?? []"
                :key="p.id"
            >
                <template #header>
                    <div class="flex items-center justify-between">
                        <div>
                            <div class="flex items-center gap-2 text-sm font-medium">
                                {{ p.name }}
                                <UBadge
                                    v-if="p.defaultChanged"
                                    color="warning"
                                    variant="subtle"
                                    size="sm"
                                >
                                    {{ t('prompts.defaultChangedBadge') }}
                                </UBadge>
                            </div>
                            <div class="font-mono text-xs text-muted">
                                {{ p.key }} · {{ t('prompts.version', { n: p.version }) }}
                            </div>
                            <div
                                v-if="p.description"
                                class="mt-1 text-xs text-muted"
                            >
                                {{ p.description }}
                            </div>
                        </div>
                        <div class="flex gap-2">
                            <UButton
                                v-if="!(p.id in editing)"
                                size="sm"
                                color="neutral"
                                variant="ghost"
                                icon="i-lucide-pencil"
                                @click="startEdit(p)"
                            >
                                {{ t('prompts.edit') }}
                            </UButton>
                            <UButton
                                size="sm"
                                color="error"
                                variant="ghost"
                                icon="i-lucide-rotate-ccw"
                                @click="reset(p)"
                            >
                                {{ t('prompts.reset') }}
                            </UButton>
                        </div>
                    </div>
                </template>

                <UAlert
                    v-if="p.defaultChanged"
                    color="warning"
                    variant="subtle"
                    icon="i-lucide-git-compare"
                    class="mb-4"
                    :title="t('prompts.defaultChangedTitle')"
                    :description="t('prompts.defaultChangedDescription')"
                >
                    <template #actions>
                        <UButton
                            size="sm"
                            color="warning"
                            @click="reset(p)"
                        >
                            {{ t('prompts.useNewDefault') }}
                        </UButton>
                        <UButton
                            size="sm"
                            color="neutral"
                            variant="outline"
                            @click="keep(p)"
                        >
                            {{ t('prompts.keepMine') }}
                        </UButton>
                    </template>
                </UAlert>
                <div
                    v-if="p.defaultChanged"
                    class="mb-4 grid gap-4 md:grid-cols-2"
                >
                    <div>
                        <div class="mb-1 text-xs font-medium text-muted">
                            {{ t('prompts.yourVersion') }}
                        </div>
                        <pre class="whitespace-pre-wrap rounded border border-default p-2 text-sm"><span
                            v-for="(line, i) in markLines(p.content, p.defaultContent)"
                            :key="i"
                            class="block"
                            :class="line.changed ? 'bg-error/10' : ''"
                        >{{ line.text || ' ' }}</span></pre>
                    </div>
                    <div>
                        <div class="mb-1 text-xs font-medium text-muted">
                            {{ t('prompts.newDefault') }}
                        </div>
                        <pre class="whitespace-pre-wrap rounded border border-default p-2 text-sm"><span
                            v-for="(line, i) in markLines(p.defaultContent, p.content)"
                            :key="i"
                            class="block"
                            :class="line.changed ? 'bg-success/10' : ''"
                        >{{ line.text || ' ' }}</span></pre>
                    </div>
                </div>

                <UTextarea
                    v-if="p.id in editing"
                    v-model="editing[p.id]"
                    :rows="6"
                    class="w-full font-mono text-sm"
                />
                <pre
                    v-else-if="!p.defaultChanged"
                    class="whitespace-pre-wrap text-sm"
                >{{ p.content }}</pre>

                <p
                    v-if="errors[p.id]"
                    class="mt-2 text-sm text-error"
                >
                    {{ errors[p.id] }}
                </p>

                <template
                    v-if="p.id in editing"
                    #footer
                >
                    <div class="flex justify-end gap-2">
                        <UButton
                            color="neutral"
                            variant="ghost"
                            @click="delete editing[p.id]"
                        >
                            {{ t('prompts.cancel') }}
                        </UButton>
                        <UButton
                            color="primary"
                            @click="save(p)"
                        >
                            {{ t('prompts.save') }}
                        </UButton>
                    </div>
                </template>
            </UCard>
        </div>
    </div>
</template>
