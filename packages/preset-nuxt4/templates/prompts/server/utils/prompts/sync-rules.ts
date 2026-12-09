/** How a stored prompt follows its code default. No imports, so the seed runner and unit tests load it as is. */

export interface StoredPrompt {
    content: string
    defaultContent: string
    /** The default an admin last saved against or chose to keep. */
    defaultReviewed: string | null
    version: number
}

/** A new `content` also raises the version. */
export interface PromptSyncPatch {
    content?: string
    defaultContent: string
    defaultReviewed?: string
}

/** What the boot sync and the seed write when the code default is `next`. `null` when nothing changes. */
export function planPromptSync(row: StoredPrompt, next: string): PromptSyncPatch | null {
    if (row.content === row.defaultContent) {
        if (row.content === next) return null
        return { content: next, defaultContent: next }
    }
    // Never saved or reset, yet off its default: left behind by a sync that did not move content.
    // Flag it for review instead of overwriting, since nothing proves it was never edited.
    if (row.version === 1 && row.defaultReviewed === null) {
        return { defaultContent: next, defaultReviewed: row.content }
    }
    if (row.defaultContent === next) return null
    // An edit saved before `defaultReviewed` existed counts as made against the default it replaces.
    return {
        defaultContent: next,
        defaultReviewed: row.defaultReviewed ?? row.defaultContent,
    }
}

/** An edited prompt whose code default changed since the admin last saved it or chose to keep it. */
export function isDefaultChanged(row: Pick<StoredPrompt, 'content' | 'defaultContent' | 'defaultReviewed'>): boolean {
    return row.content !== row.defaultContent
        && row.defaultReviewed !== null
        && row.defaultReviewed !== row.defaultContent
}
