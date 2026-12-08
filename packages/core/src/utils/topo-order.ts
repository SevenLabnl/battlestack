import { STAGE_ORDER } from '../constants/stages.js'
import type { Feature } from '../types/feature.js'
import { getUiPort } from '../ui-port.js'

/** Topological sort over stage + before/after/requires. The graph is keyed on bare `f.id`. */
export function topoOrder(features: Feature[], debug = false): Feature[] {
    const byId = new Map(features.map((f) => [f.id, f]))
    const incoming = new Map<string, Set<string>>()
    for (const f of features) incoming.set(f.id, new Set())

    const addEdge = (from: string, to: string): void => {
        if (!byId.has(from) || !byId.has(to)) return
        if (from === to) return
        incoming.get(to)!.add(from)
    }

    for (const f of features) {
        for (const r of f.requires ?? []) addEdge(r, f.id)
        for (const a of f.after ?? []) addEdge(a, f.id)
        for (const b of f.before ?? []) addEdge(f.id, b)
    }

    // Ready-set Kahn's, stage-then-id for stable output.
    const ready: string[] = []
    for (const [id, ins] of incoming) {
        if (ins.size === 0) ready.push(id)
    }
    sortReady(ready, byId)

    const ordered: Feature[] = []
    while (ready.length > 0) {
        const id = ready.shift()!
        const f = byId.get(id)!
        ordered.push(f)
        for (const [other, ins] of incoming) {
            if (ins.has(id)) {
                ins.delete(id)
                if (ins.size === 0) {
                    ready.push(other)
                    sortReady(ready, byId)
                }
            }
        }
    }

    if (ordered.length !== features.length) {
        const remaining = features.filter((f) => !ordered.includes(f)).map((f) => f.id)
        throw new Error(`Cyclic feature dependency among: ${remaining.join(', ')}`)
    }

    if (debug) {
        const trace = ordered.map((f) => `${f.id}@${f.stage}`).join(' → ')
        getUiPort().debug('feature order: ' + trace)
    }

    return ordered
}

function sortReady(ready: string[], byId: Map<string, Feature>): void {
    ready.sort((a, b) => {
        const fa = byId.get(a)!
        const fb = byId.get(b)!
        const sa = STAGE_ORDER.indexOf(fa.stage)
        const sb = STAGE_ORDER.indexOf(fb.stage)
        if (sa !== sb) return sa - sb
        return a.localeCompare(b)
    })
}
