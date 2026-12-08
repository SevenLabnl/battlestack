<template>
    <!-- The scroller spans the full panel so its scrollbar sits at the window edge; content stays max-w-3xl. -->
    <div class="flex min-h-0 flex-1 flex-col">
        <div class="flex-1 overflow-y-auto [scrollbar-width:thin]">
            <div class="mx-auto w-full max-w-3xl p-4 sm:p-6">
                <UChatMessages
                    :messages="uiMessages"
                    :status="chatStatus"
                    :user="{
                        color: 'primary',
                        variant: 'soft',
                        ui: { content: 'whitespace-pre-wrap text-highlighted' },
                    }"
                    :assistant="{
                        color: 'neutral',
                        variant: 'outline',
                        avatar: { icon: 'i-lucide-sparkles' },
                        actions: assistantActions,
                        ui: { content: 'whitespace-pre-wrap' },
                    }"
                    :ui="{ viewport: 'sticky top-auto bottom-4 h-0' }"
                    should-auto-scroll
                />
            </div>
        </div>

        <div class="mx-auto w-full max-w-3xl space-y-4 px-4 pb-4 sm:px-6 sm:pb-6">
            <UAlert
                v-if="error"
                color="error"
                variant="subtle"
                :title="t('chat.errorTitle')"
                :description="errorMessage"
                icon="i-lucide-triangle-alert"
            />

            <div
                v-if="messages.length === 0"
                class="flex flex-wrap gap-2"
            >
                <UButton
                    v-for="suggestion in suggestions"
                    :key="suggestion"
                    :label="suggestion"
                    color="neutral"
                    variant="outline"
                    @click="onSuggestion(suggestion)"
                />
            </div>

            <UChatPrompt
                ref="inputRef"
                v-model="input"
                :placeholder="t('chat.placeholder')"
                :status="chatStatus"
                :ui="{ body: 'items-center' }"
                @submit="onSubmit"
            >
                <!-- `ready`, not `chatStatus`: the WebSocket transport cannot cancel a reply, so no Stop button. -->
                <UChatPromptSubmit
                    status="ready"
                    :loading="chatStatus !== 'ready'"
                    :disabled="chatStatus !== 'ready'"
                    :label="t('chat.send')"
                    size="lg"
                />
            </UChatPrompt>
        </div>
    </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ChatPanel' })

const { t } = useI18n()
const { messages, input, handleSubmit, status, error } = useChatAgent()
const inputRef = useTemplateRef<{ textareaRef?: HTMLTextAreaElement | null }>('inputRef')

// UChatMessages expects AI SDK message parts; the empty assistant placeholder is left out so the
// "submitted" indicator shows until the first token arrives.
const uiMessages = computed(() =>
    messages.value
        .filter((m) => m.role === 'user' || m.content.length > 0)
        .map((m) => ({ id: m.id, role: m.role, parts: [{ type: 'text' as const, text: m.content }] })),
)
const toast = useToast()
const assistantActions = computed(() => [{
    label: t('chat.copy'),
    icon: 'i-lucide-copy',
    onClick: (_e: MouseEvent, message: { parts: { type: string, text?: string }[] }) => {
        const text = message.parts.map((p) => p.text ?? '').join('')
        navigator.clipboard.writeText(text).then(
            () => toast.add({ title: t('chat.copied'), color: 'success' }),
            () => toast.add({ title: t('chat.copyFailed'), color: 'error' }),
        )
    },
}])

const chatStatus = computed(() => {
    if (status.value !== 'streaming') return 'ready'
    return messages.value.at(-1)?.content ? 'streaming' : 'submitted'
})

function focusInput() {
    nextTick(() => inputRef.value?.textareaRef?.focus())
}

function onSubmit(e?: Event) {
    handleSubmit(e)
    focusInput()
}

const suggestions = computed(() => [t('chat.suggestions.email'), t('chat.suggestions.haiku'), t('chat.suggestions.summary')])

function onSuggestion(text: string) {
    input.value = text
    onSubmit()
}

const errorMessage = computed(() => {
    if (!error.value) return ''
    if (error.value.kind === 'missing-key') return t('chat.errorMissingKey')
    if (error.value.kind === 'missing-url') return t('chat.errorMissingUrl')
    return error.value.message || t('chat.errorGeneric')
})
</script>
