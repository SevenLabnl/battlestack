import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyPlugin, BattlestackRegistries, finalizeRegistries } from '@battlestack/core'
import type { RunContext } from '@battlestack/core'
import { DEFAULT_EMBEDDING_MODEL } from '@battlestack/core/constants/ai.js'
import preset from '../src/index.js'
import { AI_GATEWAY_ENV_ACTION, mastraFeature, renameGatewayEnvKeys } from '../src/features/mastra.js'
import { applyEnv } from '../src/features/env.js'
import { breakingFrom, mockRunContext } from './test-utils.js'

let projectDir: string

beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'battlestack-gateway-env-'))
    await writeFile(path.join(projectDir, 'nuxt.config.ts'), 'export default defineNuxtConfig({})\n')
    await writeFile(path.join(projectDir, 'package.json'), '{ "name": "app" }\n')
})
afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
})

function context(): RunContext {
    const registries = new BattlestackRegistries()
    const { extensions } = applyPlugin(preset, 'bundled', registries)
    expect(finalizeRegistries(registries, extensions)).toEqual([])
    return mockRunContext({
        projectName: 'app',
        projectDir,
        registries,
        framework: registries.frameworks.get('nuxt4'),
        template: registries.templates.get('nuxt4-fullstack'),
        enabledFeatures: new Set(['nuxt4:mastra', 'shared:env'].map((id) => registries.features.get(id).fqid)),
        state: { packageManager: 'pnpm' },
    })
}

const read = (file: string) => readFile(path.join(projectDir, file), 'utf8')
const write = (file: string, content: string) => writeFile(path.join(projectDir, file), content)
const gatewayVars = () => mastraFeature.collectEnv!(context()) ?? []
const defaultOf = (key: string) => gatewayVars().find((v) => v.key === key)!.value as string

/** Pulls the way `battlestack pull` orders it: mastra (AI_CORE) before shared:env (ENV). */
async function pull(version: string) {
    const ctx = context()
    const report = await mastraFeature.update!(ctx, { id: 'nuxt4:nuxt4:mastra', version, files: {} })
    await applyEnv(ctx)
    return report
}

// The shape 1.x wrote, descriptions included.
const V1_ENV = [
    '# AI',
    '# LiteLLM proxy base URL. Mastra calls it via @ai-sdk/openai. Required before AI features will work; no default is shipped.',
    'NUXT_LITELLM_URL=https://gateway.example/',
    '# LiteLLM proxy API key.',
    'NUXT_LITELLM_KEY=sk-real-key',
    '# Default chat model id served by the proxy.',
    'NUXT_LITELLM_CHAT_MODEL=openai/gpt-chosen',
    '# Default embedding model id (used by RAG).',
    'NUXT_LITELLM_EMBEDDING_MODEL=openai/embed-chosen',
    '',
].join('\n')

const V1_EXAMPLE = V1_ENV
    .replace('https://gateway.example/', 'https://your-litellm-proxy.example/')
    .replace('sk-real-key', 'sk-litellm-replace-me')

