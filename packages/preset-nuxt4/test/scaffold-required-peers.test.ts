import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { requiredPeers } from '../src/features/scaffold.js'

let dir: string

async function writePkg(rel: string, pkg: object): Promise<void> {
    await mkdir(path.join(dir, rel), { recursive: true })
    await writeFile(path.join(dir, rel, 'package.json'), JSON.stringify(pkg))
}

beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'bs-peers-'))
    await writePkg('.', { dependencies: { 'nuxt': '^4.0.0', '@nuxt/ui': '^4.0.0', 'typescript': '^6.0.0' } })
})

afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
})

describe('requiredPeers', () => {
    it('maps the non-optional peers the project does not have yet to their range', async () => {
        await writePkg('node_modules/@nuxt/ui', {
            peerDependencies: {
                'typescript': '^6.0.0',
                '@tiptap/core': '^3',
                'tailwindcss': '^4',
                'zod': '^4',
                'vue-router': '*',
                'joi': '>=17 <19',
            },
            peerDependenciesMeta: { zod: { optional: true } },
        })
        expect(await requiredPeers(dir, ['@nuxt/ui'])).toEqual({
            '@tiptap/core': '^3',
            'tailwindcss': '^4',
            'vue-router': '*',
            'joi': '>=17 <19',
        })
    })

    it('skips a peer that is itself one of the modules, and lists a shared peer once', async () => {
        await writePkg('node_modules/a', { peerDependencies: { b: '^1', pinia: '^4' } })
        await writePkg('node_modules/b', { peerDependencies: { pinia: '^4' } })
        expect(await requiredPeers(dir, ['a', 'b'])).toEqual({ pinia: '^4' })
    })

    it('returns nothing for a module that is not installed', async () => {
        expect(await requiredPeers(dir, ['missing'])).toEqual({})
    })
})
