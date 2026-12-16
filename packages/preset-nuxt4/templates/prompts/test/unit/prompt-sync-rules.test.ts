import { describe, expect, it } from 'vitest'
import { isDefaultChanged, planPromptSync, type StoredPrompt } from '../../server/utils/prompts/sync-rules.js'

const OLD = 'old default'
const NEW = 'new default'

function row(over: Partial<StoredPrompt> = {}): StoredPrompt {
    return { content: OLD, defaultContent: OLD, defaultReviewed: null, version: 2, ...over }
}

/** The row after the sync applied its plan, as the database would hold it. */
function synced(r: StoredPrompt, next: string): StoredPrompt {
    const patch = planPromptSync(r, next)
    if (!patch) return r
    return {
        content: patch.content ?? r.content,
        defaultContent: patch.defaultContent,
        defaultReviewed: patch.defaultReviewed ?? r.defaultReviewed,
        version: patch.content === undefined ? r.version : r.version + 1,
    }
}

describe('planPromptSync', () => {
    it('moves an unedited prompt to the new default', () => {
        expect(planPromptSync(row(), NEW)).toEqual({ content: NEW, defaultContent: NEW })
    })

    it('flags a never-saved prompt (version 1) left off its default, without touching its content', () => {
        // Rows synced before unedited prompts followed the code: content is the first default.
        const stale = row({ content: 'first', version: 1, defaultContent: NEW })
        expect(planPromptSync(stale, NEW)).toEqual({ defaultContent: NEW, defaultReviewed: 'first' })
        expect(isDefaultChanged(synced(stale, NEW))).toBe(true)
    })

    it('keeps the content of an edited prompt and only moves its default', () => {
        const edited = row({ content: 'mine', defaultReviewed: OLD })
        expect(planPromptSync(edited, NEW)).toEqual({ defaultContent: NEW, defaultReviewed: OLD })
    })

    it('treats an edit from before the review column as made against the old default', () => {
        expect(planPromptSync(row({ content: 'mine' }), NEW)).toEqual({ defaultContent: NEW, defaultReviewed: OLD })
    })

    it('does nothing when the code default did not change', () => {
        expect(planPromptSync(row(), OLD)).toBeNull()
        expect(planPromptSync(row({ content: 'mine' }), OLD)).toBeNull()
    })
})

describe('isDefaultChanged', () => {
    it('flags an edited prompt once its default changes', () => {
        const edited = row({ content: 'mine', defaultReviewed: OLD })
        expect(isDefaultChanged(edited)).toBe(false)
        expect(isDefaultChanged(synced(edited, NEW))).toBe(true)
    })

    it('flags a pre-existing edit on the first default change, not at upgrade', () => {
        const legacy = row({ content: 'mine' })
        expect(isDefaultChanged(legacy)).toBe(false)
        expect(isDefaultChanged(synced(legacy, NEW))).toBe(true)
    })

    it('never flags a prompt that follows the code', () => {
        expect(isDefaultChanged(synced(row(), NEW))).toBe(false)
    })

    it('clears after keep (reviewed set to the current default) until the default changes again', () => {
        const outdated = synced(row({ content: 'mine', defaultReviewed: OLD }), NEW)
        const kept = { ...outdated, defaultReviewed: outdated.defaultContent }
        expect(isDefaultChanged(kept)).toBe(false)
        expect(isDefaultChanged(synced(kept, 'newer default'))).toBe(true)
    })

    it('clears after reset (content set to the current default)', () => {
        const outdated = synced(row({ content: 'mine', defaultReviewed: OLD }), NEW)
        expect(isDefaultChanged({ ...outdated, content: outdated.defaultContent })).toBe(false)
    })

    it('clears after a save (reviewed set to the current default)', () => {
        const outdated = synced(row({ content: 'mine', defaultReviewed: OLD }), NEW)
        expect(isDefaultChanged({ ...outdated, content: 'mine, revised', defaultReviewed: outdated.defaultContent })).toBe(false)
    })
})