describe('renameGatewayEnvKeys', () => {
    it('renames every legacy key, keeps its value and rewrites its description', () => {
        const next = renameGatewayEnvKeys(V1_ENV, gatewayVars())
        expect(next).not.toContain('LITELLM')
        expect(next).not.toContain('LiteLLM proxy API key')
        expect(next).toContain('\nNUXT_AI_GATEWAY_URL=https://gateway.example/\n')
        expect(next).toContain('\nNUXT_AI_GATEWAY_KEY=sk-real-key\n')
        expect(next).toContain('\nNUXT_AI_GATEWAY_CHAT_MODEL=openai/gpt-chosen\n')
        expect(next).toContain('\nNUXT_AI_GATEWAY_EMBEDDING_MODEL=openai/embed-chosen\n')
        expect(next).toContain('# AI gateway API key')
    })

    it('keeps export prefixes and CRLF line endings', () => {
        const next = renameGatewayEnvKeys(V1_ENV.replace('NUXT_LITELLM_KEY', 'export NUXT_LITELLM_KEY').replaceAll('\n', '\r\n'), gatewayVars())
        expect(next).toContain('\r\nexport NUXT_AI_GATEWAY_KEY=sk-real-key\r\n')
        expect(next.replaceAll('\r\n', '')).not.toContain('\n')
    })

    it('keeps a new key the project set itself and drops the legacy one', () => {
        const next = renameGatewayEnvKeys(`${V1_ENV}NUXT_AI_GATEWAY_URL=https://new.example/\n`, gatewayVars())
        expect(next).toContain('NUXT_AI_GATEWAY_URL=https://new.example/')
        expect(next.match(/^NUXT_AI_GATEWAY_URL=/gm)).toHaveLength(1)
        expect(next).not.toContain('LITELLM')
    })

    it('moves the legacy value into a new key that is empty or the default a 2.x pull appended', () => {
        const appended = [
            '# Added by battlestack: please verify these values',
            'NUXT_AI_GATEWAY_URL=',
            'NUXT_AI_GATEWAY_KEY=',
            `NUXT_AI_GATEWAY_CHAT_MODEL=${defaultOf('NUXT_AI_GATEWAY_CHAT_MODEL')}`,
            `NUXT_AI_GATEWAY_EMBEDDING_MODEL=${DEFAULT_EMBEDDING_MODEL}`,
            '',
        ].join('\n')
        const next = renameGatewayEnvKeys(`${V1_ENV}\n${appended}`, gatewayVars())
        expect(next).not.toContain('LITELLM')
        expect(next).toContain('NUXT_AI_GATEWAY_URL=https://gateway.example/\n')
        expect(next).toContain('NUXT_AI_GATEWAY_KEY=sk-real-key\n')
        expect(next).toContain('NUXT_AI_GATEWAY_CHAT_MODEL=openai/gpt-chosen\n')
        expect(next).toContain('NUXT_AI_GATEWAY_EMBEDDING_MODEL=openai/embed-chosen\n')
        expect(next.match(/^NUXT_AI_GATEWAY_CHAT_MODEL=/gm)).toHaveLength(1)
    })

    it('keeps the appended default when the legacy key was left blank', () => {
        const model = defaultOf('NUXT_AI_GATEWAY_CHAT_MODEL')
        const raw = V1_ENV.replace('openai/gpt-chosen', '') + `NUXT_AI_GATEWAY_CHAT_MODEL=${model}\n`
        const next = renameGatewayEnvKeys(raw, gatewayVars())
        expect(model).not.toBe('')
        expect(next).toContain(`\nNUXT_AI_GATEWAY_CHAT_MODEL=${model}\n`)
        expect(next.match(/^NUXT_AI_GATEWAY_CHAT_MODEL=/gm)).toHaveLength(1)
        expect(next).not.toContain('LITELLM')
    })

    it('leaves a file without legacy keys and a commented-out legacy key alone', () => {
        const raw = '# NUXT_LITELLM_URL=old\nNUXT_AI_GATEWAY_URL=https://new.example/\n'
        expect(renameGatewayEnvKeys(raw, gatewayVars())).toBe(raw)
    })
})

describe('pull from nuxt4:mastra 1.x', () => {
    it('moves .env to NUXT_AI_GATEWAY_* with its values, and shared:env does not bring the old keys back', async () => {
        await write('.env', V1_ENV)
        await write('.env.example', V1_EXAMPLE)
        const report = await pull('1.2.0')

        const env = await read('.env')
        expect(env).not.toContain('NUXT_LITELLM_')
        expect(env.match(/^NUXT_AI_GATEWAY_URL=.*$/m)?.[0]).toBe('NUXT_AI_GATEWAY_URL=https://gateway.example/')
        expect(env.match(/^NUXT_AI_GATEWAY_CHAT_MODEL=.*$/m)?.[0]).toBe('NUXT_AI_GATEWAY_CHAT_MODEL=openai/gpt-chosen')
        expect(await read('.env.example')).not.toContain('NUXT_LITELLM_')
        expect(report.breaking).toContain(AI_GATEWAY_ENV_ACTION)
    })

    it('reports the deployment step even when .env was already moved by hand', async () => {
        await write('.env', 'NUXT_AI_GATEWAY_URL=https://gateway.example/\n')
        const report = await pull('1.2.0')
        expect(breakingFrom(mastraFeature, '1.2.0', report)).toContain(AI_GATEWAY_ENV_ACTION)
    })
})

describe('pull from nuxt4:mastra 2.x', () => {
    it('repairs a .env an earlier 2.x pull left with both names', async () => {
        // An earlier pull appended the new keys and kept the old ones as custom .env.example entries.
        await write('.env', V1_ENV)
        await write('.env.example', V1_EXAMPLE)
        await applyEnv(context())
        expect(await read('.env')).toContain('NUXT_AI_GATEWAY_CHAT_MODEL=')

        const report = await pull('2.2.3')
        const env = await read('.env')
        expect(env).not.toContain('NUXT_LITELLM_')
        expect(env.match(/^NUXT_AI_GATEWAY_URL=.*$/m)?.[0]).toBe('NUXT_AI_GATEWAY_URL=https://gateway.example/')
        expect(env.match(/^NUXT_AI_GATEWAY_CHAT_MODEL=.*$/m)?.[0]).toBe('NUXT_AI_GATEWAY_CHAT_MODEL=openai/gpt-chosen')
        expect(await read('.env.example')).not.toContain('NUXT_LITELLM_')
        expect(report.breaking).toContain(AI_GATEWAY_ENV_ACTION)
    })

    it.each(['2.0.0', '2.2.3'])('reports nothing when a project on %s has only the new keys', async (version) => {
        await write('.env', 'NUXT_AI_GATEWAY_URL=https://gateway.example/\n')
        const report = await pull(version)
        expect(breakingFrom(mastraFeature, version, report)).not.toContain(AI_GATEWAY_ENV_ACTION)
    })
})
