import path from 'node:path'
import { readJson, writeJson } from '@battlestack/core/utils/fs.js'
import { STAGE } from '@battlestack/core/constants/stages.js'
import { type Feature } from '@battlestack/core/types/feature.js'

export const namingFeature: Feature = {
    id: 'nuxt4:naming',
    version: '1.0.0',
    label: 'Set package.json name',
    frameworks: ['nuxt4'],
    stage: STAGE.NAMING,
    upgradable: false,

    async execute(ctx) {
        const pkgPath = path.join(ctx.projectDir, 'package.json')
        const pkg = await readJson<Record<string, unknown>>(pkgPath)
        pkg.name = ctx.projectName
        await writeJson(pkgPath, pkg)
    },
}
